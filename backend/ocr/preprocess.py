import cv2
import numpy as np


def _estimate_noise_and_blockiness(gray):
    """Estimates high-frequency sensor noise (MAD residual) and 8x8 JPEG blockiness."""
    h, w = gray.shape[:2]
    if h < 32 or w < 32:
        return 0.0, 0.0

    # Sample center crop at native pixel resolution (no INTER_AREA smoothing) so real sensor noise isn't averaged out
    if h > 900 or w > 900:
        cy, cx = h // 2, w // 2
        half = 450
        g = gray[max(0, cy - half) : min(h, cy + half), max(0, cx - half) : min(w, cx + half)]
    else:
        g = gray
    med = cv2.medianBlur(g, 3)
    residual = np.abs(g.astype(np.float32) - med.astype(np.float32))
    noise_mad = float(np.percentile(residual, 65))

    # 8x8 boundary discontinuity vs interior step difference (JPEG blockiness indicator)
    gf = g.astype(np.float32)
    gh, gw = gf.shape
    blockiness = 0.0
    if gh >= 32 and gw >= 32:
        h_diffs = np.abs(np.diff(gf, axis=1))
        boundary_cols = np.arange(7, gw - 1, 8)
        if boundary_cols.size >= 3:
            b_mean = float(np.mean(h_diffs[:, boundary_cols]))
            inner_mean = float(np.mean(h_diffs)) + 1e-4
            blockiness = max(0.0, (b_mean / inner_mean) - 1.0)

    return round(noise_mad, 2), round(blockiness, 3)


def _detect_cropped_edges(gray):
    """Detects whether document text/ink touches multiple outer borders (likely cropped)."""
    h, w = gray.shape[:2]
    if h < 80 or w < 80:
        return False

    blur = cv2.GaussianBlur(gray, (3, 3), 0)
    _, inv_bin = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    mh = max(3, int(h * 0.012))
    mw = max(3, int(w * 0.012))

    # Ignore dark desk margins by checking that overall image isn't mostly dark border
    border_strips = [
        inv_bin[:mh, :],
        inv_bin[h - mh :, :],
        inv_bin[:, :mw],
        inv_bin[:, w - mw :],
    ]
    edge_hits = 0
    for strip in border_strips:
        ink_frac = float(np.mean(strip > 0))
        # Moderate ink fraction (between 4% and 55%) suggests clipped text/lines rather than solid dark desk
        if 0.04 <= ink_frac <= 0.55:
            edge_hits += 1
    return edge_hits >= 2


