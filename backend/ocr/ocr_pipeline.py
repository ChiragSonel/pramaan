import argparse
import json
import os
import re
import sys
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
    prepare_document_geometry,
    render_variant,
    assess_image_quality,
    enhance_dull_and_low_quality,
)

_ENGINE = None


def get_rapidocr():
    global _ENGINE
    if _ENGINE is None:
        _ENGINE = RapidOCR(
            params={
                "EngineConfig.onnxruntime.intra_op_num_threads": 2,
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
                "Global.max_side_len": 1600,
            }
        )
    return _ENGINE


def poly_to_bbox(poly):
    xs = [float(pt[0]) for pt in poly]
    ys = [float(pt[1]) for pt in poly]
    return [int(round(min(xs))), int(round(min(ys))), int(round(max(xs))), int(round(max(ys)))]


def group_boxes_to_lines(raw_items, page_num=1, min_tol=5.0):
    """
    Sorts OCR boxes in top-to-bottom, left-to-right reading order and clusters
    same-row detections into structured line + cell objects.
    """
    if not raw_items:
        return [], []

    normalized = []
    for item in raw_items:
        text = str(item.get("text", "")).strip()
        if not text:
            continue
        x1, y1, x2, y2 = item["box"]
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
            }
        )

    if not normalized:
        return [], []

    normalized.sort(key=lambda b: (b["cy"], b["box"][0]))

    rows = []
    for box in normalized:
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
                "cells": row_cells,
            }
        )

    return lines_out, boxes_out


_SPURIOUS_SCRIPT_RE = re.compile(r"[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u3000-\u303F\u0370-\u03FF]+")


def _clean_rapidocr_token(txt, score):
    cleaned = _SPURIOUS_SCRIPT_RE.sub("", str(txt or "")).strip()
    if not cleaned:
        return ""
    # Preserve both Latin/digits and Devanagari (Hindi) tokens; drop stray symbol-only logo fragments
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
    if res and res.txts and res.boxes is not None and res.scores is not None:
        for poly, txt, score in zip(res.boxes, res.txts, res.scores):
            cleaned_txt = _clean_rapidocr_token(txt, score)
            if not cleaned_txt:
                continue
            raw_items.append(
                {
                    "text": cleaned_txt,
                    "confidence": float(score),
                    "box": poly_to_bbox(poly),
                }
            )
    lines, boxes = group_boxes_to_lines(raw_items, page_num=page_num)
    text = "\n".join(line["text"] for line in lines)
    avg_conf = compute_length_weighted_conf(lines)
    return {
        "engine": "paddleocr_rapidocr",
        "text": text,
        "avgConfidence": avg_conf,
        "lines": lines,
        "boxes": boxes,
        "shape": [int(img.shape[0]), int(img.shape[1])],
    }


def compute_length_weighted_conf(lines):
    if not lines:
        return 0.0
    total_chars = sum(max(1, len(line["text"])) for line in lines)
    weighted = sum(line["confidence"] * max(1, len(line["text"])) for line in lines)
    return round(weighted / max(1, total_chars), 4)


