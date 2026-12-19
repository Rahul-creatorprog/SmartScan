"""
Illumination Correction & Binarization Module
Eliminates non-uniform lighting, hand shadows, and prepares clean binary images
for OMR and Handwritten Text Recognition.
"""

from typing import Tuple
import numpy as np
import cv2


def remove_shadows(image: np.ndarray, kernel_size: int = 35) -> np.ndarray:
    """
    Eliminates shadows and non-uniform lighting using morphological background division.
    
    Mathematical mechanism:
    1. A large morphological closing operation (dilation followed by erosion)
       removes high-frequency foreground content (text, lines, marks) leaving
       an estimate of the low-frequency background illumination field B(x, y).
    2. Dividing the original image I(x, y) by B(x, y) normalizes illumination:
       Normalized(x, y) = (I(x, y) / B(x, y)) * 255
    """
    if len(image.shape) == 3:
        # Process in LAB color space: operate on L (Luminance) channel
        lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
        l_channel, a_channel, b_channel = cv2.split(lab)

        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kernel_size, kernel_size))
        background = cv2.morphologyEx(l_channel, cv2.MORPH_CLOSE, kernel)
        background = np.where(background == 0, 1, background)

        normalized_l = cv2.divide(l_channel, background, scale=255)
        merged = cv2.merge([normalized_l, a_channel, b_channel])
        return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)
    else:
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kernel_size, kernel_size))
        background = cv2.morphologyEx(image, cv2.MORPH_CLOSE, kernel)
        background = np.where(background == 0, 1, background)
        return cv2.divide(image, background, scale=255)


def enhance_contrast(gray: np.ndarray, clip_limit: float = 2.0, tile_grid_size: Tuple[int, int] = (8, 8)) -> np.ndarray:
    """
    Applies CLAHE (Contrast Limited Adaptive Histogram Equalization).
    Enhances contrast locally to accentuate faint pencil and ballpoint pen strokes
    without over-amplifying background paper grain.
    """
    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=tile_grid_size)
    return clahe.apply(gray)


def binarize_adaptive(gray: np.ndarray, block_size: int = 25, c_constant: int = 10) -> np.ndarray:
    """
    Local Adaptive Gaussian Binarization.
    Calculates threshold for each pixel based on the Gaussian-weighted mean
    of its neighborhood minus constant C.
    
    Returns:
        binary_image (0: ink/lines, 255: paper background)
    """
    # Ensure block_size is odd
    if block_size % 2 == 0:
        block_size += 1

    return cv2.adaptiveThreshold(
        gray,
        maxValue=255,
        adaptiveMethod=cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        thresholdType=cv2.THRESH_BINARY,
        blockSize=block_size,
        C=c_constant
    )


def binarize_inverted(gray: np.ndarray, block_size: int = 25, c_constant: int = 10) -> np.ndarray:
    """
    Inverted Adaptive Binarization for contour analysis (OMR bubbles, handwriting contours).
    Returns:
        binary_inv (255: ink/lines, 0: paper background)
    """
    if block_size % 2 == 0:
        block_size += 1

    return cv2.adaptiveThreshold(
        gray,
        maxValue=255,
        adaptiveMethod=cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        thresholdType=cv2.THRESH_BINARY_INV,
        blockSize=block_size,
        C=c_constant
    )
