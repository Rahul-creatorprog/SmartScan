"""
SmartScan OMR (Optical Mark Recognition) Engine
Decodes shaded bubble grids for Student Register Numbers and Subject Codes
using circular pixel density integration and ambiguity detection.
"""

import logging
from dataclasses import dataclass, field
from typing import List, Dict, Optional, Tuple
import numpy as np
import cv2

from recognition.templates.booklet_template import OMRGridSpec

logger = logging.getLogger("smartscan.omr")

# Thresholds for bubble fill classification
DEFAULT_SHADED_THRESHOLD = 0.38      # 38% fill ratio or higher counts as shaded
DEFAULT_BLANK_THRESHOLD = 0.15       # Less than 15% is definitely blank
DEFAULT_AMBIGUITY_DELTA = 0.12       # If top two fills differ by less than this, flag ambiguous


@dataclass
class ColumnResult:
    column_index: int
    selected_digit: Optional[int]
    confidence: float
    is_ambiguous: bool
    is_blank: bool
    fill_ratios: List[float]


@dataclass
class OMRResult:
    grid_name: str
    decoded_value: str
    overall_confidence: float
    is_ambiguous: bool
    has_blank_columns: bool
    column_results: List[ColumnResult]


class OMREngine:
    """
    High-precision OMR decoder.
    Evaluates bubble fill ratios on inverted binary images (255=ink, 0=paper).
    """
    def __init__(
        self,
        shaded_threshold: float = DEFAULT_SHADED_THRESHOLD,
        ambiguity_delta: float = DEFAULT_AMBIGUITY_DELTA
    ):
        self.shaded_threshold = shaded_threshold
        self.ambiguity_delta = ambiguity_delta

    def decode_grid(self, binary_inv: np.ndarray, spec: OMRGridSpec) -> OMRResult:
        """
        Decodes a multi-column OMR grid from an inverted binary image.
        """
        column_results: List[ColumnResult] = []
        decoded_chars: List[str] = []
        total_confidence = 0.0
        grid_has_ambiguity = False
        grid_has_blank = False

        # Precompute circular mask for the bubble radius
        r = spec.bubble_radius
        mask_size = (2 * r) + 1
        bubble_mask = np.zeros((mask_size, mask_size), dtype=np.uint8)
        cv2.circle(bubble_mask, (r, r), r, 255, -1)
        mask_pixel_count = np.count_nonzero(bubble_mask)

        for col_idx in range(spec.num_digits):
            center_x = spec.start_x + (col_idx * spec.col_spacing)
            col_fill_ratios: List[float] = []

            for row_idx in range(spec.rows_per_col):
                center_y = spec.start_y + (row_idx * spec.row_spacing)

                # Extract bounding square around bubble
                x1 = max(0, center_x - r)
                y1 = max(0, center_y - r)
                x2 = min(binary_inv.shape[1], center_x + r + 1)
                y2 = min(binary_inv.shape[0], center_y + r + 1)

                roi = binary_inv[y1:y2, x1:x2]

                # Match dimensions if near border
                if roi.shape != bubble_mask.shape:
                    fill_ratio = 0.0
                else:
                    masked_roi = cv2.bitwise_and(roi, roi, mask=bubble_mask)
                    filled_pixels = np.count_nonzero(masked_roi)
                    fill_ratio = filled_pixels / float(mask_pixel_count)

                col_fill_ratios.append(round(fill_ratio, 4))

            # Evaluate column fill ratios
            indexed_ratios = sorted(
                list(enumerate(col_fill_ratios)),
                key=lambda item: item[1],
                reverse=True
            )

            top_digit, top_fill = indexed_ratios[0]
            second_digit, second_fill = indexed_ratios[1]

            is_blank = top_fill < DEFAULT_BLANK_THRESHOLD
            is_shaded = top_fill >= self.shaded_threshold
            is_ambiguous = False
            selected_digit = None
            confidence = 1.0

            if is_blank:
                selected_digit = None
                confidence = 0.0
                grid_has_blank = True
            elif not is_shaded:
                # Incompletely shaded bubble (uncertain)
                selected_digit = top_digit
                confidence = round(top_fill / self.shaded_threshold, 2)
                is_ambiguous = True
                grid_has_ambiguity = True
            else:
                # Top is shaded; check if second candidate is also shaded (double bubble)
                if second_fill >= self.shaded_threshold:
                    is_ambiguous = True
                    grid_has_ambiguity = True
                    confidence = 0.3
                    selected_digit = top_digit  # Flagged for human review
                elif (top_fill - second_fill) < self.ambiguity_delta:
                    is_ambiguous = True
                    grid_has_ambiguity = True
                    confidence = 0.6
                    selected_digit = top_digit
                else:
                    selected_digit = top_digit
                    confidence = min(1.0, round(top_fill * 1.2, 2))

            decoded_chars.append(str(selected_digit) if selected_digit is not None else "?")
            total_confidence += confidence

            column_results.append(ColumnResult(
                column_index=col_idx,
                selected_digit=selected_digit,
                confidence=confidence,
                is_ambiguous=is_ambiguous,
                is_blank=is_blank,
                fill_ratios=col_fill_ratios
            ))

        avg_confidence = round(total_confidence / float(spec.num_digits), 2)
        decoded_string = "".join(decoded_chars)

        return OMRResult(
            grid_name=spec.name,
            decoded_value=decoded_string,
            overall_confidence=avg_confidence,
            is_ambiguous=grid_has_ambiguity,
            has_blank_columns=grid_has_blank,
            column_results=column_results
        )
