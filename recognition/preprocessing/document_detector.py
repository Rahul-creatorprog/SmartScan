"""
Document Boundary Detection Module
Detects outer booklet boundaries from camera captures using adaptive edge gradients
and polygon contour approximation.
"""

from typing import Optional, Tuple
import numpy as np
import cv2


def auto_canny(image: np.ndarray, sigma: float = 0.33) -> np.ndarray:
    """
    Computes optimal Canny hysteresis thresholds based on median pixel intensity.
    Avoids hardcoded thresholds that fail across different lighting conditions.
    """
    median = np.median(image)
    lower = int(max(0, (1.0 - sigma) * median))
    upper = int(min(255, (1.0 + sigma) * median))
    return cv2.Canny(image, lower, upper)


def detect_document_corners(
    image: np.ndarray,
    scale_height: int = 800,
    min_area_ratio: float = 0.20
) -> Optional[np.ndarray]:
    """
    Detects the 4 outer corner points of an examination booklet in an image.
    
    Process:
    1. Downscales image to fixed height for uniform edge gradient detection.
    2. Bilateral filtering to smooth paper texture while preserving sharp edges.
    3. Auto-thresholded Canny edge detection.
    4. Morphological dilation to close broken boundary lines.
    5. External contour detection and Douglas-Peucker polygon approximation.
    6. Returns 4 corners scaled back to original resolution.
    
    Returns:
        np.ndarray of shape (4, 2) in float32, or None if no confident boundary is found.
    """
    orig_h, orig_w = image.shape[:2]
    ratio = orig_h / float(scale_height)
    new_w = int(orig_w / ratio)

    # Downscale for consistent contour analysis
    resized = cv2.resize(image, (new_w, scale_height), interpolation=cv2.INTER_AREA)

    # Convert to grayscale
    if len(resized.shape) == 3:
        gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
    else:
        gray = resized

    # Bilateral filter reduces paper noise without blurring page edges
    filtered = cv2.bilateralFilter(gray, d=9, sigmaColor=75, sigmaSpace=75)

    # Edge detection
    edges = auto_canny(filtered)

    # Morphological closing to bridge small gaps in outer border
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    dilated = cv2.dilate(edges, kernel, iterations=2)
    closed = cv2.morphologyEx(dilated, cv2.MORPH_CLOSE, kernel, iterations=1)

    # Find external contours
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None

    # Sort contours by area descending
    sorted_contours = sorted(contours, key=cv2.contourArea, reverse=True)
    min_area = (new_w * scale_height) * min_area_ratio

    for contour in sorted_contours[:5]:
        area = cv2.contourArea(contour)
        if area < min_area:
            break

        perimeter = cv2.arcLength(contour, closed=True)
        # Douglas-Peucker polygon approximation (epsilon = 2% of arc length)
        approx = cv2.approxPolyDP(contour, epsilon=0.02 * perimeter, closed=True)

        # If approximation has 4 vertices and is convex, we found the document
        if len(approx) == 4 and cv2.isContourConvex(approx):
            # Rescale points to original image resolution
            corners = approx.reshape(4, 2).astype("float32") * ratio
            return corners

    return None


def fallback_center_crop_corners(image: np.ndarray, margin_percent: float = 0.05) -> np.ndarray:
    """
    Fallback corner generator when document boundary detection is ambiguous
    (e.g., when the faculty holds the camera close and edges bleed past the frame).
    Generates a safe margin bounding box.
    """
    h, w = image.shape[:2]
    mx = w * margin_percent
    my = h * margin_percent

    return np.array([
        [mx, my],              # Top-left
        [w - mx, my],          # Top-right
        [w - mx, h - my],      # Bottom-right
        [mx, h - my]           # Bottom-left
    ], dtype="float32")
