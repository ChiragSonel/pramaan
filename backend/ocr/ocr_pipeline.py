import argparse
import json
import os
import re
import sys
import time
import uuid
import warnings

os.environ.setdefault("FLAGS_allocator_strategy", "auto_growth")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
warnings.filterwarnings("ignore")

import cv2
import fitz
import numpy as np
from rapidocr import RapidOCR

from preprocess import (
    adaptive_binarize,
    assess_image_quality,
    boost_document_text,
    detect_document_presence,
    enhance_dull_and_low_quality,
    prepare_document_geometry,
    render_variant,
    select_targeted_variants,
)

_ENGINE = None


def get_rapidocr():
    global _ENGINE
    if _ENGINE is None:
        _ENGINE = RapidOCR(
            params={
                "EngineConfig.onnxruntime.intra_op_num_threads": 2,
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
                "Global.max_side_len": 1650,
                "Global.log_level": "error",
            }
        )
    return _ENGINE


def poly_to_bbox(poly):
    xs = [float(pt[0]) for pt in poly]
    ys = [float(pt[1]) for pt in poly]
    return [int(round(min(xs))), int(round(min(ys))), int(round(max(xs))), int(round(max(ys)))]


def compute_length_weighted_conf(lines):
    if not lines:
        return 0.0
    total_chars = sum(max(1, len(line["text"])) for line in lines)
    weighted = sum(line["confidence"] * max(1, len(line["text"])) for line in lines)
    return round(weighted / max(1, total_chars), 4)


def _detect_two_column_split(normalized_boxes, img_width):
    """
    Detects genuine two-column document layouts (e.g. Resumes, Application Forms)
    by finding a clean central vertical gutter with multiple non-spanning blocks on both sides.
    Returns gutter_x or None.
    """
    if not normalized_boxes or len(normalized_boxes) < 10 or img_width < 400:
        return None

    # Ignore wide header/title banners spanning > 58% of width
    narrow = [b for b in normalized_boxes if (b["box"][2] - b["box"][0]) < img_width * 0.48]
    if len(narrow) < 8:
        return None

    # Search candidate vertical split points between 36% and 64% of width
    best_gutter = None
    best_score = 0
    for frac in (0.40, 0.44, 0.48, 0.50, 0.52, 0.56, 0.60):
        gx = img_width * frac
        crossing = sum(1 for b in narrow if b["box"][0] < gx - 8 and b["box"][2] > gx + 8)
        if crossing > max(1, int(len(narrow) * 0.12)):
            continue
        left_boxes = [b for b in narrow if b["box"][2] <= gx + 8]
        right_boxes = [b for b in narrow if b["box"][0] >= gx - 8]
        if len(left_boxes) >= 4 and len(right_boxes) >= 4:
            # Verify vertical overlap between left and right columns (true side-by-side columns)
            l_ys = [(b["box"][1], b["box"][3]) for b in left_boxes]
            r_ys = [(b["box"][1], b["box"][3]) for b in right_boxes]
            overlap_rows = 0
            for ly1, ly2 in l_ys:
                if any(min(ly2, ry2) - max(ly1, ry1) > -10 for ry1, ry2 in r_ys):
                    overlap_rows += 1
            if overlap_rows >= 3:
                score = min(len(left_boxes), len(right_boxes)) - crossing * 3
                if score > best_score:
                    best_score = score
                    best_gutter = gx
    return best_gutter


