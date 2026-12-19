"""
SmartScan Handwritten Marks Classification & ROI Extraction Engine
Extracts question-wise mark bounding boxes, saves high-resolution crops for faculty review,
differentiates blank fields from zero marks, and generates confidence scores.
"""

import os
import logging
from typing import List, Dict, Optional, Tuple
import numpy as np
import cv2

from models.marks import QuestionMark
from recognition.templates.booklet_template import BookletTemplate, QuestionBoxSpec
from recognition.handwriting.model import FeatureBasedDigitClassifier

logger = logging.getLogger("smartscan.handwriting")


class HandwrittenMarksClassifier:
    """
    Inference Engine for examiner question marks.
    Extracts high-resolution visual proof crops alongside numerical predictions.
    """
    def __init__(self, crop_output_base_dir: str = "./data/processed"):
        self.crop_output_base_dir = crop_output_base_dir
        self.feature_classifier = FeatureBasedDigitClassifier()

    def extract_and_classify(
        self,
        rectified_color: np.ndarray,
        binary_inverted: np.ndarray,
        scan_id: str,
        session_id: str
    ) -> List[QuestionMark]:
        """
        Processes all question boxes on the standardized front page.
        """
        crop_dir = os.path.join(self.crop_output_base_dir, session_id, "crops")
        os.makedirs(crop_dir, exist_ok=True)

        results: List[QuestionMark] = []

        for q_spec in BookletTemplate.QUESTION_BOXES:
            y_slice, x_slice = q_spec.box.to_slice()

            # Ensure bounding box is within image bounds
            if (y_slice.stop > rectified_color.shape[0] or
                x_slice.stop > rectified_color.shape[1]):
                logger.warning(f"Question box {q_spec.question_no} outside image bounds.")
                continue

            roi_color = rectified_color[y_slice, x_slice]
            roi_bin = binary_inverted[y_slice, x_slice]

            # Save visual proof crop for Desktop Review Panel inspection
            crop_filename = f"{scan_id}_{q_spec.question_no}.jpg"
            crop_filepath = os.path.join(crop_dir, crop_filename)
            cv2.imwrite(crop_filepath, roi_color)

            # Measure ink fill density (percentage of dark stroke pixels)
            ink_pixels = np.count_nonzero(roi_bin)
            ink_density = ink_pixels / float(roi_bin.size)

            # Center and scale digit to standard 28x28 normalized matrix
            norm_28x28 = self._normalize_to_28x28(roi_bin)

            # Classify
            digit, confidence, is_blank, is_zero = self.feature_classifier.classify_crop(
                norm_28x28,
                ink_density
            )

            # Format mark float value
            recognized_val = float(digit) if digit is not None else None

            # Domain rule: Flag if mark exceeds section maximum
            if recognized_val is not None and recognized_val > q_spec.max_marks:
                confidence = 0.4  # Severe uncertainty penalty
                logger.warning(
                    f"Recognized mark {recognized_val} exceeds max mark {q_spec.max_marks} "
                    f"for {q_spec.question_no}. Flagged for faculty verification."
                )

            # Relative URL for desktop review panel
            relative_crop_url = f"/api/v1/scan/{scan_id}/crop/{q_spec.question_no}"

            results.append(QuestionMark(
                question_no=q_spec.question_no,
                section=q_spec.section,
                max_mark=q_spec.max_marks,
                recognized_mark=recognized_val,
                approved_mark=recognized_val,
                is_blank=is_blank,
                is_zero=is_zero,
                confidence=round(confidence, 2),
                crop_image_path=crop_filepath,
                course_outcome=q_spec.course_outcome
            ))

        return results

    def _normalize_to_28x28(self, roi_bin: np.ndarray) -> np.ndarray:
        """
        Extracts the stroke bounding box, preserves aspect ratio,
        and centers the digit within a 28x28 canvas with a 4px border.
        """
        y_indices, x_indices = np.where(roi_bin > 0)
        if len(x_indices) == 0:
            return np.zeros((28, 28), dtype=np.float32)

        x1, x2 = np.min(x_indices), np.max(x_indices)
        y1, y2 = np.min(y_indices), np.max(y_indices)
        digit_crop = roi_bin[y1:y2+1, x1:x2+1]

        h, w = digit_crop.shape
        if h == 0 or w == 0:
            return np.zeros((28, 28), dtype=np.float32)

        # Scale keeping aspect ratio to fit inside 20x20
        if h > w:
            new_h = 20
            new_w = max(1, int(round((w * 20.0) / h)))
        else:
            new_w = 20
            new_h = max(1, int(round((h * 20.0) / w)))

        resized = cv2.resize(digit_crop, (new_w, new_h), interpolation=cv2.INTER_AREA)

        # Center in 28x28 canvas
        canvas = np.zeros((28, 28), dtype=np.float32)
        start_y = (28 - new_h) // 2
        start_x = (28 - new_w) // 2
        canvas[start_y:start_y + new_h, start_x:start_x + new_w] = (resized > 127).astype(np.float32)

        return canvas