def detect_document_presence(img):
    """
    LEVEL 1: Document Detection.
    Determines whether the uploaded image contains a readable document, estimates document bounds,
    and flags blank, uniform, or non-document uploads.
    """
    if img is None or img.size == 0:
        return {
            "isReadableDocument": False,
            "confidence": 0.0,
            "hasDocumentBoundary": False,
            "documentCoverage": 0.0,
            "reason": "Empty or undecodable image buffer.",
        }

    h, w = img.shape[:2]
    if h < 40 or w < 40:
        return {
            "isReadableDocument": False,
            "confidence": 0.05,
            "hasDocumentBoundary": False,
            "documentCoverage": 0.0,
            "reason": f"Image dimensions ({w}x{h}) are too small to contain readable document text.",
        }

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    std_val = float(np.std(gray))
    if std_val < 5.0:
        return {
            "isReadableDocument": False,
            "confidence": 0.08,
            "hasDocumentBoundary": False,
            "documentCoverage": 0.0,
            "reason": "Image appears blank or completely uniform with no readable strokes.",
        }

    # Estimate edge/text-stroke structure on downscaled image
    det_scale = min(1.0, 720.0 / max(h, w))
    small = (
        cv2.resize(gray, (max(1, int(w * det_scale)), max(1, int(h * det_scale))), interpolation=cv2.INTER_AREA)
        if det_scale < 0.99
        else gray
    )
    edges = cv2.Canny(cv2.GaussianBlur(small, (3, 3), 0), 40, 130)
    edge_density = float(np.mean(edges > 0))

    # Adaptive foreground ink ratio
    thr = cv2.adaptiveThreshold(small, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 11)
    ink_density = float(np.mean(thr > 0))

    has_boundary = False
    coverage = 1.0
    try:
        sh, sw = small.shape[:2]
        dil = cv2.dilate(edges, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)), iterations=1)
        cnts, _ = cv2.findContours(dil, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if cnts:
            max_area = max(cv2.contourArea(c) for c in cnts)
            ratio = float(max_area) / max(1.0, float(sh * sw))
            if 0.20 <= ratio <= 0.96:
                has_boundary = True
                coverage = round(ratio, 3)
    except Exception:
        pass

    is_readable = bool(edge_density >= 0.004 and ink_density >= 0.008 and std_val >= 8.0)
    conf = min(
        0.99,
        max(
            0.1,
            0.35 + min(0.30, edge_density * 6.0) + min(0.25, std_val / 80.0) + (0.09 if has_boundary else 0.04),
        ),
    )
    reason = (
        "Readable document structure detected."
        if is_readable
        else "Insufficient text-stroke density or edge structure for a readable document."
    )
    return {
        "isReadableDocument": is_readable,
        "confidence": round(conf, 3),
        "hasDocumentBoundary": has_boundary,
        "documentCoverage": coverage,
        "edgeDensity": round(edge_density, 4),
        "inkDensity": round(ink_density, 4),
        "reason": reason,
    }


def assess_image_quality(img):
    """
    LEVEL 2: Comprehensive Image Quality Analysis.
    Detects blur, low resolution, tilt/skew, uneven lighting/shadows, low contrast,
    noise/compression artifacts, faded text, cropped edges, and complex backgrounds,
    and computes an objective 0-100 qualityScore + recommended preprocessing techniques.
    """
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    mean_brightness = float(np.mean(gray))
    contrast_std = float(np.std(gray))
    p5, p10, p80, p95 = [float(v) for v in np.percentile(gray, (5, 10, 80, 95))]
    dynamic_range = p95 - p5
    fg_bg_sep = p80 - p10

    laplacian_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    tenengrad = float(np.mean(gx * gx + gy * gy))

    # Estimate paper background illumination via 92nd percentile per 4x4 tile
    # (using 92nd percentile and discarding the single darkest header/photo tile prevents
    # dark colored header banners or ID photos from mimicking uneven lighting shadows).
    cells = []
    bg_stds = []
    ch, cw = max(1, h // 4), max(1, w // 4)
    for r in range(4):
        for c in range(4):
            patch = gray[r * ch : min(h, (r + 1) * ch), c * cw : min(w, (c + 1) * cw)]
            if patch.size > 0:
                cells.append(float(np.percentile(patch, 92)))
                hi = patch[patch >= np.percentile(patch, 50)]
                if hi.size > 16:
                    bg_stds.append(float(np.std(hi)))
    if len(cells) >= 6:
        sorted_cells = sorted(cells)
        # Drop single lowest outlier tile (e.g. photo box or narrow dark header strip)
        trimmed_cells = sorted_cells[2:] if len(sorted_cells) >= 8 else sorted_cells[1:]
        illumination_spread = max(trimmed_cells) - min(trimmed_cells)
    else:
        illumination_spread = (max(cells) - min(cells)) if cells else 0.0
    bg_complexity = float(np.median(bg_stds)) if bg_stds else 0.0

    sat_complexity = 0.0
    if img.ndim == 3:
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        sat_complexity = float(np.percentile(hsv[:, :, 1], 75))

    noise_mad, blockiness = _estimate_noise_and_blockiness(gray)
    is_cropped = _detect_cropped_edges(gray)

    is_blurry = laplacian_var < 95.0 or (laplacian_var < 140.0 and tenengrad < 650.0)
    is_low_light = mean_brightness < 95.0
    is_overexposed = mean_brightness > 210.0 and contrast_std < 38.0
    has_shadows = illumination_spread > 40.0 and mean_brightness < 230.0
    is_low_contrast = contrast_std < 28.0 or dynamic_range < 85.0
    is_low_res = min(w, h) < 1080
    has_noise = noise_mad > 6.5 or blockiness > 0.35
    has_faded_text = (fg_bg_sep < 52.0 and not is_overexposed) or (contrast_std < 32.0 and laplacian_var < 120.0)
    has_complex_bg = bg_complexity > 22.0 or (sat_complexity > 75.0 and bg_complexity > 14.0)
    is_dull = mean_brightness < 185.0 or contrast_std < 28.0 or laplacian_var < 95.0

    # Compute calibrated 0-100 quality score
    q_score = 96.0
    issues = []
    recommended = []

    if is_blurry:
        sev = "high" if laplacian_var < 50.0 else "medium"
        q_score -= 22.0 if sev == "high" else 13.0
        issues.append({"code": "blur", "label": "Blurred / Out-of-Focus Text", "severity": sev})
        recommended.append("deblur_sharpen")
    if is_low_res:
        sev = "high" if min(w, h) < 600 else "medium"
        q_score -= 16.0 if sev == "high" else 9.0
        issues.append({"code": "low_resolution", "label": f"Low Resolution ({w}x{h})", "severity": sev})
        recommended.append("super_resolution")
    if is_low_light:
        q_score -= 14.0
        issues.append({"code": "low_light", "label": "Low Light / Underexposed", "severity": "medium"})
        recommended.append("gamma_clahe")
    if is_overexposed:
        q_score -= 14.0
        issues.append({"code": "overexposed", "label": "Glare / Overexposed Highlights", "severity": "medium"})
        recommended.append("glare_correction")
    if has_shadows:
        q_score -= 12.0
        issues.append({"code": "shadows", "label": "Shadows / Uneven Illumination", "severity": "medium"})
        recommended.append("shadow_normalization")
    if is_low_contrast:
        q_score -= 11.0
        issues.append({"code": "low_contrast", "label": "Low Contrast", "severity": "medium"})
        recommended.append("clahe_contrast")
    if has_noise:
        q_score -= 10.0
        issues.append({"code": "noise_artifacts", "label": "Sensor Noise / Compression Artifacts", "severity": "low"})
        recommended.append("denoising")
    if has_faded_text:
        q_score -= 10.0
        issues.append({"code": "faded_text", "label": "Faded / Faint Text Strokes", "severity": "medium"})
        recommended.append("faded_grayscale_boost")
    if is_cropped:
        q_score -= 8.0
        issues.append({"code": "cropped_edges", "label": "Document Edges Potentially Cropped", "severity": "medium"})
    if has_complex_bg:
        q_score -= 8.0
        issues.append({"code": "complex_background", "label": "Textured / Complex Background", "severity": "low"})
        recommended.append("adaptive_thresholding")

    quality_score = int(max(5, min(99, round(q_score))))
    quality_grade = (
        "Excellent" if quality_score >= 88 else "Good" if quality_score >= 74 else "Fair" if quality_score >= 55 else "Poor"
    )
    if not recommended:
        recommended = ["geometric_normalization"]

    return {
        "width": int(w),
        "height": int(h),
        "brightness": round(mean_brightness, 1),
        "contrast": round(contrast_std, 1),
        "dynamicRange": round(dynamic_range, 1),
        "blurScore": round(laplacian_var, 1),
        "tenengradScore": round(tenengrad, 1),
        "illuminationSpread": round(illumination_spread, 1),
        "noiseScore": noise_mad,
        "jpegBlockiness": blockiness,
        "fadedTextScore": round(fg_bg_sep, 1),
        "backgroundComplexity": round(bg_complexity, 1),
        "isBlurry": bool(is_blurry),
        "isLowLight": bool(is_low_light),
        "isOverexposed": bool(is_overexposed),
        "hasShadows": bool(has_shadows),
        "isLowContrast": bool(is_low_contrast),
        "isDull": bool(is_dull),
        "isLowRes": bool(is_low_res),
        "hasNoiseOrArtifacts": bool(has_noise),
        "hasFadedText": bool(has_faded_text),
        "isCropped": bool(is_cropped),
        "hasComplexBackground": bool(has_complex_bg),
        "qualityScore": quality_score,
        "qualityGrade": quality_grade,
        "qualityIssues": issues,
        "recommendedTechniques": list(dict.fromkeys(recommended)),
        "aspectRatio": round(float(w) / max(1.0, float(h)), 3),
    }


def _order_quad_points(pts):
    rect = np.zeros((4, 2), dtype="float32")
    s = pts.sum(axis=1)
    rect[0] = pts[np.argmin(s)]  # top-left
    rect[2] = pts[np.argmax(s)]  # bottom-right
    diff = np.diff(pts, axis=1)
    rect[1] = pts[np.argmin(diff)]  # top-right
    rect[3] = pts[np.argmax(diff)]  # bottom-left
    return rect


def detect_and_warp_document(img):
    """Detects outer document contour in camera photos and applies perspective correction."""
    h, w = img.shape[:2]
    img_area = float(h * w)
    if img_area <= 0:
        return img, False

    # Downscale for stable edge/contour extraction while warping full-resolution source
    det_scale = min(1.0, 900.0 / max(1, max(h, w)))
    small = (
        cv2.resize(img, (max(1, int(w * det_scale)), max(1, int(h * det_scale))), interpolation=cv2.INTER_AREA)
        if det_scale < 0.99
        else img
    )
    sh, sw = small.shape[:2]
    small_area = float(sh * sw)

    gray_s = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY) if small.ndim == 3 else small
    if small.ndim == 3:
        hsv_s = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
        sat_s = hsv_s[:, :, 1]
    else:
        sat_s = gray_s

    blurred = cv2.GaussianBlur(gray_s, (5, 5), 0)
    edges_gray = cv2.Canny(blurred, 35, 125)
    edges_sat = cv2.Canny(cv2.GaussianBlur(sat_s, (5, 5), 0), 30, 110)
    edges = cv2.bitwise_or(edges_gray, edges_sat)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel, iterations=2)
    edges = cv2.dilate(edges, kernel, iterations=1)

    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return img, False

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    contours = sorted(contours, key=cv2.contourArea, reverse=True)[:6]
    for cnt in contours:
        area = cv2.contourArea(cnt)
        ratio = area / small_area
        if ratio < 0.22 or ratio > 0.95:
            continue
        peri = cv2.arcLength(cnt, True)
        approx = cv2.approxPolyDP(cnt, 0.025 * peri, True)
        quad_pts = None
        if len(approx) == 4 and cv2.isContourConvex(approx):
            quad_pts = approx.reshape(4, 2).astype("float32")
        elif 4 <= len(approx) <= 8 and 0.20 <= ratio <= 0.88:
            # Handle rounded-corner ID cards (Aadhaar/PAN/DL) whose corners break exact 4-pt approx
            min_rect = cv2.minAreaRect(cnt)
            rw, rh = min_rect[1]
            rect_area = max(1.0, float(rw * rh))
            if rw > 40 and rh > 40 and (area / rect_area) >= 0.82:
                quad_pts = cv2.boxPoints(min_rect).astype("float32")

        if quad_pts is not None:
            pts_full = quad_pts / max(1e-6, det_scale)
            # Expand slightly outward (2.5%) so edge text near card borders is never clipped
            centroid = np.mean(pts_full, axis=0, keepdims=True)
            pts_full = centroid + (pts_full - centroid) * 1.025
            pts_full[:, 0] = np.clip(pts_full[:, 0], 0, w - 1)
            pts_full[:, 1] = np.clip(pts_full[:, 1], 0, h - 1)
            rect = _order_quad_points(pts_full)
            (tl, tr, br, bl) = rect
            width_a = np.linalg.norm(br - bl)
            width_b = np.linalg.norm(tr - tl)
            max_w = int(max(width_a, width_b))
            height_a = np.linalg.norm(tr - br)
            height_b = np.linalg.norm(tl - bl)
            max_h = int(max(height_a, height_b))

            if max_w < 200 or max_h < 200:
                continue

            # Reject accidental inner table/box crops when outside region is paper or holds header/text
            mask = np.zeros((h, w), dtype=np.uint8)
            cv2.fillPoly(mask, [pts_full.astype(np.int32)], 255)
            outer_mask = cv2.bitwise_not(mask)
            inner_vals = gray[mask > 0]
            outer_vals = gray[outer_mask > 0]
            if inner_vals.size == 0 or outer_vals.size == 0:
                continue

            inner_mean = float(np.mean(inner_vals))
            outer_mean = float(np.mean(outer_vals))
            inner_p80 = float(np.percentile(inner_vals, 80))
            outer_p80 = float(np.percentile(outer_vals, 80))

            if outer_p80 >= 85.0 and abs(inner_p80 - outer_p80) < 28.0 and abs(inner_mean - outer_mean) < 35.0:
                continue
            if outer_mean >= 210.0 and abs(inner_mean - outer_mean) < 25.0:
                continue

            min_y = float(min(tl[1], tr[1]))
            max_y = float(max(bl[1], br[1]))
            if ratio < 0.55 and (min_y > h * 0.22 or (h - max_y) > h * 0.25):
                if outer_p80 >= 85.0 and abs(inner_p80 - outer_p80) < 40.0:
                    continue

            dst = np.array(
                [[0, 0], [max_w - 1, 0], [max_w - 1, max_h - 1], [0, max_h - 1]],
                dtype="float32",
            )
            matrix = cv2.getPerspectiveTransform(rect, dst)
            warped = cv2.warpPerspective(img, matrix, (max_w, max_h), flags=cv2.INTER_CUBIC)
            return warped, True

    return img, False


