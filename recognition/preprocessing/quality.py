"""
Image Quality Assessment Module
Quantifies blur, contrast, brightness, and glare to determine whether
an image is fit for automated recognition.
"""

from typing import Dict, Any
import numpy as np
import cv2


def compute_laplacian_variance(gray: np.ndarray) -> float:
    """
    Calculates focus sharpness using the variance of the 2D Laplacian operator.
    High variance indicates sharp, high-frequency edges.
    """
    laplacian = cv2.Laplacian(gray, cv2.CV_64F)
    return float(laplacian.var())


def compute_rms_contrast(gray: np.ndarray) -> float:
    """
    Calculates Root-Mean-Square (RMS) contrast, defined as the standard deviation
    of pixel intensities. Values below 30 indicate low contrast (washed out).
    """
    return float(np.std(gray))


def compute_glare_ratio(gray: np.ndarray, threshold: int = 250) -> float:
    """
    Calculates the proportion of clipped highlight pixels that cause glare.
    Values above 5% (0.05) indicate significant paper reflection washing out marks.
    """
    saturated_pixels = np.sum(gray >= threshold)
    total_pixels = gray.size
    return float(saturated_pixels / total_pixels)


def assess_image_quality(image: np.ndarray) -> Dict[str, Any]:
    """
    Performs comprehensive quality assessment on a document image.
    
    Returns structured metrics:
    - sharpness_score (Laplacian variance)
    - contrast_score (RMS contrast)
    - mean_luminance
    - glare_ratio
    - is_sharp (bool)
    - is_well_lit (bool)
    - is_acceptable (bool)
    """
    if len(image.shape) == 3:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    else:
        gray = image

    sharpness = compute_laplacian_variance(gray)
    contrast = compute_rms_contrast(gray)
    mean_lum = float(np.mean(gray))
    glare = compute_glare_ratio(gray)

    is_sharp = sharpness >= 80.0
    is_well_lit = (40.0 <= mean_lum <= 225.0) and (glare < 0.08)
    is_acceptable = is_sharp and is_well_lit and (contrast >= 25.0)

    return {
        "sharpness": round(sharpness, 2),
        "contrast": round(contrast, 2),
        "mean_luminance": round(mean_lum, 2),
        "glare_ratio": round(glare, 4),
        "is_sharp": is_sharp,
        "is_well_lit": is_well_lit,
        "is_acceptable": is_acceptable
    }