def score_attempt_reliability(attempt):
    """
    Scores OCR attempt reliability using word density, readable ratio,
    length-weighted confidence, and structured field cues (never blindly max confidence).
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
    # Pick widest horizontal boxes for strongest upright signal
    sorted_boxes = sorted(
        boxes,
        key=lambda b: (b["box"][2] - b["box"][0]) * max(1, b["box"][3] - b["box"][1]),
        reverse=True,
    )
    for b in sorted_boxes[:8]:
        x1, y1, x2, y2 = b["box"]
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

    # Mask 12-digit UID numbers before returning any preview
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
    candidates = [img]
    h, w = img.shape[:2]
    if max(h, w) < 1200:
        scale = 2.0
        candidates.append(cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC))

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


def analyze_visual_tampering(img, boxes, quality):
    """
    Conservative image forensics evaluating noise discontinuity, text-box sharpness outliers,
    and digital whiteout patches without producing false positives on compressed camera images.
    """
    if img is None or img.size == 0:
        return {"riskLevel": "high", "score": 0, "signals": []}

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    h, w = gray.shape
    signals = []
    # Integrity score (0-100): high score = low risk, low score = high risk
    integrity_score = 95

    # 1. Text-box Laplacian variance outlier check (copy-pasted sharp text over blurry scan)
    # Exclude very top/bottom UI strip edges (e.g. phone status bar on DigiLocker screenshots) & tiny glyphs
    if boxes and len(boxes) >= 6:
        laps = []
        for b in boxes:
            x1, y1, x2, y2 = b.get("box", [0, 0, 0, 0])
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(w, x2), min(h, y2)
            if y1 < int(h * 0.06) or y2 > int(h * 0.96):
                continue
            if x2 - x1 < 40 or y2 - y1 < 12:
                continue
            crop = gray[y1:y2, x1:x2]
            if crop.size > 0:
                laps.append(float(cv2.Laplacian(crop, cv2.CV_64F).var()))
        if len(laps) >= 6:
            med_lap = float(np.median(laps))
            max_lap = float(np.max(laps))
            if med_lap > 20.0 and (max_lap / med_lap) > 12.0:
                signals.append("Detected isolated text region with abnormally high edge sharpness relative to document body.")
                integrity_score -= 22

    # 2. High-pass local noise consistency across 4x4 tiles
    if not (quality or {}).get("hasShadows") and min(h, w) >= 240:
        med_blur = cv2.medianBlur(gray, 3)
        noise_map = cv2.absdiff(gray, med_blur).astype(np.float32)
        mads = []
        ch, cw = max(1, h // 4), max(1, w // 4)
        for r in range(4):
            for c in range(4):
                patch = noise_map[r * ch : min(h, (r + 1) * ch), c * cw : min(w, (c + 1) * cw)]
                if patch.size > 0:
                    mads.append(float(np.mean(patch)))
        if len(mads) >= 8:
            med_noise = float(np.median(mads))
            max_noise = float(np.max(mads))
            if med_noise >= 1.5 and (max_noise / med_noise) > 6.5:
                signals.append("Localized pixel noise discontinuity across document regions may indicate localized editing.")
                integrity_score -= 20

    # 3. Synthetic uniform flat patches inside noisy scanned documents (digital overpaint/masking)
    overall_std = float(np.std(gray))
    if overall_std > 28.0 and len(boxes or []) >= 3:
        bh, bw = max(24, h // 8), max(40, w // 6)
        flat_patches = 0
        for r in range(0, h - bh, max(12, bh // 2)):
            for c in range(0, w - bw, max(20, bw // 2)):
                patch = gray[r : r + bh, c : c + bw]
                p_std = float(np.std(patch))
                p_mean = float(np.mean(patch))
                if p_std < 0.35 and 30.0 < p_mean < 248.0:
                    flat_patches += 1
        if flat_patches >= 2 and flat_patches <= 12:
            signals.append("Uniform flat pixel blocks detected within textured background area.")
            integrity_score -= 18

    integrity_score = max(5, min(100, integrity_score))
    risk_level = "high" if integrity_score <= 55 else "medium" if integrity_score <= 78 else "low"
    return {"riskLevel": risk_level, "score": int(integrity_score), "signals": signals}


def count_undecoded_ink_regions(img, boxes):
    """Detects dark foreground text strokes outside high-confidence decoded boxes (e.g. Hindi lines)."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    h, w = gray.shape
    blur = cv2.GaussianBlur(gray, (3, 3), 0)
    _, thresh = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

    # Ignore desk margins or border lines by counting connected ink inside text-like scale
    total_ink = int(cv2.countNonZero(thresh))
    if total_ink < 150:
        return False

    covered_mask = np.zeros((h, w), dtype=np.uint8)
    for b in boxes:
        if float(b.get("confidence", 0.0)) < 0.72:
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
    # Dilate slightly horizontally to isolate real missed words vs tiny dust pixels
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (9, 3))
    blobs = cv2.morphologyEx(uncovered, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (2, 2)))
    grouped = cv2.dilate(blobs, kernel, iterations=1)
    contours, _ = cv2.findContours(grouped, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    missed_text_blobs = 0
    for cnt in contours:
        x, y, cw, ch = cv2.boundingRect(cnt)
        if 18 <= cw <= w * 0.85 and 8 <= ch <= h * 0.25:
            missed_text_blobs += 1

    return missed_text_blobs >= 2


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

    # Detect tabular grid lines (marksheets, bank statements, salary slips, invoices, Vehicle RC)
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

    # Detect circular/colored stamp or emblem hints and color bands
    has_colored_header = False
    has_photo_region = False
    if img.ndim == 3:
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        top_band = hsv[: max(1, int(h * 0.25)), :, :]
        sat_mask = (top_band[:, :, 1] > 70) & (top_band[:, :, 2] > 50)
        has_colored_header = bool(float(np.mean(sat_mask)) > 0.03)

        # Look for portrait-like non-text textured region (ID card photo / passport photo)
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
    probe_src = _downscale_for_probe(img, 1200)
    base_res = run_rapidocr_on_image(probe_src, page_num=1)
    probe_img = probe_src
    if len(base_res["boxes"]) < 4:
        # On dark/low-contrast photos, boost visibility before checking orientation
        boosted = enhance_dull_and_low_quality(probe_src)
        boosted_res = run_rapidocr_on_image(boosted, page_num=1)
        if len(boosted_res["boxes"]) > len(base_res["boxes"]):
            base_res = boosted_res
            probe_img = boosted

    boxes = base_res["boxes"]

    vertical_count = 0
    multi_char_boxes = 0
    for b in boxes:
        x1, y1, x2, y2 = b["box"]
        bw, bh = x2 - x1, y2 - y1
        if len(b["text"].strip()) >= 2:
            multi_char_boxes += 1
            if bh > bw * 1.25:
                vertical_count += 1

    is_vertical = multi_char_boxes >= 2 and (vertical_count / max(1, multi_char_boxes)) >= 0.45
    upright_0 = check_upright_score(probe_img, boxes) if not is_vertical else -1.0

    # Fast exit only when text is clearly horizontal, upright, and dense enough
    if not is_vertical and len(boxes) >= 5 and upright_0 >= 0.35 and base_res["avgConfidence"] >= 0.84:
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
        cand_total = (
            score_attempt_reliability(cand_res)
            + cand_upright * 25.0
            + min(10.0, horiz * 0.8)
        )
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
    """Prevents complementary box merging from duplicating text already present on the same row."""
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
            # Upgrade weak/garbled detection when alternate variant is clearly stronger on exact box
            if c_conf >= p_conf + 0.07 and len(c_txt) >= max(3, int(len(p_txt) * 0.75)):
                merged_boxes[overlap_idx] = dict(cb)
                changed = True

    if not changed:
        return primary_res

    lines, boxes = group_boxes_to_lines(merged_boxes, page_num=page_num)
    return {
        **primary_res,
        "lines": lines,
        "boxes": boxes,
        "text": "\n".join(l["text"] for l in lines),
        "avgConfidence": compute_length_weighted_conf(lines),
    }


def process_image_array(img, page_num=1, temp_dir=None, skip_preproc=False):
    if skip_preproc:
        attempt = run_rapidocr_on_image(img, page_num=page_num)
        attempt["variant"] = "raw_no_preprocess"
        attempt["reliability"] = score_attempt_reliability(attempt)
        return {
            "best": attempt,
            "attempts": [attempt],
            "quality": assess_image_quality(img),
            "rotationDeg": 0,
            "bestImagePath": None,
        }

    oriented_img, rot_deg, _ = detect_best_orientation(img)
    geom = prepare_document_geometry(oriented_img)
    quality = {**geom["quality"], "orientationRotationDeg": rot_deg}
    deskewed_img = geom["deskewed"]
    upscaled_img = geom["upscaled"]

    is_dull = bool(quality.get("isDull"))
    is_degraded = (
        quality["isBlurry"]
        or quality["isLowLight"]
        or quality["hasShadows"]
        or quality["isLowContrast"]
        or is_dull
    )
    is_crisp_digital = (
        not is_degraded
        and quality.get("blurScore", 0) >= 350.0
        and min(quality.get("width", 0), quality.get("height", 0)) >= 950
    )

    if is_degraded:
        if quality.get("isBlurry"):
            if quality.get("isOverexposed"):
                order = ["deblurred", "glare_corrected", "dull_enhanced", "shadow_contrast", "deskewed_upscaled", "adaptive_binarized"]
            else:
                order = ["deblurred", "dull_enhanced", "shadow_contrast", "glare_corrected", "deskewed_upscaled", "adaptive_binarized"]
        elif quality.get("isOverexposed"):
            order = ["glare_corrected", "dull_enhanced", "shadow_contrast", "deskewed_upscaled", "adaptive_binarized"]
        else:
            order = ["dull_enhanced", "shadow_contrast", "deskewed_upscaled", "glare_corrected", "adaptive_binarized"]
    elif is_crisp_digital:
        order = ["raw_oriented", "deskewed_upscaled", "dull_enhanced"]
    else:
        order = ["deskewed_upscaled", "deblurred", "dull_enhanced", "shadow_contrast", "glare_corrected", "raw_oriented", "adaptive_binarized"]

    attempts = []
    best_attempt = None
    best_reliability = -1.0
    best_variant_img = None

    for idx, v_name in enumerate(order):
        v_img = render_variant(v_name, deskewed_img, upscaled_img)
        if best_variant_img is None:
            best_variant_img = v_img
        res = run_rapidocr_on_image(v_img, page_num=page_num)
        res["variant"] = v_name
        rel = score_attempt_reliability(res)
        res["reliability"] = rel
        attempts.append(res)

        if rel > best_reliability:
            best_reliability = rel
            best_attempt = res
            best_variant_img = v_img

        word_count = len(re.findall(r"[A-Za-z0-9\u0900-\u097F]{2,}", res["text"]))
        if idx == 0 and is_crisp_digital and res["avgConfidence"] >= 0.94 and word_count >= 12:
            break
        # On degraded photos, test top 3 targeted filters, then exit early if confidence is already high
        if is_degraded and idx < 2:
            continue
        if is_degraded and idx >= 2 and best_attempt["avgConfidence"] >= 0.955 and word_count >= 14:
            break
        if idx >= 1 and best_attempt["avgConfidence"] >= 0.95 and word_count >= 16 and not is_degraded:
            break

    # Recover missing boxes and upgrade weak detections across same-scale enhancement variants
    if best_attempt and len(attempts) > 1:
        for alt in attempts:
            if alt["variant"] != best_attempt["variant"]:
                best_attempt = merge_complementary_boxes(best_attempt, alt, page_num=page_num)
                best_attempt["reliability"] = score_attempt_reliability(best_attempt)

    has_undecoded = count_undecoded_ink_regions(best_variant_img, best_attempt["boxes"])
    qr_info = inspect_qr_codes(oriented_img)
    tampering_info = analyze_visual_tampering(oriented_img, best_attempt["boxes"], quality)
    visual_features = extract_visual_layout_features(
        oriented_img, best_attempt["lines"], best_attempt["boxes"], qr_info
    )
    best_img_path = None
    if temp_dir:
        os.makedirs(temp_dir, exist_ok=True)
        best_img_path = os.path.join(temp_dir, f"prep_p{page_num}_{uuid.uuid4().hex[:8]}.png")
        cv2.imwrite(best_img_path, best_variant_img)

    return {
        "best": best_attempt,
        "attempts": attempts,
        "quality": quality,
        "rotationDeg": rot_deg,
        "hasUndecodedRegions": has_undecoded,
        "bestImagePath": best_img_path,
        "visualFeatures": visual_features,
        "forensics": {
            "qr": qr_info,
            "tampering": tampering_info,
        },
    }


def extract_native_pdf_page(page, page_num):
    """Extracts embedded PDF text + word bounding boxes cleanly in reading order."""
    words = page.get_text("words") or []
    # words entries: (x0, y0, x1, y1, word, block_no, line_no, word_no)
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

    lines, boxes = group_boxes_to_lines(clean_words, page_num=page_num, min_tol=2.0)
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


def run_ocr_pipeline(input_path, temp_dir=None, skip_preproc=False):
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
        any_undecoded = False
        qr_info = {"detected": False, "decoded": False, "format": "NONE", "parsedFields": {}}
        tampering_info = {"riskLevel": "low", "score": 96, "signals": []}
        min_tamper_score = 100

        visual_features = {}
        for idx in range(page_count):
            page_num = idx + 1
            page = doc[idx]
            is_digital, native_res = extract_native_pdf_page(page, page_num)
            if is_digital:
                all_lines.extend(native_res["lines"])
                all_boxes.extend(native_res["boxes"])
                weighted_confs.append((native_res["avgConfidence"], max(1, len(native_res["text"]))))
                if idx == 0:
                    rect = page.rect
                    visual_features = {
                        "width": int(rect.width),
                        "height": int(rect.height),
                        "aspectRatio": round(float(rect.width) / max(1.0, float(rect.height)), 3),
                        "isCardShaped": bool(1.30 <= (max(rect.width, rect.height) / max(1.0, min(rect.width, rect.height))) <= 1.88),
                        "isPortraitPage": bool(rect.height > rect.width * 1.12),
                        "lineCount": len(native_res["lines"]),
                        "isDigitalPdf": True,
                    }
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
                pix = page.get_pixmap(dpi=250, alpha=False)
                img_arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
                bgr_img = cv2.cvtColor(img_arr, cv2.COLOR_RGB2BGR)
                page_res = process_image_array(bgr_img, page_num=page_num, temp_dir=temp_dir, skip_preproc=skip_preproc)
                best = page_res["best"]
                all_lines.extend(best["lines"])
                all_boxes.extend(best["boxes"])
                weighted_confs.append((best["avgConfidence"], max(1, len(best["text"]))))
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
                if t_page and t_page.get("score", 100) < min_tamper_score:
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

        # Check PDF metadata for known manual editing software hints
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
        return {
            "ok": True,
            "isPdf": True,
            "pageCount": page_count,
            "text": "\n".join(line["text"] for line in all_lines),
            "avgConfidence": overall_conf,
            "lines": all_lines,
            "boxes": all_boxes,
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
    return {
        "ok": True,
        "isPdf": False,
        "pageCount": 1,
        "engine": best["engine"],
        "variant": best["variant"],
        "text": best["text"],
        "avgConfidence": best["avgConfidence"],
        "lines": best["lines"],
        "boxes": best["boxes"],
        "quality": img_res["quality"],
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


def main():
    parser = argparse.ArgumentParser(description="PRAMAAN OCR Pipeline")
    parser.add_argument("--mode", choices=["ocr", "pdf_page", "merge_pdf"], default="ocr")
    parser.add_argument("--input", default=None)
    parser.add_argument("--inputs", nargs="+", default=None)
    parser.add_argument("--temp-dir", default=None)
    parser.add_argument("--skip-preproc", action="store_true")
    parser.add_argument("--page", type=int, default=1)
    parser.add_argument("--output", default=None)
    args = parser.parse_args()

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
