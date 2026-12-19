"""
SmartScan Image Preprocessing Pipeline
Unified entry point that ingests raw camera captures, detects boundaries,
rectifies perspective, removes shadows, enhances contrast, and binarizes.
"""

import os
import logging
from dataclasses import dataclass
from typing import Optional, Dict, Any
import numpy as np
import cv2

from recognition.preprocessing.document_detector import (
    detect_document_corners,
    fallback_center_crop_corners
)
from recognition.preprocessing.perspective_warper import warp_four_point
from recognition.preprocessing.illumination import (
    remove_shadows,
    enhance_contrast,
    binarize_adaptive,
    binarize_inverted
)
from recognition.preprocessing.quality import assess_image_quality

logger = logging.getLogger("smartscan.preprocessing")

# Standardized A4 aspect ratio dimensions at ~150-200 DPI for uniform OMR/HTR coordinate templates
STANDARD_RECTIFIED_WIDTH = 1654
STANDARD_RECTIFIED_HEIGHT = 2339


@dataclass
class PreprocessingResult:
    rectified_color: np.ndarray          # Rectified 4-point warped BGR image
    grayscale: np.ndarray                # Shadow-removed & contrast-enhanced grayscale
    binary_standard: np.ndarray          # 0=ink, 255=paper (for visual review)
    binary_inverted: np.ndarray          # 255=ink, 0=paper (for OMR bubble detection)
    corners: np.ndarray                  # 4 corner coordinates used for warp
    used_fallback_crop: bool             # True if auto boundary detection fell back
    quality_metrics: Dict[str, Any]      # Sharpness, contrast, glare assessments
    homography_matrix: np.ndarray        # 3x3 transformation matrix


class PreprocessingPipeline:
    """
    Production Preprocessing Pipeline for Examination Booklet Normalization.
    """
    def __init__(
        self,
        target_width: int = STANDARD_RECTIFIED_WIDTH,
        target_height: int = STANDARD_RECTIFIED_HEIGHT
    ):
        self.target_width = target_width
        self.target_height = target_height

    def process(self, image_or_path: Any) -> PreprocessingResult:
        """
        Executes complete preprocessing on an input image matrix or file path.
        """
        if isinstance(image_or_path, str):
            if not os.path.exists(image_or_path):
                raise FileNotFoundError(f"Input image not found: {image_or_path}")
            image = cv2.imread(image_or_path)
            if image is None:
                raise ValueError(f"Failed to decode image from path: {image_or_path}")
        elif isinstance(image_or_path, np.ndarray):
            image = image_or_path
        else:
            raise TypeError("Expected filepath (str) or image matrix (np.ndarray)")

        # 1. Detect Document Boundaries
        corners = detect_document_corners(image)
        used_fallback = False

        if corners is None:
            logger.warning("Document boundary detection failed. Applying fallback crop margin.")
            corners = fallback_center_crop_corners(image)
            used_fallback = True

        # 2. Four-Point Perspective Warp to Standard Rectangular Coordinates
        rectified_color, matrix = warp_four_point(
            image,
            corners,
            target_width=self.target_width,
            target_height=self.target_height
        )

        # 3. Illumination Correction (Morphological Shadow Division)
        shadow_free_color = remove_shadows(rectified_color)

        # 4. Grayscale Conversion & Contrast Enhancement
        gray = cv2.cvtColor(shadow_free_color, cv2.COLOR_BGR2GRAY)
        enhanced_gray = enhance_contrast(gray)

        # 5. Adaptive Binarization
        binary_std = binarize_adaptive(enhanced_gray)
        binary_inv = binarize_inverted(enhanced_gray)

        # 6. Quality Metrics
        quality = assess_image_quality(enhanced_gray)

        return PreprocessingResult(
            rectified_color=rectified_color,
            grayscale=enhanced_gray,
            binary_standard=binary_std,
            binary_inverted=binary_inv,
            corners=corners,
            used_fallback_crop=used_fallback,
            quality_metrics=quality,
            homography_matrix=matrix
        )