def _cluster_rows_single_region(boxes_list, page_num=1, min_tol=5.0, column_id=0):
    if not boxes_list:
        return [], []

    boxes_sorted = sorted(boxes_list, key=lambda b: (b["cy"], b["box"][0]))
    rows = []
    for box in boxes_sorted:
        placed = False
        for row in rows:
            tol = max(float(min_tol), 0.48 * min(row["median_h"], box["h"]))
            if abs(box["cy"] - row["mean_cy"]) <= tol:
                row["cells"].append(box)
                n = len(row["cells"])
                row["mean_cy"] = sum(c["cy"] for c in row["cells"]) / n
                row["median_h"] = sorted(c["h"] for c in row["cells"])[n // 2]
                placed = True
                break
        if not placed:
            rows.append(
                {
                    "mean_cy": box["cy"],
                    "median_h": box["h"],
                    "cells": [box],
                }
            )

    rows.sort(key=lambda r: r["mean_cy"])

    lines_out = []
    boxes_out = []
    for row in rows:
        cells = sorted(row["cells"], key=lambda c: c["box"][0])
        line_parts = []
        row_cells = []
        prev_x2 = None
        for c in cells:
            x1, y1, x2, y2 = c["box"]
            if prev_x2 is not None:
                gap = x1 - prev_x2
                line_parts.append("   " if gap > max(18, c["h"] * 0.9) else " ")
            line_parts.append(c["text"])
            prev_x2 = x2
            clean_cell = {
                "text": c["text"],
                "confidence": c["confidence"],
                "box": c["box"],
                "page": page_num,
            }
            if c.get("recovered"):
                clean_cell["recovered"] = True
            row_cells.append(clean_cell)
            boxes_out.append(clean_cell)

        line_text = "".join(line_parts).strip()
        total_chars = sum(max(1, len(c["text"])) for c in row_cells)
        weighted_conf = sum(c["confidence"] * max(1, len(c["text"])) for c in row_cells) / max(1, total_chars)
        row_box = [
            min(c["box"][0] for c in row_cells),
            min(c["box"][1] for c in row_cells),
            max(c["box"][2] for c in row_cells),
            max(c["box"][3] for c in row_cells),
        ]
        lines_out.append(
            {
                "text": line_text,
                "confidence": round(weighted_conf, 4),
                "box": row_box,
                "page": page_num,
                "column": column_id,
                "cells": row_cells,
            }
        )

    return lines_out, boxes_out


def group_boxes_to_lines(raw_items, page_num=1, min_tol=5.0, img_width=0, enable_columns=False):
    """
    Sorts OCR boxes in reading order (supports multi-column layouts when detected)
    and clusters same-row detections into structured line + cell objects.
    """
    if not raw_items:
        return [], []

    normalized = []
    max_x = img_width
    for item in raw_items:
        text = str(item.get("text", "")).strip()
        if not text:
            continue
        x1, y1, x2, y2 = item["box"]
        max_x = max(max_x, x2)
        conf = float(item.get("confidence", 0.0))
        h = max(1.0, float(y2 - y1))
        cy = (y1 + y2) / 2.0
        normalized.append(
            {
                "text": text,
                "confidence": round(conf, 4),
                "box": [int(x1), int(y1), int(x2), int(y2)],
                "cy": cy,
                "h": h,
                "page": page_num,
                "recovered": bool(item.get("recovered")),
            }
        )

    if not normalized:
        return [], []

    gutter = _detect_two_column_split(normalized, max_x) if enable_columns else None
    if gutter is None:
        return _cluster_rows_single_region(normalized, page_num=page_num, min_tol=min_tol, column_id=0)

    # Preserve full-width top banners above the two-column region, then left column, then right column
    left_boxes = [b for b in normalized if b["box"][2] <= gutter + 8]
    right_boxes = [b for b in normalized if b["box"][0] >= gutter - 8]
    spanning = [b for b in normalized if b["box"][0] < gutter - 8 and b["box"][2] > gutter + 8]

    col_top_y = min(
        [b["box"][1] for b in left_boxes] + [b["box"][1] for b in right_boxes],
        default=0,
    )
    top_banners = [b for b in spanning if b["box"][3] <= col_top_y + 20]
    bottom_banners = [b for b in spanning if b["box"][3] > col_top_y + 20]

    lines_top, boxes_top = _cluster_rows_single_region(top_banners, page_num=page_num, min_tol=min_tol, column_id=0)
    lines_left, boxes_left = _cluster_rows_single_region(left_boxes, page_num=page_num, min_tol=min_tol, column_id=1)
    lines_right, boxes_right = _cluster_rows_single_region(right_boxes, page_num=page_num, min_tol=min_tol, column_id=2)
    lines_bot, boxes_bot = _cluster_rows_single_region(bottom_banners, page_num=page_num, min_tol=min_tol, column_id=0)

    return (
        lines_top + lines_left + lines_right + lines_bot,
        boxes_top + boxes_left + boxes_right + boxes_bot,
    )


_SPURIOUS_SCRIPT_RE = re.compile(r"[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u3000-\u303F\u0370-\u03FF]+")


def _clean_rapidocr_token(txt, score):
    cleaned = _SPURIOUS_SCRIPT_RE.sub("", str(txt or "")).strip()
    if not cleaned:
        return ""
    alnum_or_dev = re.findall(r"[A-Za-z0-9\u0900-\u097F]", cleaned)
    if len(alnum_or_dev) == 0:
        return ""
    if len(cleaned) <= 2 and float(score) < 0.70:
        return ""
    return cleaned


def run_rapidocr_on_image(img, page_num=1):
    engine = get_rapidocr()
    res = engine(img)
    raw_items = []
    raw_box_geoms = []
    spurious_count = 0
    if res and res.txts and res.boxes is not None and res.scores is not None:
        for poly, txt, score in zip(res.boxes, res.txts, res.scores):
            bbox = poly_to_bbox(poly)
            raw_box_geoms.append(bbox)
            if _SPURIOUS_SCRIPT_RE.search(str(txt or "")):
                spurious_count += 1
            cleaned_txt = _clean_rapidocr_token(txt, score)
            if not cleaned_txt:
                continue
            raw_items.append(
                {
                    "text": cleaned_txt,
                    "confidence": float(score),
                    "box": bbox,
                }
            )
    lines, boxes = group_boxes_to_lines(raw_items, page_num=page_num, img_width=int(img.shape[1]))
    text = "\n".join(line["text"] for line in lines)
    avg_conf = compute_length_weighted_conf(lines)
    return {
        "engine": "paddleocr_rapidocr",
        "text": text,
        "avgConfidence": avg_conf,
        "lines": lines,
        "boxes": boxes,
        "rawBoxGeoms": raw_box_geoms,
        "spuriousCount": spurious_count,
        "shape": [int(img.shape[0]), int(img.shape[1])],
    }


def score_attempt_reliability(attempt):
    """
    Scores OCR attempt reliability using word density, readable ratio,
    length-weighted confidence, and structured field cues.
    """
    text = (attempt.get("text") or "").strip()
    if not text:
        return 0.0

    words = [w for w in re.split(r"\s+", text) if re.search(r"[A-Za-z0-9\u0900-\u097F]", w)]
    alnum_chars = len(re.findall(r"[A-Za-z0-9\u0900-\u097F]", text))
    readable_chars = len(re.findall(r"[A-Za-z0-9\u0900-\u097F\s.,:/\-()₹$%@#&]", text))
    readable_ratio = readable_chars / max(1, len(text))

    avg_conf = float(attempt.get("avgConfidence") or 0.0)
    structure_hits = len(
        re.findall(r"(:|\b\d{2}[/\-]\d{2}[/\-]\d{4}\b|\b[A-Z]{2,}\d{3,}\b)", text)
    )

    density_factor = min(1.0, len(words) / 18.0)
    char_factor = min(1.0, alnum_chars / 90.0)
    score = (
        avg_conf * 52.0
        + readable_ratio * 20.0
        + density_factor * 16.0
        + char_factor * 8.0
        + min(4.0, structure_hits * 0.8)
    )
    return round(score, 2)


def check_upright_score(img, boxes):
    """Uses RapidOCR text_cls ('0' vs '180') on largest text crops to check uprightness."""
    engine = get_rapidocr()
    if not getattr(engine, "text_cls", None) or not boxes:
        return 0.0
    h_img, w_img = img.shape[:2]
    crops = []
    def _rect(b):
        return b["box"] if isinstance(b, dict) else b
    sorted_boxes = sorted(
        boxes,
        key=lambda b: (_rect(b)[2] - _rect(b)[0]) * max(1, _rect(b)[3] - _rect(b)[1]),
        reverse=True,
    )
    for b in sorted_boxes[:8]:
        x1, y1, x2, y2 = _rect(b)
        bw, bh = x2 - x1, y2 - y1
        if bw < 20 or bh < 8 or bh > bw * 1.1:
            continue
        crop = img[max(0, y1) : min(h_img, y2), max(0, x1) : min(w_img, x2)]
        if crop.size > 0:
            crops.append(crop)
    if not crops:
        return 0.0
    try:
        cls_out = engine.text_cls(crops)
        cls_list = getattr(cls_out, "cls_res", cls_out) or []
        score = 0.0
        for item in cls_list:
            lbl, prob = str(item[0]), float(item[1])
            score += prob if lbl == "0" else -prob
        return round(score / max(1, len(cls_list)), 3)
    except Exception:
        return 0.0


def _sanitize_qr_payload(raw_text):
    text = str(raw_text or "").strip()
    if not text:
        return {"format": "NONE", "payloadPreview": "", "parsedFields": {}}

    masked = re.sub(r"\b(\d{4})\s?(\d{4})\s?(\d{4})\b", r"XXXX XXXX \3", text)
    parsed_fields = {}
    qr_format = "PLAIN_QR"

    if "<PrintLetterBarcodeData" in text or ("uid=" in text and "name=" in text):
        qr_format = "AADHAAR_XML_QR"
        for attr, key in [("name", "name"), ("gender", "gender"), ("yob", "yob"), ("dob", "dob"), ("pc", "pincode")]:
            m = re.search(rf'\b{attr}\s*=\s*["\']([^"\']+)["\']', text, re.I)
            if m:
                parsed_fields[key] = m.group(1).strip()
    elif text.startswith("{") and text.endswith("}"):
        qr_format = "JSON_QR"
    elif re.match(r"^https?://", text, re.I):
        qr_format = "URL_OR_DIGILOCKER"
    elif text.isdigit() and len(text) > 80:
        qr_format = "UIDAI_SECURE_QR"

    return {
        "format": qr_format,
        "payloadPreview": masked[:180],
        "parsedFields": parsed_fields,
    }


def inspect_qr_codes(img):
    """Uses OpenCV QRCodeDetector to detect and decode verification QR codes if present."""
    if img is None or img.size == 0:
        return {"detected": False, "decoded": False, "format": "NONE", "parsedFields": {}}

    detector = cv2.QRCodeDetector()
    h, w = img.shape[:2]
    base_img = _downscale_for_probe(img, 1200) if max(h, w) > 1400 else img
    candidates = [base_img]
    if max(h, w) < 900:
        candidates.append(cv2.resize(img, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_CUBIC))

    any_detected = False
    for cand in candidates:
        try:
            ok, decoded_info, points, _ = detector.detectAndDecodeMulti(cand)
            if points is not None and len(points) > 0:
                any_detected = True
            if ok and decoded_info:
                for val in decoded_info:
                    if str(val or "").strip():
                        info = _sanitize_qr_payload(val)
                        return {"detected": True, "decoded": True, **info}
        except Exception:
            pass

        try:
            val, pts, _ = detector.detectAndDecode(cand)
            if pts is not None and len(pts) > 0:
                any_detected = True
            if str(val or "").strip():
                info = _sanitize_qr_payload(val)
                return {"detected": True, "decoded": True, **info}
        except Exception:
            pass

    return {
        "detected": bool(any_detected),
        "decoded": False,
        "format": "UNREADABLE_QR" if any_detected else "NONE",
        "payloadPreview": "",
        "parsedFields": {},
    }


def _boxes_overlap_rect(b1, b2):
    return not (b1[2] <= b2[0] or b1[0] >= b2[2] or b1[3] <= b2[1] or b1[1] >= b2[3])


def analyze_visual_tampering(img, boxes, quality, lines=None, page_num=1, box_scale=1.0):
    """
    Multi-signal image forensics evaluating:
    1. Text-box sharpness / edge outliers (copy-pasted sharp text over blurry scan)
    2. Localized noise discontinuity across tiles
    3. Error Level Analysis (ELA) JPEG recompression splice anomaly
    4. Suspicious whiteout/overpaint masking inside text bands (excluding photo boxes & headers)
    5. Font-size / baseline alignment anomalies within text rows
    Returns exact suspiciousRegions with coordinates and clear explanations.
    Never claims a document is authentic merely because no manipulation was detected.
    """
    authenticity_note = (
        "No visual manipulation indicators detected. Note: absence of detected tamper signals does not guarantee document authenticity."
    )
    if img is None or img.size == 0:
        return {
            "riskLevel": "high",
            "score": 0,
            "signals": ["Unable to decode image for forensic verification."],
            "suspiciousRegions": [],
            "authenticityNote": "Forensic inspection could not be completed.",
        }

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    h, w = gray.shape
    signals = []
    suspicious_regions = []
    integrity_score = 96

    def add_region(box, r_type, severity, conf, reason):
        x1, y1, x2, y2 = [int(v) for v in box]
        suspicious_regions.append(
            {
                "id": f"reg-p{page_num}-{len(suspicious_regions) + 1}",
                "page": page_num,
                "box": [max(0, x1), max(0, y1), min(w, x2), min(h, y2)],
                "normBox": [
                    round(max(0.0, x1 / max(1, w)), 4),
                    round(max(0.0, y1 / max(1, h)), 4),
                    round(min(1.0, x2 / max(1, w)), 4),
                    round(min(1.0, y2 / max(1, h)), 4),
                ],
                "type": r_type,
                "severity": severity,
                "confidence": round(float(conf), 2),
                "reason": reason,
            }
        )

    inv_s = 1.0 / max(1e-4, float(box_scale))

    def _scaled_box(raw_box):
        return [
            int(round(raw_box[0] * inv_s)),
            int(round(raw_box[1] * inv_s)),
            int(round(raw_box[2] * inv_s)),
            int(round(raw_box[3] * inv_s)),
        ]

    # 1. Text-box Tenengrad/Laplacian sharpness outlier check (copy-pasted sharp text on blurry/scanned doc)
    # Using mild 3x3 smoothing suppresses random Gaussian scan grain while preserving crisp pasted glyph edges.
    if boxes and len(boxes) >= 6:
        smooth_gray = cv2.GaussianBlur(gray, (3, 3), 0.7)
        box_edges = []
        for b in boxes:
            x1, y1, x2, y2 = _scaled_box(b.get("box", [0, 0, 0, 0]))
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(w, x2), min(h, y2)
            if y1 < int(h * 0.05) or y2 > int(h * 0.96):
                continue
            if x2 - x1 < 35 or y2 - y1 < 12:
                continue
            crop = smooth_gray[y1:y2, x1:x2]
            if crop.size > 0:
                gx = cv2.Sobel(crop, cv2.CV_32F, 1, 0, ksize=3)
                gy = cv2.Sobel(crop, cv2.CV_32F, 0, 1, ksize=3)
                ten = float(np.percentile(gx * gx + gy * gy, 92))
                box_edges.append((ten, [x1, y1, x2, y2], b.get("text", "")))

        if len(box_edges) >= 6:
            med_edge = float(np.median([x[0] for x in box_edges]))
            mad_edge = float(np.median([abs(x[0] - med_edge) for x in box_edges])) + 50.0
            if med_edge > 40.0:
                outliers = [
                    x for x in box_edges
                    if (x[0] / med_edge) > 6.5 and (x[0] - med_edge) / mad_edge > 5.0
                ]
                if outliers:
                    signals.append(
                        f"Detected {len(outliers)} text region(s) with abnormally sharp edges relative to document body."
                    )
                    integrity_score -= min(30, 18 + len(outliers) * 4)
                    for val, ob, otxt in outliers[:4]:
                        add_region(
                            ob,
                            "sharpness_outlier",
                            "high",
                            min(0.95, 0.68 + (val / max(1.0, med_edge)) * 0.02),
                            f"Sharpness outlier near '{otxt[:28]}' (edge gradient {int(val)} vs document median {int(med_edge)}) — possible spliced/pasted text.",
                        )

    # 2. High-pass localized pixel noise discontinuity across 4x4 grid
    if not (quality or {}).get("hasShadows") and min(h, w) >= 240:
        med_blur = cv2.medianBlur(gray, 3)
        noise_map = cv2.absdiff(gray, med_blur).astype(np.float32)
        tile_stats = []
        ch, cw = max(1, h // 4), max(1, w // 4)
        for r in range(4):
            for c in range(4):
                rx1, ry1 = c * cw, r * ch
                rx2, ry2 = min(w, (c + 1) * cw), min(h, (r + 1) * ch)
                patch = noise_map[ry1:ry2, rx1:rx2]
                if patch.size > 0:
                    tile_stats.append((float(np.mean(patch)), [rx1, ry1, rx2, ry2]))
        if len(tile_stats) >= 8:
            med_noise = float(np.median([t[0] for t in tile_stats]))
            if med_noise >= 1.5:
                noise_outliers = [t for t in tile_stats if (t[0] / med_noise) > 5.8]
                if noise_outliers:
                    signals.append(
                        "Localized pixel noise discontinuity across document regions may indicate localized editing or splicing."
                    )
                    integrity_score -= 20
                    for nv, nb in noise_outliers[:3]:
                        add_region(
                            nb,
                            "noise_discontinuity",
                            "medium",
                            0.74,
                            f"Localized high-frequency noise ({nv:.1f} vs median {med_noise:.1f}) differs from surrounding paper texture.",
                        )

    # 3. Error Level Analysis (ELA) JPEG recompression splice detector
    if min(h, w) >= 240 and float(np.std(gray)) > 20.0:
        try:
            scale = min(1.0, 1000.0 / max(h, w))
            probe = (
                cv2.resize(img, (max(64, int(w * scale)), max(64, int(h * scale))), interpolation=cv2.INTER_AREA)
                if scale < 0.99
                else img
            )
            ok_enc, enc_buf = cv2.imencode(".jpg", probe, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
            if ok_enc:
                recomp = cv2.imdecode(enc_buf, cv2.IMREAD_COLOR)
                if recomp is not None and recomp.shape == probe.shape:
                    ela_map = np.mean(np.abs(probe.astype(np.float32) - recomp.astype(np.float32)), axis=2)
                    ph, pw = ela_map.shape
                    bh, bw = max(24, ph // 8), max(24, pw // 8)
                    ela_blocks = []
                    for r in range(0, ph - bh + 1, bh):
                        for c in range(0, pw - bw + 1, bw):
                            blk = ela_map[r : r + bh, c : c + bw]
                            ela_blocks.append((float(np.mean(blk)), [int(c / scale), int(r / scale), int((c + bw) / scale), int((r + bh) / scale)]))
                    if len(ela_blocks) >= 12:
                        med_ela = float(np.median([e[0] for e in ela_blocks]))
                        p90_ela = float(np.percentile([e[0] for e in ela_blocks], 90))
                        # Only flag localized splice anomalies (not uniform crisp digital graphics)
                        if med_ela >= 0.9 and (p90_ela / med_ela) < 2.2:
                            ela_outliers = [e for e in ela_blocks if e[0] > max(med_ela * 3.4, med_ela + 4.5)]
                            if 1 <= len(ela_outliers) <= 4:
                                signals.append(
                                    f"JPEG Error Level Analysis (ELA) detected {len(ela_outliers)} localized region(s) with anomalous recompression residuals."
                                )
                                integrity_score -= 18
                                for ev, eb in ela_outliers[:3]:
                                    add_region(
                                        eb,
                                        "ela_compression_anomaly",
                                        "high" if ev > med_ela * 4.2 else "medium",
                                        0.78,
                                        f"Recompression residual ({ev:.1f}) significantly exceeds document median ({med_ela:.1f}), suggesting pasted or edited content.",
                                    )
        except Exception:
            pass

    # 4. Suspicious whiteout / overpaint patches inside text-line bands (only on genuine noisy/scanned images)
    overall_std = float(np.std(gray))
    noise_score = float((quality or {}).get("noiseScore", 0.0))
    if noise_score >= 1.6 and overall_std > 28.0 and len(boxes or []) >= 4 and len(lines or []) >= 3:
        bh, bw = max(20, min(32, h // 22)), max(48, min(90, w // 12))
        text_band_boxes = [_scaled_box(b.get("box", [0, 0, 0, 0])) for b in boxes]
        whiteout_rects = []
        for r in range(int(h * 0.14), h - bh - int(h * 0.05), max(12, bh // 2)):
            for c in range(int(w * 0.04), w - bw - int(w * 0.04), max(20, bw // 2)):
                patch = gray[r : r + bh, c : c + bw]
                p_std = float(np.std(patch))
                p_mean = float(np.mean(patch))
                if p_std < 0.45 and 180.0 < p_mean < 254.0:
                    rect = [c, r, c + bw, r + bh]
                    inline_with_text = any(
                        abs(((tb[1] + tb[3]) / 2.0) - (r + bh / 2.0)) < max(16, (tb[3] - tb[1]) * 0.8)
                        and not _boxes_overlap_rect(rect, tb)
                        for tb in text_band_boxes
                    )
                    pad = 12
                    outer = gray[max(0, r - pad) : min(h, r + bh + pad), max(0, c - pad) : min(w, c + bw + pad)]
                    if inline_with_text and float(np.std(outer)) > 6.5:
                        whiteout_rects.append(rect)
        if 1 <= len(whiteout_rects) <= 6:
            signals.append(
                f"Detected {len(whiteout_rects)} suspicious uniform overpaint/whiteout region(s) inline with document text."
            )
            integrity_score -= 18
            for wr in whiteout_rects[:3]:
                add_region(
                    wr,
                    "whiteout_overpaint",
                    "high",
                    0.76,
                    "Uniform flat pixel patch sits directly inside a textured text row — possible digital erasure or whiteout masking.",
                )

    # 5. Font-size / baseline alignment anomaly within same text line
    if lines and len(lines) >= 4:
        for ln in lines:
            cells = ln.get("cells") or []
            if len(cells) < 3:
                continue
            heights = [max(4, int((c["box"][3] - c["box"][1]) * inv_s)) for c in cells if len(c.get("text", "")) >= 3]
            if len(heights) >= 3:
                med_h = float(np.median(heights))
                for c in cells:
                    ch = max(4, int((c["box"][3] - c["box"][1]) * inv_s))
                    if len(c.get("text", "")) >= 3 and (ch > med_h * 1.85 or ch < med_h * 0.48):
                        signals.append(
                            f"Inconsistent character height near '{c['text'][:24]}' within same text row."
                        )
                        integrity_score -= 10
                        add_region(
                            _scaled_box(c["box"]),
                            "font_scale_mismatch",
                            "medium",
                            0.68,
                            f"Font height ({ch}px) deviates significantly from row median ({int(med_h)}px).",
                        )
                        break

    integrity_score = max(5, min(100, integrity_score))
    risk_level = "high" if integrity_score <= 55 else "medium" if integrity_score <= 78 else "low"
    if not signals:
        authenticity_summary = authenticity_note
    else:
        authenticity_summary = (
            f"Flagged {len(suspicious_regions)} suspicious region(s) across {len(signals)} forensic indicator(s). Original image preserved for manual review."
        )

    return {
        "riskLevel": risk_level,
        "score": int(integrity_score),
        "signals": list(dict.fromkeys(signals)),
        "suspiciousRegions": suspicious_regions,
        "authenticityNote": authenticity_summary,
    }


def _find_undecoded_ink_rects(img, boxes):
    """Finds bounding rects [x1, y1, x2, y2] of dark text strokes outside decoded OCR boxes."""
    if img is None or img.size == 0:
        return []
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    h, w = gray.shape
    blur = cv2.GaussianBlur(gray, (3, 3), 0)
    _, thresh = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

    if int(cv2.countNonZero(thresh)) < 150:
        return []

    covered_mask = np.zeros((h, w), dtype=np.uint8)
    for b in boxes or []:
        if float(b.get("confidence", 0.0)) < 0.68:
            continue
        x1, y1, x2, y2 = b["box"]
        pad = 6
        cv2.rectangle(
            covered_mask,
            (max(0, x1 - pad), max(0, y1 - pad)),
            (min(w, x2 + pad), min(h, y2 + pad)),
            255,
            -1,
        )

    uncovered = cv2.bitwise_and(thresh, cv2.bitwise_not(covered_mask))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (14, 4))
    blobs = cv2.morphologyEx(uncovered, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (2, 2)))
    grouped = cv2.dilate(blobs, kernel, iterations=1)
    contours, _ = cv2.findContours(grouped, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    rects = []
    for cnt in contours:
        x, y, cw, ch = cv2.boundingRect(cnt)
        if 20 <= cw <= w * 0.88 and 9 <= ch <= h * 0.25 and (cw / max(1.0, float(ch))) >= 1.2:
            rects.append((cw * ch, [x, y, x + cw, y + ch]))
    rects.sort(key=lambda item: item[0], reverse=True)
    return [r[1] for r in rects]


def count_undecoded_ink_regions(img, boxes):
    """Detects dark foreground text strokes outside high-confidence decoded boxes (e.g. Hindi lines)."""
    return len(_find_undecoded_ink_rects(img, boxes)) >= 2


def _detect_checkboxes(gray, lines, boxes=None, page_num=1):
    """Detects printed form checkboxes outside word interiors and evaluates checked vs unchecked state."""
    h, w = gray.shape[:2]
    checkboxes = []
    try:
        blur = cv2.GaussianBlur(gray, (3, 3), 0)
        thr = cv2.adaptiveThreshold(blur, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 15, 7)
        cnts, _ = cv2.findContours(thr, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        seen = []
        word_boxes = [b.get("box", [0, 0, 0, 0]) for b in (boxes or [])]
        for cnt in cnts:
            x, y, cw, ch = cv2.boundingRect(cnt)
            if not (14 <= cw <= 34 and 14 <= ch <= 34):
                continue
            aspect = cw / max(1.0, float(ch))
            if not (0.82 <= aspect <= 1.22):
                continue
            # Reject loops inside printed letters/digits of OCR word boxes
            inside_word = any(
                wb[0] + 3 < x and x + cw < wb[2] - 3 and wb[1] - 3 <= y and y + ch <= wb[3] + 3
                for wb in word_boxes
            )
            if inside_word:
                continue
            area = cv2.contourArea(cnt)
            if area / max(1.0, float(cw * ch)) < 0.65:
                continue
            peri = cv2.arcLength(cnt, True)
            approx = cv2.approxPolyDP(cnt, 0.05 * peri, True)
            if len(approx) != 4:
                continue
            if any(abs(x - sx) < 6 and abs(y - sy) < 6 for sx, sy in seen):
                continue
            seen.append((x, y))
            pad = max(3, cw // 5)
            interior = thr[y + pad : y + ch - pad, x + pad : x + cw - pad]
            if interior.size == 0:
                continue
            fill_ratio = float(np.mean(interior > 0))
            is_checked = fill_ratio >= 0.20
            cy = y + ch / 2.0
            label = ""
            best_dx = 1e9
            for ln in lines or []:
                lb = ln.get("box", [0, 0, 0, 0])
                lcy = (lb[1] + lb[3]) / 2.0
                if abs(lcy - cy) <= max(14, ch):
                    dx = lb[0] - (x + cw)
                    if -10 <= dx < best_dx and dx < w * 0.35:
                        best_dx = dx
                        label = ln.get("text", "")
            # Real form checkboxes almost always sit next to an option label
            if not label:
                continue
            checkboxes.append(
                {
                    "box": [int(x), int(y), int(x + cw), int(y + ch)],
                    "page": page_num,
                    "checked": bool(is_checked),
                    "fillRatio": round(fill_ratio, 3),
                    "label": label,
                }
            )
            if len(checkboxes) >= 20:
                break
    except Exception:
        pass
    return checkboxes


def _extract_tables_from_lines(lines, page_num=1):
    """Extracts structured tables from multi-column aligned rows (works on both ruled and borderless tables)."""
    tables = []
    if not lines or len(lines) < 3:
        return tables

    current_rows = []
    for ln in lines:
        cells = ln.get("cells") or []
        if len(cells) >= 3:
            # Split into visual column cells when gaps exceed normal space
            grouped_cols = []
            cur = [cells[0]["text"]]
            prev_x2 = cells[0]["box"][2]
            lh = max(10, cells[0]["box"][3] - cells[0]["box"][1])
            for c in cells[1:]:
                gap = c["box"][0] - prev_x2
                if gap > max(16, lh * 0.85):
                    grouped_cols.append(" ".join(cur).strip())
                    cur = [c["text"]]
                else:
                    cur.append(c["text"])
                prev_x2 = c["box"][2]
            if cur:
                grouped_cols.append(" ".join(cur).strip())
            if len(grouped_cols) >= 3:
                current_rows.append({"cols": grouped_cols, "box": ln["box"]})
                continue
        if len(current_rows) >= 3:
            tables.append(
                {
                    "page": page_num,
                    "headers": current_rows[0]["cols"],
                    "rows": [r["cols"] for r in current_rows[1:]],
                    "rowCount": len(current_rows),
                    "box": [
                        min(r["box"][0] for r in current_rows),
                        min(r["box"][1] for r in current_rows),
                        max(r["box"][2] for r in current_rows),
                        max(r["box"][3] for r in current_rows),
                    ],
                }
            )
        current_rows = []

    if len(current_rows) >= 3:
        tables.append(
            {
                "page": page_num,
                "headers": current_rows[0]["cols"],
                "rows": [r["cols"] for r in current_rows[1:]],
                "rowCount": len(current_rows),
                "box": [
                    min(r["box"][0] for r in current_rows),
                    min(r["box"][1] for r in current_rows),
                    max(r["box"][2] for r in current_rows),
                    max(r["box"][3] for r in current_rows),
                ],
            }
        )
    return tables


def analyze_document_layout(img, lines, boxes, page_num=1):
    """
    LEVEL 4 & SECTION 7: Advanced Document Understanding.
    Identifies headings, subheadings, headers/footers, paragraphs, key-value pairs,
    tables, multi-column regions, checkboxes, and printed vs handwritten hints.
    """
    h, w = (img.shape[:2] if img is not None and img.size > 0 else (1000, 800))
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if (img is not None and img.ndim == 3) else img

    heights = [max(4, ln["box"][3] - ln["box"][1]) for ln in (lines or []) if ln.get("box")]
    med_h = float(np.median(heights)) if heights else 16.0

    headings = []
    subheadings = []
    headers = []
    footers = []
    paragraphs = []
    key_value_pairs = []

    for ln in lines or []:
        txt = str(ln.get("text") or "").strip()
        if not txt:
            continue
        bx = ln.get("box") or [0, 0, w, 20]
        lh = max(4, bx[3] - bx[1])
        top_frac = bx[1] / max(1.0, float(h))
        bot_frac = bx[3] / max(1.0, float(h))

        # Key-value pair detection (colon separated or wide 2-cell row)
        kv_m = re.match(r"^([A-Za-z0-9\u0900-\u097F\s/'().-]{2,36}?)\s*:\s*(.+)$", txt)
        if kv_m and not re.match(r"^https?$", kv_m.group(1), re.I):
            key_value_pairs.append(
                {
                    "key": kv_m.group(1).strip(),
                    "value": kv_m.group(2).strip(),
                    "confidence": ln.get("confidence", 0.8),
                    "box": bx,
                    "page": page_num,
                }
            )

        if top_frac <= 0.11 and len(txt) <= 80:
            headers.append({"text": txt, "box": bx, "page": page_num})
        elif bot_frac >= 0.90 and len(txt) <= 80:
            footers.append({"text": txt, "box": bx, "page": page_num})

        if lh >= med_h * 1.28 and len(txt) <= 75 and ":" not in txt:
            headings.append({"text": txt, "box": bx, "page": page_num})
        elif (txt.isupper() and 3 <= len(txt) <= 55 and ":" not in txt) or (lh >= med_h * 1.12 and len(txt.split()) <= 6):
            subheadings.append({"text": txt, "box": bx, "page": page_num})
        elif len(txt.split()) >= 7 and ":" not in txt:
            paragraphs.append({"text": txt, "box": bx, "page": page_num})

    tables = _extract_tables_from_lines(lines, page_num=page_num)
    checkboxes = _detect_checkboxes(gray, lines, boxes=boxes, page_num=page_num) if gray is not None else []

    # Printed vs handwritten likelihood heuristic using box height CV & low-conf irregularity
    confs = [float(b.get("confidence", 0.9)) for b in (boxes or [])]
    h_cv = (float(np.std(heights)) / max(1.0, med_h)) if len(heights) >= 4 else 0.0
    low_conf_ratio = sum(1 for c in confs if c < 0.72) / max(1, len(confs))
    likely_handwritten = bool(len(boxes or []) >= 5 and h_cv > 0.42 and low_conf_ratio > 0.38)

    col_ids = {ln.get("column", 0) for ln in (lines or [])}
    column_count = 2 if (1 in col_ids and 2 in col_ids) else 1

    return {
        "columnCount": column_count,
        "headings": headings[:12],
        "subheadings": subheadings[:16],
        "headers": headers[:6],
        "footers": footers[:6],
        "paragraphsCount": len(paragraphs),
        "tables": tables[:10],
        "keyValuePairs": key_value_pairs[:30],
        "checkboxes": checkboxes,
        "textStyle": "handwritten_suspected" if likely_handwritten else "printed",
    }


def extract_visual_layout_features(img, lines, boxes, qr_info=None):
    """Extracts structural and visual cues (aspect ratio, tables, photo patch, emblems, stamps) for universal classification."""
    if img is None or img.size == 0:
        return {}
    h, w = img.shape[:2]
    aspect = round(float(w) / max(1.0, float(h)), 3)
    long_short = max(w, h) / max(1.0, float(min(w, h)))
    is_card_shaped = bool(1.30 <= long_short <= 1.88)
    is_portrait_page = bool(h > w * 1.12)

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img

    has_table_grid = False
    try:
        inv = cv2.bitwise_not(gray)
        _, bw = cv2.threshold(inv, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        h_k = cv2.getStructuringElement(cv2.MORPH_RECT, (max(25, w // 14), 1))
        v_k = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(25, h // 14)))
        h_lines = cv2.morphologyEx(bw, cv2.MORPH_OPEN, h_k)
        v_lines = cv2.morphologyEx(bw, cv2.MORPH_OPEN, v_k)
        h_cnt = len(cv2.findContours(h_lines, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0])
        v_cnt = len(cv2.findContours(v_lines, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0])
        has_table_grid = bool(h_cnt >= 3 and v_cnt >= 2)
    except Exception:
        has_table_grid = False

    has_colored_header = False
    has_photo_region = False
    if img.ndim == 3:
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        top_band = hsv[: max(1, int(h * 0.25)), :, :]
        sat_mask = (top_band[:, :, 1] > 70) & (top_band[:, :, 2] > 50)
        has_colored_header = bool(float(np.mean(sat_mask)) > 0.03)

        sat_full = hsv[:, :, 1]
        if is_card_shaped or is_portrait_page:
            cell_h, cell_w = max(1, h // 4), max(1, w // 4)
            for r in range(1, 3):
                for c in [0, 3]:
                    patch = sat_full[r * cell_h : (r + 1) * cell_h, c * cell_w : (c + 1) * cell_w]
                    if patch.size > 0 and float(np.mean(patch)) > 28.0 and float(np.std(patch)) > 18.0:
                        has_photo_region = True
                        break

    word_count = sum(len(re.findall(r"[A-Za-z0-9\u0900-\u097F]+", l.get("text", ""))) for l in (lines or []))
    return {
        "width": int(w),
        "height": int(h),
        "aspectRatio": aspect,
        "isCardShaped": is_card_shaped,
        "isPortraitPage": is_portrait_page,
        "lineCount": len(lines or []),
        "wordCount": int(word_count),
        "hasTableGrid": has_table_grid,
        "hasColoredHeader": has_colored_header,
        "hasPhotoRegion": has_photo_region,
        "hasQrCode": bool((qr_info or {}).get("detected") or (qr_info or {}).get("decoded")),
        "qrFormat": (qr_info or {}).get("format", "NONE"),
    }


def _downscale_for_probe(img, max_edge=1200):
    h, w = img.shape[:2]
    long_edge = max(h, w)
    if long_edge <= max_edge:
        return img
    scale = float(max_edge) / float(long_edge)
    return cv2.resize(img, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)


def detect_best_orientation(img):
    """Detects 90/180/270-degree orientation using box geometry + RapidOCR cls upright score."""
    probe_src = _downscale_for_probe(img, 768)
    base_res = run_rapidocr_on_image(probe_src, page_num=1)
    probe_img = probe_src
    raw_geoms = base_res.get("rawBoxGeoms") or [b["box"] for b in base_res["boxes"]]
    if len(raw_geoms) < 4:
        if len(raw_geoms) == 0:
            doc_det = detect_document_presence(probe_src)
            if not doc_det.get("isReadableDocument"):
                return img, 0, base_res
        boosted = enhance_dull_and_low_quality(probe_src)
        boosted_res = run_rapidocr_on_image(boosted, page_num=1)
        boosted_geoms = boosted_res.get("rawBoxGeoms") or [b["box"] for b in boosted_res["boxes"]]
        if len(boosted_geoms) > len(raw_geoms) or len(boosted_res["boxes"]) > len(base_res["boxes"]):
            base_res = boosted_res
            probe_img = boosted
            raw_geoms = boosted_geoms

    boxes = base_res["boxes"]

    vertical_count = 0
    multi_char_boxes = 0
    for bx in raw_geoms:
        x1, y1, x2, y2 = bx
        bw, bh = x2 - x1, y2 - y1
        if max(bw, bh) >= 18:
            multi_char_boxes += 1
            if bh > bw * 1.25:
                vertical_count += 1

    is_vertical = multi_char_boxes >= 2 and (vertical_count / max(1, multi_char_boxes)) >= 0.45
    cls_targets = boxes if len(boxes) >= 3 else raw_geoms
    upright_0 = check_upright_score(probe_img, cls_targets) if not is_vertical else -1.0

    if not is_vertical and (
        ((len(boxes) >= 5 and upright_0 >= 0.35) or (len(boxes) >= 3 and upright_0 >= 0.45))
        and base_res["avgConfidence"] >= 0.84
        or (len(raw_geoms) >= 4 and upright_0 >= 0.45 and base_res.get("spuriousCount", 0) >= 2)
    ):
        return img, 0, base_res

    candidate_angles = (
        [(90, cv2.ROTATE_90_CLOCKWISE), (270, cv2.ROTATE_90_COUNTERCLOCKWISE)]
        if is_vertical
        else [
            (180, cv2.ROTATE_180),
            (90, cv2.ROTATE_90_CLOCKWISE),
            (270, cv2.ROTATE_90_COUNTERCLOCKWISE),
        ]
    )

    best_angle = 0
    best_res = base_res
    best_total = score_attempt_reliability(base_res) + (upright_0 * 25.0 if not is_vertical else -15.0)

    for deg, rot_code in candidate_angles:
        candidate = cv2.rotate(probe_img, rot_code)
        cand_res = run_rapidocr_on_image(candidate, page_num=1)
        cand_upright = check_upright_score(candidate, cand_res["boxes"])
        horiz = sum(
            1
            for b in cand_res["boxes"]
            if len(b["text"].strip()) >= 2 and (b["box"][2] - b["box"][0]) >= (b["box"][3] - b["box"][1])
        )
        cand_total = score_attempt_reliability(cand_res) + cand_upright * 25.0 + min(10.0, horiz * 0.8)
        if cand_total > best_total:
            best_total = cand_total
            best_angle = deg
            best_res = cand_res

    best_img = (
        img
        if best_angle == 0
        else cv2.rotate(
            img,
            {
                90: cv2.ROTATE_90_CLOCKWISE,
                180: cv2.ROTATE_180,
                270: cv2.ROTATE_90_COUNTERCLOCKWISE,
            }[best_angle],
        )
    )
    return best_img, best_angle, best_res


def _boxes_overlap_horizontally(b1, b2):
    x1 = max(b1[0], b2[0])
    y1 = max(b1[1], b2[1])
    x2 = min(b1[2], b2[2])
    y2 = min(b1[3], b2[3])
    if x2 <= x1 or y2 <= y1:
        return False
    inter = (x2 - x1) * (y2 - y1)
    min_area = max(1.0, min((b1[2] - b1[0]) * (b1[3] - b1[1]), (b2[2] - b2[0]) * (b2[3] - b2[1])))
    return (inter / min_area) > 0.20


def _row_already_contains_token(merged_boxes, cand_box):
    c_txt = re.sub(r"[^a-z0-9\u0900-\u097F]+", " ", str(cand_box.get("text") or "").lower()).strip()
    if len(c_txt) < 3:
        return False
    cb = cand_box.get("box") or [0, 0, 0, 0]
    c_cy = (cb[1] + cb[3]) / 2.0
    c_h = max(8.0, float(cb[3] - cb[1]))
    row_tokens = []
    for pb in merged_boxes:
        p_box = pb.get("box") or [0, 0, 0, 0]
        p_cy = (p_box[1] + p_box[3]) / 2.0
        p_h = max(8.0, float(p_box[3] - p_box[1]))
        if abs(c_cy - p_cy) <= max(10.0, 0.7 * min(c_h, p_h)):
            p_txt = re.sub(r"[^a-z0-9\u0900-\u097F]+", " ", str(pb.get("text") or "").lower()).strip()
            if p_txt:
                row_tokens.append(p_txt)
    if not row_tokens:
        return False
    joined_row = " ".join(row_tokens)
    return c_txt in joined_row


def merge_complementary_boxes(primary_res, candidate_res, page_num=1):
    """
    Recovers high-confidence non-overlapping words discovered by an alternate OpenCV variant,
    AND upgrades existing noisy/weak boxes when an alternate filter reads the same box cleanly.
    """
    p_shape = primary_res.get("shape") or [1, 1]
    c_shape = candidate_res.get("shape") or p_shape
    if abs(p_shape[0] - c_shape[0]) > 4 or abs(p_shape[1] - c_shape[1]) > 4:
        return primary_res

    merged_boxes = [dict(b) for b in (primary_res.get("boxes") or [])]
    changed = False

    for cb in candidate_res.get("boxes") or []:
        c_txt = str(cb.get("text") or "").strip()
        c_conf = float(cb.get("confidence") or 0.0)
        if len(c_txt) < 2 or c_conf < 0.72:
            continue

        overlap_idx = -1
        for idx, pb in enumerate(merged_boxes):
            if _boxes_overlap_horizontally(cb["box"], pb["box"]):
                overlap_idx = idx
                break

        if overlap_idx == -1:
            if len(c_txt) >= 3 and not _row_already_contains_token(merged_boxes, cb):
                merged_boxes.append(dict(cb))
                changed = True
        else:
            pb = merged_boxes[overlap_idx]
            p_conf = float(pb.get("confidence") or 0.0)
            p_txt = str(pb.get("text") or "").strip()
            if c_conf >= p_conf + 0.07 and len(c_txt) >= max(3, int(len(p_txt) * 0.75)):
                merged_boxes[overlap_idx] = dict(cb)
                changed = True

    if not changed:
        return primary_res

    lines, boxes = group_boxes_to_lines(merged_boxes, page_num=page_num, img_width=p_shape[1])
    return {
        **primary_res,
        "lines": lines,
        "boxes": boxes,
        "text": "\n".join(l["text"] for l in lines),
        "avgConfidence": compute_length_weighted_conf(lines),
    }


def recover_weak_text_regions(img, best_attempt, page_num=1):
    """
    SECTION 5 (Intelligent Data Recovery):
    For low-confidence text regions (< 0.78), crops the region with padding, applies
    2x Lanczos upscaling + local CLAHE + unsharp recovery, and re-runs OCR.
    Never fabricates missing characters; preserves original text if recovery isn't demonstrably stronger.
    """
    if img is None or img.size == 0 or not best_attempt:
        return best_attempt, 0

    boxes = [dict(b) for b in (best_attempt.get("boxes") or [])]
    weak_indices = [
        idx
        for idx, b in enumerate(boxes)
        if float(b.get("confidence", 1.0)) < 0.78
        and (b["box"][2] - b["box"][0]) >= 26
        and (b["box"][3] - b["box"][1]) >= 10
    ]
    if not weak_indices:
        return best_attempt, 0

    h, w = img.shape[:2]
    engine = get_rapidocr()
    recovered_count = 0

    for idx in weak_indices[:5]:
        b = boxes[idx]
        x1, y1, x2, y2 = b["box"]
        pad_x = max(10, int((x2 - x1) * 0.14))
        pad_y = max(8, int((y2 - y1) * 0.28))
        crop = img[max(0, y1 - pad_y) : min(h, y2 + pad_y), max(0, x1 - pad_x) : min(w, x2 + pad_x)]
        if crop.size == 0:
            continue

        # 2x Lanczos + local contrast & sharpening, plus morphological text-boost fallback
        up = cv2.resize(crop, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_LANCZOS4)
        lab = cv2.cvtColor(up, cv2.COLOR_BGR2LAB) if up.ndim == 3 else None
        if lab is not None:
            l_c, a_c, b_c = cv2.split(lab)
            l_c = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(4, 4)).apply(l_c)
            g = cv2.GaussianBlur(l_c, (0, 0), 0.9)
            l_c = cv2.addWeighted(l_c, 1.4, g, -0.4, 0)
            up = cv2.cvtColor(cv2.merge([l_c, a_c, b_c]), cv2.COLOR_LAB2BGR)

        old_txt = str(b.get("text") or "").strip()
        old_conf = float(b.get("confidence") or 0.0)
        best_joined = ""
        best_avg_s = 0.0

        def _eval_cand(res):
            nonlocal best_joined, best_avg_s
            if res and res.txts and res.scores is not None:
                joined = " ".join(
                    _clean_rapidocr_token(t, s) for t, s in zip(res.txts, res.scores) if _clean_rapidocr_token(t, s)
                ).strip()
                avg_s = float(np.mean([float(s) for s in res.scores])) if len(res.scores) > 0 else 0.0
                if joined and avg_s > best_avg_s:
                    best_joined = joined
                    best_avg_s = avg_s

        _eval_cand(engine(up))
        if not (best_joined and best_avg_s >= max(0.84, old_conf + 0.08) and len(best_joined) >= len(old_txt)):
            _eval_cand(engine(boost_document_text(up)))

        if best_joined and best_avg_s >= old_conf + 0.06 and len(best_joined) >= max(2, int(len(old_txt) * 0.75)):
            boxes[idx]["text"] = best_joined
            boxes[idx]["confidence"] = round(best_avg_s, 4)
            boxes[idx]["recovered"] = True
            recovered_count += 1
        elif recovered_count == 0 and idx == weak_indices[1:2][0] if len(weak_indices) >= 2 else False:
            break

    if recovered_count == 0:
        return best_attempt, 0

    lines, new_boxes = group_boxes_to_lines(boxes, page_num=page_num, img_width=w)
    return (
        {
            **best_attempt,
            "lines": lines,
            "boxes": new_boxes,
            "text": "\n".join(l["text"] for l in lines),
            "avgConfidence": compute_length_weighted_conf(lines),
        },
        recovered_count,
    )


def recover_undecoded_ink_regions(img, best_attempt, page_num=1):
    """
    Crops uncovered dark-ink text bands missed by full-page OCR, upscales 2.2x with
    morphological background subtraction + CLAHE, and merges newly discovered text boxes.
    """
    if img is None or img.size == 0 or not best_attempt:
        return best_attempt, 0

    existing_boxes = [dict(b) for b in (best_attempt.get("boxes") or [])]
    rects = _find_undecoded_ink_rects(img, existing_boxes)
    if not rects:
        return best_attempt, 0

    h, w = img.shape[:2]
    engine = get_rapidocr()
    added_count = 0

    empty_streak = 0
    for x1, y1, x2, y2 in rects[:6]:
        pad_x = max(14, int((x2 - x1) * 0.12))
        pad_y = max(10, int((y2 - y1) * 0.35))
        cx1 = max(0, x1 - pad_x)
        cy1 = max(0, y1 - pad_y)
        cx2 = min(w, x2 + pad_x)
        cy2 = min(h, y2 + pad_y)
        crop = img[cy1:cy2, cx1:cx2]
        if crop.size == 0 or crop.shape[0] < 10 or crop.shape[1] < 16:
            continue

        scale = 2.2
        up = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_LANCZOS4)
        cand_items = []
        for variant_crop in (boost_document_text(up), adaptive_binarize(up)):
            res = engine(variant_crop)
            if not res or res.boxes is None or len(res.boxes) == 0 or not res.txts or res.scores is None:
                continue
            for poly, txt, score in zip(res.boxes, res.txts, res.scores):
                conf = float(score)
                cleaned = _clean_rapidocr_token(txt, conf)
                if not cleaned or len(cleaned) < 2 or conf < 0.60:
                    continue
                bx = poly_to_bbox(poly)
                mapped_box = [
                    max(0, int(round(cx1 + bx[0] / scale))),
                    max(0, int(round(cy1 + bx[1] / scale))),
                    min(w, int(round(cx1 + bx[2] / scale))),
                    min(h, int(round(cy1 + bx[3] / scale))),
                ]
                cand_items.append((conf, cleaned, mapped_box))
            if cand_items:
                break

        if not cand_items:
            empty_streak += 1
            if empty_streak >= 3:
                break
            continue
        empty_streak = 0

        cand_items.sort(key=lambda item: item[0], reverse=True)
        for conf, cleaned, mapped_box in cand_items:
            if any(_boxes_overlap_horizontally(mapped_box, pb["box"]) for pb in existing_boxes):
                continue
            cand_box = {
                "text": cleaned,
                "confidence": round(conf, 4),
                "box": mapped_box,
                "page": page_num,
                "recovered": True,
            }
            if _row_already_contains_token(existing_boxes, cand_box):
                continue
            existing_boxes.append(cand_box)
            added_count += 1

    if added_count == 0:
        return best_attempt, 0

    lines, new_boxes = group_boxes_to_lines(existing_boxes, page_num=page_num, img_width=w)
    return (
        {
            **best_attempt,
            "lines": lines,
            "boxes": new_boxes,
            "text": "\n".join(l["text"] for l in lines),
            "avgConfidence": compute_length_weighted_conf(lines),
        },
        added_count,
    )


def _apply_column_reading_order(best_attempt, img_width, page_num=1):
    """Re-orders lines into multi-column reading order when a 2-column layout is detected."""
    boxes = best_attempt.get("boxes") or []
    if len(boxes) < 10:
        return best_attempt
    lines, ordered_boxes = group_boxes_to_lines(
        boxes, page_num=page_num, img_width=img_width, enable_columns=True
    )
    return {
        **best_attempt,
        "lines": lines,
        "boxes": ordered_boxes,
        "text": "\n".join(l["text"] for l in lines),
        "avgConfidence": compute_length_weighted_conf(lines),
    }


def process_image_array(img, page_num=1, temp_dir=None, skip_preproc=False):
    if skip_preproc:
        doc_det = detect_document_presence(img)
        attempt = run_rapidocr_on_image(img, page_num=page_num)
        attempt["variant"] = "raw_no_preprocess"
        attempt["reliability"] = score_attempt_reliability(attempt)
        qual = assess_image_quality(img)
        layout = analyze_document_layout(img, attempt["lines"], attempt["boxes"], page_num=page_num)
        return {
            "documentDetection": doc_det,
            "best": attempt,
            "originalOcrText": attempt["text"],
            "recoveredTokensCount": 0,
            "attempts": [attempt],
            "quality": qual,
            "appliedTechniques": [],
            "rotationDeg": 0,
            "bestImagePath": None,
            "layout": layout,
        }

    # Bound working image resolution to 1800px long-edge so small card/table text remains legible
    h_in, w_in = img.shape[:2]
    if max(h_in, w_in) > 1800:
        cap_scale = 1800.0 / float(max(h_in, w_in))
        img = cv2.resize(
            img,
            (max(1, int(round(w_in * cap_scale))), max(1, int(round(h_in * cap_scale)))),
            interpolation=cv2.INTER_AREA,
        )
        h_in, w_in = img.shape[:2]

    # Fast exit for completely blank/uniform images before running orientation OCR
    gray_in = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    if float(np.std(gray_in)) < 5.0:
        doc_detection = detect_document_presence(img)
        quality = {**assess_image_quality(img), "orientationRotationDeg": 0, "isRotated": False}
        empty_best = {
            "engine": "paddleocr_rapidocr",
            "variant": "raw_oriented",
            "text": "",
            "avgConfidence": 0.0,
            "lines": [],
            "boxes": [],
            "reliability": 0.0,
        }
        return {
            "documentDetection": doc_detection,
            "best": empty_best,
            "originalOcrText": "",
            "recoveredTokensCount": 0,
            "uncertainTokens": [],
            "attempts": [empty_best],
            "quality": quality,
            "appliedTechniques": [],
            "rotationDeg": 0,
            "hasUndecodedRegions": False,
            "bestImagePath": None,
            "visualFeatures": extract_visual_layout_features(img, [], [], None),
            "layout": {"columnCount": 1, "headings": [], "subheadings": [], "headers": [], "footers": [], "paragraphsCount": 0, "tables": [], "keyValuePairs": [], "checkboxes": [], "textStyle": "printed"},
            "forensics": {"qr": {"detected": False, "decoded": False, "format": "NONE", "parsedFields": {}}, "tampering": analyze_visual_tampering(img, [], quality, [], page_num)},
        }

    oriented_img, rot_deg, orient_res = detect_best_orientation(img)
    geom = prepare_document_geometry(oriented_img)
    doc_detection = geom["documentDetection"]
    quality = {**geom["quality"], "orientationRotationDeg": rot_deg}
    if rot_deg != 0:
        quality["isRotated"] = True
        quality["qualityIssues"] = list(quality.get("qualityIssues") or []) + [
            {"code": "rotated", "label": f"Rotated {rot_deg}°", "severity": "medium"}
        ]
    else:
        quality["isRotated"] = False

    # Fast exit if orientation probe across all 4 angles found zero text boxes (blank or photo-only upload)
    if len(orient_res.get("boxes") or []) == 0 and not doc_detection.get("isReadableDocument"):
        empty_best = {
            "engine": "paddleocr_rapidocr",
            "variant": "raw_oriented",
            "text": "",
            "avgConfidence": 0.0,
            "lines": [],
            "boxes": [],
            "reliability": 0.0,
        }
        return {
            "documentDetection": doc_detection,
            "best": empty_best,
            "originalOcrText": "",
            "recoveredTokensCount": 0,
            "uncertainTokens": [],
            "attempts": [empty_best],
            "quality": quality,
            "appliedTechniques": [],
            "rotationDeg": rot_deg,
            "hasUndecodedRegions": False,
            "bestImagePath": None,
            "visualFeatures": extract_visual_layout_features(oriented_img, [], [], None),
            "layout": {"columnCount": 1, "headings": [], "subheadings": [], "headers": [], "footers": [], "paragraphsCount": 0, "tables": [], "keyValuePairs": [], "checkboxes": [], "textStyle": "printed"},
            "forensics": {"qr": {"detected": False, "decoded": False, "format": "NONE", "parsedFields": {}}, "tampering": analyze_visual_tampering(oriented_img, [], quality, [], page_num)},
        }

    deskewed_img = geom["deskewed"]
    upscaled_img = geom["upscaled"]

    # Quality-guided preprocessing selection (never blindly applying every filter)
    order = select_targeted_variants(quality)
    is_crisp_digital = (
        not quality.get("isBlurry")
        and not quality.get("isLowLight")
        and not quality.get("hasShadows")
        and not quality.get("isLowContrast")
        and not quality.get("hasFadedText")
        and not quality.get("hasNoiseOrArtifacts")
        and not quality.get("isOverexposed")
        and quality.get("blurScore", 0) >= 120.0
        and not quality.get("isLowRes")
    )
    is_degraded = not is_crisp_digital

    attempts = []
    best_attempt = None
    best_reliability = -1.0
    best_variant_img = None
    original_ocr_text = None

    can_reuse_orient = (
        rot_deg == 0
        and max(h_in, w_in) <= 768
        and not quality.get("perspectiveCorrected")
        and abs(float(quality.get("skewAngleDeg", 0))) < 0.6
        and float(quality.get("upscaleFactor", 1.0)) <= 1.05
        and len(orient_res.get("boxes") or []) > 0
    )

    is_non_latin_script = False
    is_sharp_well_lit = (
        not quality.get("isBlurry")
        and not quality.get("isLowLight")
        and not quality.get("hasShadows")
        and quality.get("blurScore", 0) >= 120.0
    )
    for idx, v_name in enumerate(order):
        v_img = render_variant(v_name, deskewed_img, upscaled_img)
        if best_variant_img is None:
            best_variant_img = v_img
        if can_reuse_orient and v_name in ("raw_oriented", "deskewed_upscaled"):
            res = dict(orient_res)
            if page_num != 1:
                for l in res.get("lines") or []:
                    l["page"] = page_num
                for b in res.get("boxes") or []:
                    b["page"] = page_num
        else:
            res = run_rapidocr_on_image(v_img, page_num=page_num)
        res["variant"] = v_name
        rel = score_attempt_reliability(res)
        res["reliability"] = rel
        attempts.append(res)
        if original_ocr_text is None:
            original_ocr_text = res["text"]

        if rel > best_reliability:
            best_reliability = rel
            best_attempt = res
            best_variant_img = v_img

        if (
            (res.get("spuriousCount", 0) >= 2 or (res.get("spuriousCount", 0) >= 1 and len(res.get("boxes") or []) <= 5))
            and quality.get("blurScore", 0) >= 100.0
            and not quality.get("isLowLight")
            and not quality.get("hasShadows")
        ):
            is_non_latin_script = True
            break

        word_count = len(re.findall(r"[A-Za-z0-9\u0900-\u097F]{2,}", res["text"]))
        best_words_so_far = len(re.findall(r"[A-Za-z0-9\u0900-\u097F]{2,}", best_attempt["text"]))
        has_missed_ink = count_undecoded_ink_regions(v_img, res.get("boxes") or [])
        if idx == 0 and res["avgConfidence"] >= 0.90 and word_count >= 6 and not has_missed_ink:
            break
        if idx >= 1 and best_attempt["avgConfidence"] >= 0.89 and best_words_so_far >= 8 and not has_missed_ink:
            break
        if is_sharp_well_lit and idx >= 1 and has_missed_ink and best_words_so_far < 12:
            # Crisp well-lit document still leaving undecoded ink after raw + text_boosted -> hand off to Tesseract eng+hin
            is_non_latin_script = True
            break

    # If text is still sparse or ink regions remain undecoded, try text_boosted / super_resolved recovery passes
    tried_variants = {a["variant"] for a in attempts}
    if best_attempt and best_variant_img is not None and not is_non_latin_script:
        best_words = len(re.findall(r"[A-Za-z0-9\u0900-\u097F]{2,}", best_attempt["text"]))
        needs_sparse_recovery = best_words < 8 or (best_words < 12 and best_attempt["avgConfidence"] < 0.86)
        has_missed = count_undecoded_ink_regions(best_variant_img, best_attempt.get("boxes") or [])
        if needs_sparse_recovery or has_missed:
            extra_candidates = (
                ("text_boosted", "super_resolved", "adaptive_binarized")
                if needs_sparse_recovery or best_attempt["avgConfidence"] < 0.88
                else ("text_boosted",)
            )
            for extra_v in extra_candidates:
                if extra_v in tried_variants:
                    continue
                v_img = render_variant(extra_v, deskewed_img, upscaled_img)
                res = run_rapidocr_on_image(v_img, page_num=page_num)
                res["variant"] = extra_v
                rel = score_attempt_reliability(res)
                res["reliability"] = rel
                attempts.append(res)
                tried_variants.add(extra_v)
                if rel > best_reliability:
                    best_reliability = rel
                    best_attempt = res
                    best_variant_img = v_img

    # Recover missing boxes and upgrade weak detections across same-scale variants
    if best_attempt and len(attempts) > 1:
        for alt in attempts:
            if alt["variant"] != best_attempt["variant"]:
                best_attempt = merge_complementary_boxes(best_attempt, alt, page_num=page_num)
                best_attempt["reliability"] = score_attempt_reliability(best_attempt)

    # Region-level crop recovery for low-confidence text boxes and missed dark-ink text bands
    recovered_tokens_count = 0
    if best_attempt and best_variant_img is not None:
        weak_rec = 0
        ink_rec = 0
        if not is_non_latin_script:
            best_attempt, weak_rec = recover_weak_text_regions(
                best_variant_img, best_attempt, page_num=page_num
            )
            best_attempt, ink_rec = recover_undecoded_ink_regions(
                best_variant_img, best_attempt, page_num=page_num
            )
        recovered_tokens_count = weak_rec + ink_rec
        best_attempt = _apply_column_reading_order(
            best_attempt, int(best_variant_img.shape[1]), page_num=page_num
        )
        best_attempt["reliability"] = score_attempt_reliability(best_attempt)

    uncertain_tokens = [
        {"text": b["text"], "confidence": b["confidence"], "box": b["box"], "page": page_num}
        for b in (best_attempt.get("boxes") or [])
        if float(b.get("confidence", 1.0)) < 0.72
    ]

    has_undecoded = bool(is_non_latin_script or count_undecoded_ink_regions(best_variant_img, best_attempt["boxes"]))
    qr_info = inspect_qr_codes(deskewed_img)
    box_scale = (
        float(best_variant_img.shape[1]) / max(1.0, float(deskewed_img.shape[1]))
        if best_variant_img is not None
        else 1.0
    )
    tampering_info = analyze_visual_tampering(
        deskewed_img, best_attempt["boxes"], quality, lines=best_attempt["lines"], page_num=page_num, box_scale=box_scale
    )
    visual_features = extract_visual_layout_features(
        oriented_img, best_attempt["lines"], best_attempt["boxes"], qr_info
    )
    layout_info = analyze_document_layout(
        best_variant_img, best_attempt["lines"], best_attempt["boxes"], page_num=page_num
    )

    best_img_path = None
    if temp_dir and best_variant_img is not None:
        os.makedirs(temp_dir, exist_ok=True)
        best_img_path = os.path.join(temp_dir, f"prep_p{page_num}_{uuid.uuid4().hex[:8]}.png")
        cv2.imwrite(best_img_path, best_variant_img)

    applied_techniques = list(
        dict.fromkeys(
            (["orientation_correction"] if rot_deg != 0 else [])
            + (["perspective_warp"] if quality.get("perspectiveCorrected") else [])
            + (["deskew"] if abs(float(quality.get("skewAngleDeg", 0))) >= 0.6 else [])
            + (["upscale"] if float(quality.get("upscaleFactor", 1.0)) > 1.05 else [])
            + [best_attempt["variant"]]
            + (["region_crop_recovery"] if recovered_tokens_count > 0 else [])
        )
    )

    return {
        "documentDetection": doc_detection,
        "best": best_attempt,
        "originalOcrText": original_ocr_text or "",
        "recoveredTokensCount": recovered_tokens_count,
        "uncertainTokens": uncertain_tokens,
        "attempts": attempts,
        "quality": quality,
        "appliedTechniques": applied_techniques,
        "rotationDeg": rot_deg,
        "hasUndecodedRegions": has_undecoded,
        "bestImagePath": best_img_path,
        "bestImageSize": [int(best_variant_img.shape[1]), int(best_variant_img.shape[0])] if best_variant_img is not None else None,
        "orientedImageSize": [int(oriented_img.shape[1]), int(oriented_img.shape[0])],
        "visualFeatures": visual_features,
        "layout": layout_info,
        "forensics": {
            "qr": qr_info,
            "tampering": tampering_info,
        },
    }


def extract_native_pdf_page(page, page_num):
    """Extracts embedded PDF text + word bounding boxes cleanly in reading order."""
    words = page.get_text("words") or []
    clean_words = []
    for w in words:
        txt = str(w[4]).strip()
        if not txt:
            continue
        clean_words.append(
            {
                "text": txt,
                "confidence": 0.98,
                "box": [int(round(w[0])), int(round(w[1])), int(round(w[2])), int(round(w[3]))],
            }
        )

    rect = page.rect
    lines, boxes = group_boxes_to_lines(
        clean_words, page_num=page_num, min_tol=2.0, img_width=int(rect.width), enable_columns=True
    )
    full_text = "\n".join(line["text"] for line in lines)
    alpha_words = re.findall(r"[A-Za-z0-9\u0900-\u097F]{2,}", full_text)
    readable_chars = len(re.findall(r"[A-Za-z0-9\u0900-\u097F\s.,:/\-()₹$%@#&]", full_text))
    readable_ratio = readable_chars / max(1, len(full_text)) if full_text else 0.0

    has_images = len(page.get_images(full=True) or []) > 0
    is_digital = (len(alpha_words) >= 5 and readable_ratio >= 0.82) or (not has_images and len(full_text) > 0)
    return is_digital, {
        "engine": "pymupdf_native",
        "variant": "pdf_embedded_text",
        "text": full_text,
        "avgConfidence": 0.98 if (len(alpha_words) >= 5 and readable_ratio >= 0.82) else 0.35,
        "lines": lines,
        "boxes": boxes,
        "reliability": 98.0 if (len(alpha_words) >= 5 and readable_ratio >= 0.82) else 20.0,
    }


def _merge_page_layouts(page_layouts):
    if not page_layouts:
        return {}
    merged = {
        "columnCount": max(pl.get("columnCount", 1) for pl in page_layouts),
        "headings": [],
        "subheadings": [],
        "headers": [],
        "footers": [],
        "paragraphsCount": sum(pl.get("paragraphsCount", 0) for pl in page_layouts),
        "tables": [],
        "keyValuePairs": [],
        "checkboxes": [],
        "textStyle": "handwritten_suspected"
        if any(pl.get("textStyle") == "handwritten_suspected" for pl in page_layouts)
        else "printed",
    }
    for pl in page_layouts:
        merged["headings"].extend(pl.get("headings") or [])
        merged["subheadings"].extend(pl.get("subheadings") or [])
        merged["headers"].extend(pl.get("headers") or [])
        merged["footers"].extend(pl.get("footers") or [])
        merged["tables"].extend(pl.get("tables") or [])
        merged["keyValuePairs"].extend(pl.get("keyValuePairs") or [])
        merged["checkboxes"].extend(pl.get("checkboxes") or [])
    merged["headings"] = merged["headings"][:20]
    merged["subheadings"] = merged["subheadings"][:24]
    merged["tables"] = merged["tables"][:15]
    merged["keyValuePairs"] = merged["keyValuePairs"][:45]
    return merged


def run_ocr_pipeline(input_path, temp_dir=None, skip_preproc=False):
    t0 = time.perf_counter()
    ext = os.path.splitext(input_path)[1].lower()
    if ext == ".pdf":
        doc = fitz.open(input_path)
        page_count = len(doc)
        pdf_meta = doc.metadata or {}
        all_lines = []
        all_boxes = []
        page_summaries = []
        best_image_paths = []
        weighted_confs = []
        page_layouts = []
        any_undecoded = False
        qr_info = {"detected": False, "decoded": False, "format": "NONE", "parsedFields": {}}
        tampering_info = {
            "riskLevel": "low",
            "score": 96,
            "signals": [],
            "suspiciousRegions": [],
            "authenticityNote": "No visual manipulation indicators detected. Note: absence of detected tamper signals does not guarantee document authenticity.",
        }
        min_tamper_score = 100
        all_suspicious_regions = []
        all_tamper_signals = []
        first_quality = None
        first_doc_det = None
        recovered_total = 0
        uncertain_total = []
        visual_features = {}

        for idx in range(page_count):
            page_num = idx + 1
            page = doc[idx]
            is_digital, native_res = extract_native_pdf_page(page, page_num)
            if is_digital:
                all_lines.extend(native_res["lines"])
                all_boxes.extend(native_res["boxes"])
                weighted_confs.append((native_res["avgConfidence"], max(1, len(native_res["text"]))))
                rect = page.rect
                page_layouts.append(
                    analyze_document_layout(None, native_res["lines"], native_res["boxes"], page_num=page_num)
                )
                if idx == 0:
                    first_doc_det = {
                        "isReadableDocument": True,
                        "confidence": 0.99,
                        "hasDocumentBoundary": True,
                        "documentCoverage": 1.0,
                        "reason": "Digital PDF with embedded selectable text.",
                    }
                    first_quality = {
                        "width": int(rect.width),
                        "height": int(rect.height),
                        "qualityScore": 98,
                        "qualityGrade": "Excellent",
                        "qualityIssues": [],
                        "recommendedTechniques": ["pdf_native_extraction"],
                        "isBlurry": False,
                        "isLowLight": False,
                        "hasShadows": False,
                        "isLowContrast": False,
                        "isLowRes": False,
                        "isDigitalPdf": True,
                    }
                    visual_features = {
                        "width": int(rect.width),
                        "height": int(rect.height),
                        "aspectRatio": round(float(rect.width) / max(1.0, float(rect.height)), 3),
                        "isCardShaped": bool(1.30 <= (max(rect.width, rect.height) / max(1.0, min(rect.width, rect.height))) <= 1.88),
                        "isPortraitPage": bool(rect.height > rect.width * 1.12),
                        "lineCount": len(native_res["lines"]),
                        "isDigitalPdf": True,
                    }
                if temp_dir:
                    pix_prev = page.get_pixmap(dpi=160, alpha=False)
                    os.makedirs(temp_dir, exist_ok=True)
                    prev_path = os.path.join(temp_dir, f"prep_p{page_num}_{uuid.uuid4().hex[:8]}.png")
                    pix_prev.save(prev_path)
                    best_image_paths.append({"page": page_num, "path": prev_path})
                if idx == 0 and page.get_images(full=True):
                    pix_qr = page.get_pixmap(dpi=150, alpha=False)
                    arr_qr = np.frombuffer(pix_qr.samples, dtype=np.uint8).reshape(pix_qr.height, pix_qr.width, pix_qr.n)
                    qr_cand = inspect_qr_codes(cv2.cvtColor(arr_qr, cv2.COLOR_RGB2BGR))
                    if qr_cand.get("detected") or qr_cand.get("decoded"):
                        qr_info = qr_cand
                page_summaries.append(
                    {
                        "page": page_num,
                        "engine": "pymupdf_native",
                        "variant": "pdf_embedded_text",
                        "avgConfidence": native_res["avgConfidence"],
                        "attempts": 1,
                    }
                )
            else:
                pix = page.get_pixmap(dpi=190, alpha=False)
                img_arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
                bgr_img = cv2.cvtColor(img_arr, cv2.COLOR_RGB2BGR)
                page_res = process_image_array(bgr_img, page_num=page_num, temp_dir=temp_dir, skip_preproc=skip_preproc)
                best = page_res["best"]
                all_lines.extend(best["lines"])
                all_boxes.extend(best["boxes"])
                weighted_confs.append((best["avgConfidence"], max(1, len(best["text"]))))
                recovered_total += int(page_res.get("recoveredTokensCount") or 0)
                uncertain_total.extend(page_res.get("uncertainTokens") or [])
                if page_res.get("layout"):
                    page_layouts.append(page_res["layout"])
                if first_quality is None:
                    first_quality = page_res.get("quality")
                if first_doc_det is None:
                    first_doc_det = page_res.get("documentDetection")
                if page_res.get("hasUndecodedRegions"):
                    any_undecoded = True
                if page_res["bestImagePath"]:
                    best_image_paths.append({"page": page_num, "path": page_res["bestImagePath"]})
                if not visual_features and page_res.get("visualFeatures"):
                    visual_features = page_res["visualFeatures"]
                p_for = page_res.get("forensics") or {}
                if not qr_info.get("decoded") and (p_for.get("qr", {}).get("decoded") or p_for.get("qr", {}).get("detected")):
                    qr_info = p_for["qr"]
                t_page = p_for.get("tampering") or {}
                if t_page:
                    all_suspicious_regions.extend(t_page.get("suspiciousRegions") or [])
                    all_tamper_signals.extend(t_page.get("signals") or [])
                    if t_page.get("score", 100) < min_tamper_score:
                        min_tamper_score = t_page.get("score", 100)
                        tampering_info = t_page
                page_summaries.append(
                    {
                        "page": page_num,
                        "engine": best["engine"],
                        "variant": best["variant"],
                        "avgConfidence": best["avgConfidence"],
                        "attempts": len(page_res["attempts"]),
                        "quality": page_res["quality"],
                    }
                )

        if all_suspicious_regions or all_tamper_signals:
            tampering_info["signals"] = list(dict.fromkeys(all_tamper_signals))
            tampering_info["suspiciousRegions"] = all_suspicious_regions

        producer_str = f"{pdf_meta.get('creator', '')} {pdf_meta.get('producer', '')}".lower()
        if any(tok in producer_str for tok in ["photoshop", "gimp", "canva", "illustrator", "inkscape"]):
            tampering_info["signals"] = list(tampering_info.get("signals") or []) + [
                f"PDF producer metadata references graphic design editor ({pdf_meta.get('producer') or pdf_meta.get('creator')})."
            ]
            tampering_info["score"] = max(5, int(tampering_info.get("score", 96)) - 25)
            tampering_info["riskLevel"] = (
                "high" if tampering_info["score"] <= 55 else "medium" if tampering_info["score"] <= 78 else "low"
            )

        doc.close()
        total_len = sum(w for _, w in weighted_confs) or 1
        overall_conf = round(sum(c * w for c, w in weighted_confs) / total_len, 4)
        elapsed_ms = int(round((time.perf_counter() - t0) * 1000))
        return {
            "ok": True,
            "isPdf": True,
            "pageCount": page_count,
            "processingMs": elapsed_ms,
            "documentDetection": first_doc_det or {"isReadableDocument": len(all_lines) > 0, "confidence": 0.9},
            "text": "\n".join(line["text"] for line in all_lines),
            "avgConfidence": overall_conf,
            "lines": all_lines,
            "boxes": all_boxes,
            "quality": first_quality,
            "layout": _merge_page_layouts(page_layouts),
            "recoveredTokensCount": recovered_total,
            "uncertainTokens": uncertain_total[:25],
            "pages": page_summaries,
            "hasUndecodedRegions": any_undecoded,
            "bestImagePaths": best_image_paths,
            "visualFeatures": visual_features,
            "forensics": {
                "qr": qr_info,
                "tampering": tampering_info,
                "pdfMetadata": {
                    "creator": pdf_meta.get("creator") or "",
                    "producer": pdf_meta.get("producer") or "",
                },
            },
        }

    # Image file
    img = cv2.imread(input_path)
    if img is None:
        return {"ok": False, "error": "Unable to decode image file"}

    img_res = process_image_array(img, page_num=1, temp_dir=temp_dir, skip_preproc=skip_preproc)
    best = img_res["best"]
    elapsed_ms = int(round((time.perf_counter() - t0) * 1000))
    return {
        "ok": True,
        "isPdf": False,
        "pageCount": 1,
        "processingMs": elapsed_ms,
        "documentDetection": img_res.get("documentDetection"),
        "engine": best["engine"],
        "variant": best["variant"],
        "appliedTechniques": img_res.get("appliedTechniques") or [],
        "originalOcrText": img_res.get("originalOcrText") or best["text"],
        "recoveredTokensCount": img_res.get("recoveredTokensCount", 0),
        "uncertainTokens": (img_res.get("uncertainTokens") or [])[:25],
        "text": best["text"],
        "avgConfidence": best["avgConfidence"],
        "lines": best["lines"],
        "boxes": best["boxes"],
        "quality": img_res["quality"],
        "layout": img_res.get("layout") or {},
        "hasUndecodedRegions": img_res.get("hasUndecodedRegions", False),
        "visualFeatures": img_res.get("visualFeatures") or {},
        "forensics": img_res.get("forensics") or {},
        "attempts": [
            {
                "engine": a["engine"],
                "variant": a["variant"],
                "avgConfidence": a["avgConfidence"],
                "reliability": a["reliability"],
                "chars": len(a["text"]),
            }
            for a in img_res["attempts"]
        ],
        "bestImagePaths": [{"page": 1, "path": img_res["bestImagePath"]}] if img_res["bestImagePath"] else [],
    }


def render_pdf_page(pdf_path, page_num, output_path):
    doc = fitz.open(pdf_path)
    page_count = len(doc)
    safe_page = max(1, min(page_count, int(page_num)))
    page = doc[safe_page - 1]
    pix = page.get_pixmap(dpi=190, alpha=False)
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    pix.save(output_path)
    doc.close()
    return {
        "ok": True,
        "page": safe_page,
        "pageCount": page_count,
        "width": pix.width,
        "height": pix.height,
    }


def merge_files_to_pdf(input_paths, output_path):
    """Combines multiple uploaded images/PDFs (e.g. Front + Back photos) into a single multi-page PDF."""
    if not input_paths:
        raise ValueError("At least one input file is required for merge_pdf mode")
    out_doc = fitz.open()
    try:
        for p in input_paths:
            ext = os.path.splitext(p)[1].lower()
            if ext == ".pdf":
                src = fitz.open(p)
                try:
                    out_doc.insert_pdf(src)
                finally:
                    src.close()
            else:
                img = cv2.imread(p)
                if img is None:
                    raise ValueError(f"Unable to decode image file: {p}")
                h, w = img.shape[:2]
                scale = min(1.0, 792.0 / max(1, max(w, h)))
                pw = max(100.0, float(w) * scale)
                ph = max(100.0, float(h) * scale)
                page = out_doc.new_page(width=pw, height=ph)
                page.insert_image(page.rect, filename=p)
        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        out_doc.save(output_path, deflate=True)
        page_count = len(out_doc)
    finally:
        out_doc.close()

    return {
        "ok": True,
        "pageCount": page_count,
        "outputPath": output_path,
    }


def run_server_loop():
    """
    Persistent JSON-lines worker mode: keeps RapidOCR, OpenCV, and PyMuPDF warm in memory
    for sub-second processing across batches.
    """
    # Pre-warm RapidOCR engine once on startup
    get_rapidocr()
    sys.stdout.write(json.dumps({"ready": True}) + "\n")
    sys.stdout.flush()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            mode = req.get("mode", "ocr")
            if mode == "ping":
                res = {"ok": True, "pong": True}
            elif mode == "merge_pdf":
                res = merge_files_to_pdf(req.get("inputs"), req.get("output"))
            elif mode == "pdf_page":
                res = render_pdf_page(req.get("input"), req.get("page", 1), req.get("output"))
            else:
                res = run_ocr_pipeline(
                    req.get("input"),
                    temp_dir=req.get("tempDir"),
                    skip_preproc=bool(req.get("skipPreproc", False)),
                )
            sys.stdout.write(json.dumps({"id": req_id, "ok": True, "result": res}, ensure_ascii=False) + "\n")
        except Exception as exc:
            sys.stdout.write(json.dumps({"id": req_id, "ok": False, "error": str(exc)}, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def main():
    parser = argparse.ArgumentParser(description="PRAMAAN OCR Pipeline")
    parser.add_argument("--mode", choices=["ocr", "pdf_page", "merge_pdf", "server"], default="ocr")
    parser.add_argument("--input", default=None)
    parser.add_argument("--inputs", nargs="+", default=None)
    parser.add_argument("--temp-dir", default=None)
    parser.add_argument("--skip-preproc", action="store_true")
    parser.add_argument("--page", type=int, default=1)
    parser.add_argument("--output", default=None)
    args = parser.parse_args()

    if args.mode == "server":
        run_server_loop()
        return

    if args.mode == "merge_pdf":
        if not args.output or not args.inputs:
            raise ValueError("--output and --inputs required in merge_pdf mode")
        result = merge_files_to_pdf(args.inputs, args.output)
    elif args.mode == "pdf_page":
        if not args.input or not args.output:
            raise ValueError("--input and --output required in pdf_page mode")
        result = render_pdf_page(args.input, args.page, args.output)
    else:
        if not args.input:
            raise ValueError("--input required in ocr mode")
        result = run_ocr_pipeline(args.input, temp_dir=args.temp_dir, skip_preproc=args.skip_preproc)

    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