def estimate_skew_angle(img):
    """Estimates dominant text line tilt angle in degrees (-25 to +25)."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    h0, w0 = gray.shape[:2]
    if max(h0, w0) > 900:
        s = 900.0 / float(max(h0, w0))
        gray = cv2.resize(gray, (max(32, int(round(w0 * s))), max(32, int(round(h0 * s)))), interpolation=cv2.INTER_AREA)
    bg = cv2.medianBlur(gray, 25)
    diff = 255 - cv2.absdiff(gray, bg) if np.mean(gray) > 127 else gray
    inv = cv2.bitwise_not(diff)
    blur = cv2.GaussianBlur(inv, (3, 3), 0)
    _, thresh = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)

    h, w = gray.shape
    kw = max(15, min(40, w // 35))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kw, 3))
    connected = cv2.morphologyEx(thresh, cv2.MORPH_CLOSE, kernel)

    contours, _ = cv2.findContours(connected, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    angles = []
    for cnt in contours:
        x, y, cw, ch = cv2.boundingRect(cnt)
        if cw < max(30, w * 0.04) or ch < 5 or ch > h * 0.25 or cw < ch * 1.5:
            continue
        rect = cv2.minAreaRect(cnt)
        angle = rect[2]
        rw, rh = rect[1]
        if rw < rh:
            angle = angle + 90.0
        while angle > 45.0:
            angle -= 90.0
        while angle < -45.0:
            angle += 90.0
        if abs(angle) <= 25.0:
            angles.append((angle, cw))

    if not angles:
        return 0.0

    angles.sort(key=lambda item: item[0])
    total_weight = sum(wt for _, wt in angles)
    acc = 0.0
    median_angle = 0.0
    for ang, wt in angles:
        acc += wt
        if acc >= total_weight / 2.0:
            median_angle = ang
            break

    return round(float(median_angle), 2) if abs(median_angle) >= 0.6 else 0.0


def rotate_image_bound(img, angle_deg):
    """Rotates an image around its center without clipping corners."""
    if abs(angle_deg) < 0.5:
        return img
    h, w = img.shape[:2]
    center = (w / 2.0, h / 2.0)
    matrix = cv2.getRotationMatrix2D(center, angle_deg, 1.0)
    cos_v = abs(matrix[0, 0])
    sin_v = abs(matrix[0, 1])
    new_w = int((h * sin_v) + (w * cos_v))
    new_h = int((h * cos_v) + (w * sin_v))
    matrix[0, 2] += (new_w / 2.0) - center[0]
    matrix[1, 2] += (new_h / 2.0) - center[1]

    bg_color = (255, 255, 255) if img.ndim == 3 else 255
    return cv2.warpAffine(
        img,
        matrix,
        (new_w, new_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=bg_color,
    )


def upscale_for_small_text(img, min_short_edge=850, max_long_edge=1650):
    """Upscales low-resolution or small-print images cleanly while bounding memory."""
    h, w = img.shape[:2]
    short_edge = min(h, w)
    long_edge = max(h, w)
    if short_edge >= min_short_edge:
        return img, 1.0
    scale = min(2.4, float(min_short_edge) / max(1, short_edge))
    if long_edge * scale > max_long_edge:
        scale = float(max_long_edge) / max(1, long_edge)
    if scale <= 1.08:
        return img, 1.0
    new_w = int(round(w * scale))
    new_h = int(round(h * scale))
    resized = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_LANCZOS4)
    return resized, round(scale, 2)


def super_resolve_text(img):
    """
    Applies Lanczos super-resolution upscaling + edge-preserving bilateral denoising +
    stroke-sharpening unsharp filter for low-resolution documents.
    """
    h, w = img.shape[:2]
    short_edge = min(h, w)
    long_edge = max(h, w)
    if short_edge < 960 and long_edge < 1650:
        scale = min(2.2, 1050.0 / max(1, short_edge))
        if long_edge * scale > 1650:
            scale = 1650.0 / max(1, long_edge)
        if scale > 1.1:
            img = cv2.resize(
                img,
                (int(round(w * scale)), int(round(h * scale))),
                interpolation=cv2.INTER_LANCZOS4,
            )

    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)

    clean_l = cv2.bilateralFilter(l_chan, 5, 24, 24)
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    enh_l = clahe.apply(clean_l)
    gauss = cv2.GaussianBlur(enh_l, (0, 0), 0.9)
    sharp_l = cv2.addWeighted(enh_l, 1.4, gauss, -0.4, 0)
    return cv2.cvtColor(cv2.merge([sharp_l, a_chan, b_chan]), cv2.COLOR_LAB2BGR)


def denoise_and_clean_artifacts(img):
    """Cleans JPEG ringing and camera sensor noise while preserving character strokes."""
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    denoised = cv2.bilateralFilter(bgr, 5, 28, 28)

    lab = cv2.cvtColor(denoised, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=1.7, tileGridSize=(8, 8))
    l_enh = clahe.apply(l_chan)
    gauss = cv2.GaussianBlur(l_enh, (0, 0), 1.0)
    l_sharp = cv2.addWeighted(l_enh, 1.25, gauss, -0.25, 0)
    return cv2.cvtColor(cv2.merge([l_sharp, a_chan, b_chan]), cv2.COLOR_LAB2BGR)


def _fast_morph_bg(gray_chan, ksize):
    """Computes smooth background illumination at 1/4 scale (~40x faster on high-res photos)."""
    h, w = gray_chan.shape[:2]
    if max(h, w) <= 700:
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
        bg = cv2.morphologyEx(gray_chan, cv2.MORPH_CLOSE, k)
        return cv2.GaussianBlur(bg, (ksize, ksize), 0)
    scale = 0.25
    sw, sh = max(32, int(round(w * scale))), max(32, int(round(h * scale)))
    small = cv2.resize(gray_chan, (sw, sh), interpolation=cv2.INTER_AREA)
    sk = max(11, int(round(ksize * scale)) | 1)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (sk, sk))
    bg_small = cv2.morphologyEx(small, cv2.MORPH_CLOSE, k)
    bg_small = cv2.GaussianBlur(bg_small, (sk, sk), 0)
    return cv2.resize(bg_small, (w, h), interpolation=cv2.INTER_LINEAR)


def enhance_faded_and_grayscale(img):
    """
    Grayscale normalization + local Sauvola-style contrast boost for faded ink or
    complex textured backgrounds without erasing thin Devanagari/Latin matras.
    """
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    h, w = gray.shape[:2]
    ksize = max(31, (min(h, w) // 16) | 1)
    bg = _fast_morph_bg(gray, ksize)
    norm = cv2.divide(gray, np.maximum(bg, 20), scale=255)
    blended = np.clip(0.72 * norm.astype(np.float32) + 0.28 * gray.astype(np.float32), 0, 255).astype(np.uint8)

    p2, p98 = np.percentile(blended, (2, 98))
    span = max(18.0, float(p98 - p2))
    stretched = np.clip((blended.astype(np.float32) - p2) * (255.0 / span), 0, 255).astype(np.uint8)

    clahe = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8))
    enh = clahe.apply(stretched)
    gauss = cv2.GaussianBlur(enh, (0, 0), 0.9)
    sharp = cv2.addWeighted(enh, 1.35, gauss, -0.35, 0)
    return cv2.cvtColor(sharp, cv2.COLOR_GRAY2BGR)


def enhance_shadow_and_contrast(img):
    """Removes shadows/low-light unevenness gently while preserving light ink stamps and text strokes."""
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)

    h, w = l_chan.shape
    ksize = max(41, (min(h, w) // 6) | 1)
    bg_est = _fast_morph_bg(l_chan, ksize)
    bg_float = np.maximum(bg_est.astype(np.float32), 20.0)

    norm_l = np.clip((l_chan.astype(np.float32) / bg_float) * 238.0, 0, 255)
    blended_l = np.clip(0.65 * norm_l + 0.35 * l_chan.astype(np.float32), 0, 255).astype(np.uint8)

    clahe = cv2.createCLAHE(clipLimit=1.6, tileGridSize=(8, 8))
    enhanced_l = clahe.apply(blended_l)
    enhanced_l = cv2.bilateralFilter(enhanced_l, 5, 25, 25)

    gaussian = cv2.GaussianBlur(enhanced_l, (0, 0), 1.2)
    sharpened_l = cv2.addWeighted(enhanced_l, 1.25, gaussian, -0.25, 0)

    merged = cv2.merge([sharpened_l, a_chan, b_chan])
    return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)


def enhance_dull_and_low_quality(img):
    """
    Enhances dull, dim, faded, or washed-out camera documents using percentile contrast
    stretching, adaptive gamma brightening, edge-preserving denoising, CLAHE, and mild sharpening.
    """
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)

    p2, p98 = np.percentile(l_chan, (2, 98))
    span = max(20.0, float(p98 - p2))
    l_stretched = np.clip((l_chan.astype(np.float32) - p2) * (255.0 / span), 0, 255).astype(np.uint8)

    mean_l = float(np.mean(l_stretched))
    if mean_l < 155.0:
        gamma = 0.72
    elif mean_l < 190.0:
        gamma = 0.86
    else:
        gamma = 1.0

    if abs(gamma - 1.0) > 0.01:
        lut = np.array([((i / 255.0) ** gamma) * 255.0 for i in range(256)], dtype=np.uint8)
        l_stretched = cv2.LUT(l_stretched, lut)

    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    l_enhanced = clahe.apply(l_stretched)
    l_enhanced = cv2.bilateralFilter(l_enhanced, 5, 20, 20)
    merged = cv2.cvtColor(cv2.merge([l_enhanced, a_chan, b_chan]), cv2.COLOR_LAB2BGR)

    gaussian = cv2.GaussianBlur(merged, (0, 0), 1.0)
    return cv2.addWeighted(merged, 1.32, gaussian, -0.32, 0)


def adaptive_binarize(img):
    """Produces clean shadow-normalized black-on-white image without breaking bold colored headers."""
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

    h, w = gray.shape
    ksize = max(35, (min(h, w) // 14) | 1)
    bg = _fast_morph_bg(gray, ksize)
    norm = cv2.divide(gray, np.maximum(bg, 20), scale=255)
    blended = np.clip(0.7 * norm.astype(np.float32) + 0.3 * gray.astype(np.float32), 0, 255).astype(np.uint8)

    denoised = cv2.GaussianBlur(blended, (3, 3), 0)
    block = max(25, (min(h, w) // 28) | 1)
    block = min(block, 61)
    binary = cv2.adaptiveThreshold(
        denoised, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, block, 13
    )
    return cv2.cvtColor(binary, cv2.COLOR_GRAY2BGR)


def deblur_and_sharpen(img):
    """
    Reduces motion/focus blur on document photos via bilateral edge-preserving denoising,
    two-scale Laplacian/unsharp edge restoration on LAB luminance, and mild CLAHE.
    """
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)

    clean_l = cv2.bilateralFilter(l_chan, 5, 22, 22)

    coarse_blur = cv2.GaussianBlur(clean_l, (0, 0), 2.0)
    deblurred_l = cv2.addWeighted(clean_l, 1.55, coarse_blur, -0.55, 0)
    fine_blur = cv2.GaussianBlur(deblurred_l, (0, 0), 0.9)
    deblurred_l = cv2.addWeighted(deblurred_l, 1.35, fine_blur, -0.35, 0)

    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    deblurred_l = clahe.apply(deblurred_l)

    merged = cv2.merge([deblurred_l, a_chan, b_chan])
    return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)


def enhance_glare_and_overexposed(img):
    """Recovers washed-out or bright/glare-heavy text via adaptive gamma darkening + CLAHE."""
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)

    p5, p95 = np.percentile(l_chan, (5, 95))
    span = max(18.0, float(p95 - p5))
    stretched = np.clip((l_chan.astype(np.float32) - p5) * (255.0 / span), 0, 255).astype(np.uint8)

    lut = np.array([((i / 255.0) ** 1.38) * 255.0 for i in range(256)], dtype=np.uint8)
    darkened = cv2.LUT(stretched, lut)

    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    l_enh = clahe.apply(darkened)
    merged = cv2.cvtColor(cv2.merge([l_enh, a_chan, b_chan]), cv2.COLOR_LAB2BGR)
    gaussian = cv2.GaussianBlur(merged, (0, 0), 1.0)
    return cv2.addWeighted(merged, 1.3, gaussian, -0.3, 0)


def boost_document_text(img):
    """
    Document-grade text isolation for colored, holographic, or patterned ID cards (PAN/Aadhaar/DL)
    and dense certificates: selects optimal luminance/channel contrast, removes patterned backgrounds
    via morphological closing division, boosts local contrast with CLAHE, and sharpens strokes.
    """
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    if img.ndim == 3:
        # Blend standard gray with LAB-L so colored headers/watermarks don't flatten ink contrast
        l_chan = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)[:, :, 0]
        base_gray = np.minimum(gray, l_chan) if float(np.std(l_chan)) > float(np.std(gray)) * 0.95 else gray
    else:
        base_gray = gray
    h, w = base_gray.shape[:2]

    # Gentle edge-preserving denoise so patterned card textures don't get amplified
    smooth = cv2.bilateralFilter(base_gray, 5, 22, 22)
    ksize = max(25, (min(h, w) // 18) | 1)
    bg = _fast_morph_bg(smooth, ksize)
    norm = cv2.divide(smooth, np.maximum(bg, 24), scale=255)

    # Preserve strong ink contrast while keeping midtones legible
    blended = np.clip(0.78 * norm.astype(np.float32) + 0.22 * smooth.astype(np.float32), 0, 255).astype(np.uint8)
    p2, p98 = np.percentile(blended, (1.5, 98.5))
    span = max(20.0, float(p98 - p2))
    stretched = np.clip((blended.astype(np.float32) - p2) * (255.0 / span), 0, 255).astype(np.uint8)

    clahe = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8))
    enh = clahe.apply(stretched)
    gauss = cv2.GaussianBlur(enh, (0, 0), 0.9)
    sharp = cv2.addWeighted(enh, 1.42, gauss, -0.42, 0)
    return cv2.cvtColor(sharp, cv2.COLOR_GRAY2BGR)


_VARIANT_BUILDERS = {
    "shadow_contrast": enhance_shadow_and_contrast,
    "dull_enhanced": enhance_dull_and_low_quality,
    "deblurred": deblur_and_sharpen,
    "glare_corrected": enhance_glare_and_overexposed,
    "adaptive_binarized": adaptive_binarize,
    "super_resolved": super_resolve_text,
    "denoised": denoise_and_clean_artifacts,
    "faded_grayscale": enhance_faded_and_grayscale,
    "text_boosted": boost_document_text,
}


def select_targeted_variants(quality):
    """
    Quality-guided variant selection: prioritizes filters warranted by measured quality issues
    and always retains strong text-isolation/upscaled fallbacks for complete text coverage.
    """
    if not quality:
        return ["raw_oriented", "text_boosted", "deskewed_upscaled"]

    is_crisp = (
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
    if is_crisp:
        return ["raw_oriented", "text_boosted", "dull_enhanced"]

    selected = []
    if quality.get("isBlurry"):
        selected.append("deblurred")
    if quality.get("hasShadows"):
        selected.append("shadow_contrast")
    if quality.get("isLowLight"):
        selected.append("dull_enhanced")
    if quality.get("hasFadedText") or quality.get("hasComplexBackground"):
        selected.append("text_boosted")
        selected.append("faded_grayscale")
    if quality.get("hasNoiseOrArtifacts"):
        selected.append("denoised")
    if quality.get("isLowRes"):
        selected.append("deskewed_upscaled")
        selected.append("super_resolved")
    if quality.get("isOverexposed") and not quality.get("isLowLight"):
        selected.append("glare_corrected")
    if quality.get("isLowContrast") or quality.get("isDull"):
        selected.append("dull_enhanced")

    # Always include clean upscaled, text-isolation, and adaptive fallbacks for full text recovery
    selected.extend(["deskewed_upscaled", "text_boosted", "adaptive_binarized"])
    return list(dict.fromkeys(selected))[:5]


def prepare_document_geometry(img):
    """
    Inspects document presence and image quality, then runs geometric normalization
    (perspective crop, deskew, and small-text upscaling) without eagerly rendering all filters.
    """
    doc_detection = detect_document_presence(img)
    raw_quality = assess_image_quality(img)
    warped, perspective_applied = detect_and_warp_document(img)
    skew_angle = estimate_skew_angle(warped)
    deskewed = rotate_image_bound(warped, skew_angle)
    upscaled, scale = upscale_for_small_text(deskewed)

    is_skewed = abs(float(skew_angle)) >= 1.2
    quality_issues = list(raw_quality.get("qualityIssues") or [])
    q_score = int(raw_quality.get("qualityScore", 85))
    if is_skewed:
        q_score = max(5, q_score - 6)
        quality_issues.append(
            {"code": "skewed", "label": f"Skewed / Tilted ({skew_angle}°)", "severity": "low"}
        )

    quality = {
        **raw_quality,
        "qualityScore": q_score,
        "qualityIssues": quality_issues,
        "isSkewed": is_skewed,
        "perspectiveCorrected": perspective_applied,
        "skewAngleDeg": skew_angle,
        "upscaleFactor": scale,
    }
    quality["recommendedTechniques"] = list(
        dict.fromkeys(
            (["perspective_warp"] if perspective_applied else [])
            + (["deskew"] if is_skewed else [])
            + list(raw_quality.get("recommendedTechniques") or [])
        )
    )

    return {
        "documentDetection": doc_detection,
        "quality": quality,
        "deskewed": deskewed,
        "upscaled": upscaled,
    }


def render_variant(variant_name, deskewed, upscaled):
    """Renders a single named enhancement variant on demand."""
    if variant_name == "raw_oriented":
        return deskewed
    if variant_name == "deskewed_upscaled":
        return upscaled
    builder = _VARIANT_BUILDERS.get(variant_name)
    return builder(upscaled) if builder else upscaled


def build_preprocessed_variants(img):
    """
    Runs geometric correction (perspective + deskew + upscaling) and generates
    quality-guided enhancement variants while preserving the original array untouched.
    """
    geom = prepare_document_geometry(img)
    deskewed = geom["deskewed"]
    upscaled = geom["upscaled"]

    variants = {
        "raw_oriented": deskewed,
        "deskewed_upscaled": upscaled,
    }
    for name in select_targeted_variants(geom["quality"]):
        if name not in variants:
            variants[name] = render_variant(name, deskewed, upscaled)

    return {
        "documentDetection": geom["documentDetection"],
        "quality": geom["quality"],
        "variants": variants,
    }
