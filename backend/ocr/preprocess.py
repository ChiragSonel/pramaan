import math
import cv2
import numpy as np


def assess_image_quality(img):
    """Computes objective quality metrics for adaptive OpenCV preprocessing."""
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    mean_brightness = float(np.mean(gray))
    contrast_std = float(np.std(gray))
    laplacian_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())

    # Estimate paper background illumination via 85th percentile per 4x4 tile so
    # localized dark photos, QR codes, or phone status bars do not mimic lighting shadows.
    cells = []
    ch, cw = max(1, h // 4), max(1, w // 4)
    for r in range(4):
        for c in range(4):
            patch = gray[r * ch : min(h, (r + 1) * ch), c * cw : min(w, (c + 1) * cw)]
            if patch.size > 0:
                cells.append(float(np.percentile(patch, 85)))
    illumination_spread = (max(cells) - min(cells)) if cells else 0.0

    return {
        "width": int(w),
        "height": int(h),
        "brightness": round(mean_brightness, 1),
        "contrast": round(contrast_std, 1),
        "blurScore": round(laplacian_var, 1),
        "illuminationSpread": round(illumination_spread, 1),
        "isBlurry": laplacian_var < 95.0,
        "isLowLight": mean_brightness < 95.0,
        "isOverexposed": mean_brightness > 210.0 and contrast_std < 38.0,
        "hasShadows": illumination_spread > 40.0 and mean_brightness < 230.0,
        "isLowContrast": contrast_std < 28.0,
        "isDull": mean_brightness < 185.0 or contrast_std < 28.0 or laplacian_var < 95.0,
        "isLowRes": min(w, h) < 950,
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
    small = cv2.resize(img, (max(1, int(w * det_scale)), max(1, int(h * det_scale))), interpolation=cv2.INTER_AREA) if det_scale < 0.99 else img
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
        if len(approx) == 4 and cv2.isContourConvex(approx):
            pts_full = (approx.reshape(4, 2).astype("float32") / max(1e-6, det_scale))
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

            # If most of the outer area has paper-level brightness matching the inner area
            # (including under low-light conditions), the contour is an inner table/border.
            if outer_p80 >= 85.0 and abs(inner_p80 - outer_p80) < 28.0 and abs(inner_mean - outer_mean) < 35.0:
                continue
            if outer_mean >= 210.0 and abs(inner_mean - outer_mean) < 25.0:
                continue

            # Reject contours that leave a large paper header/footer outside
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
    # Normalize local illumination before Otsu thresholding
    bg = cv2.medianBlur(gray, 25)
    diff = 255 - cv2.absdiff(gray, bg) if np.mean(gray) > 127 else gray
    inv = cv2.bitwise_not(diff)
    blur = cv2.GaussianBlur(inv, (3, 3), 0)
    _, thresh = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)

    # Connect horizontal words along lines to measure baseline angles cleanly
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

    # Weighted median favors longer text lines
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


def upscale_for_small_text(img, min_short_edge=1200, max_long_edge=2200):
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
    resized = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_CUBIC)
    return resized, round(scale, 2)


def enhance_shadow_and_contrast(img):
    """Removes shadows/low-light unevenness gently while preserving light ink stamps and text strokes."""
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)

    # Large closing kernel avoids washing out stamped/medium-sized digits into background estimate
    h, w = l_chan.shape
    ksize = max(41, (min(h, w) // 6) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
    bg_est = cv2.morphologyEx(l_chan, cv2.MORPH_CLOSE, kernel)
    bg_est = cv2.GaussianBlur(bg_est, (ksize, ksize), 0)
    bg_float = np.maximum(bg_est.astype(np.float32), 20.0)

    # Blend illumination normalization with original luminance so pale text stays intact
    norm_l = np.clip((l_chan.astype(np.float32) / bg_float) * 238.0, 0, 255)
    blended_l = np.clip(0.65 * norm_l + 0.35 * l_chan.astype(np.float32), 0, 255).astype(np.uint8)

    # Gentle CLAHE contrast boost + edge-preserving denoise + mild unsharp mask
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

    # Stretch luminance between 2nd and 98th percentile to separate dull ink from aged/dim paper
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
    merged = cv2.cvtColor(cv2.merge([l_enhanced, a_chan, b_chan]), cv2.COLOR_LAB2BGR)

    # Light fastNlMeans denoising removes grainy camera noise without erasing thin letters
    h_img, w_img = merged.shape[:2]
    if max(h_img, w_img) <= 3200:
        merged = cv2.fastNlMeansDenoisingColored(merged, None, 4, 4, 7, 15)

    gaussian = cv2.GaussianBlur(merged, (0, 0), 1.0)
    return cv2.addWeighted(merged, 1.32, gaussian, -0.32, 0)


def adaptive_binarize(img):
    """Produces clean shadow-normalized black-on-white image without breaking bold colored headers."""
    bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

    h, w = gray.shape
    ksize = max(35, (min(h, w) // 14) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
    bg = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, kernel)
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

    # Smooth compression/sensor ringing while preserving glyph edges
    clean_l = cv2.bilateralFilter(l_chan, 5, 22, 22)

    # Coarse + fine unsharp mask to recover blurred character strokes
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


_VARIANT_BUILDERS = {
    "shadow_contrast": enhance_shadow_and_contrast,
    "dull_enhanced": enhance_dull_and_low_quality,
    "deblurred": deblur_and_sharpen,
    "glare_corrected": enhance_glare_and_overexposed,
    "adaptive_binarized": adaptive_binarize,
}


def prepare_document_geometry(img):
    """
    Inspects image quality and runs geometric normalization (perspective crop, deskew,
    and small-text upscaling) without eagerly rendering all enhancement filters.
    """
    raw_quality = assess_image_quality(img)
    warped, perspective_applied = detect_and_warp_document(img)
    skew_angle = estimate_skew_angle(warped)
    deskewed = rotate_image_bound(warped, skew_angle)
    upscaled, scale = upscale_for_small_text(deskewed)
    return {
        "quality": {
            **raw_quality,
            "perspectiveCorrected": perspective_applied,
            "skewAngleDeg": skew_angle,
            "upscaleFactor": scale,
        },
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
    for name in _VARIANT_BUILDERS:
        variants[name] = render_variant(name, deskewed, upscaled)

    return {
        "quality": geom["quality"],
        "variants": variants,
    }
