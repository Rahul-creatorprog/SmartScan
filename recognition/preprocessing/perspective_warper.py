"""
Four-Point Perspective Transformation Module
Applies homography to rectify angled document photographs into flat, top-down rectangular images.
"""

from typing import Tuple, Optional
import numpy as np
import cv2


def order_points(pts: np.ndarray) -> np.ndarray:
    """
    Orders 4 coordinates clockwise: [top-left, top-right, bottom-right, bottom-left].
    
    Mathematical principle:
    - Top-left corner has the smallest (x + y) sum.
    - Bottom-right corner has the largest (x + y) sum.
    - Top-right corner has the smallest difference (y - x).
    - Bottom-left corner has the largest difference (y - x).
    """
    rect = np.zeros((4, 2), dtype="float32")

    # Sum of coordinates
    s = pts.sum(axis=1)
    rect[0] = pts[np.argmin(s)]  # Top-left
    rect[2] = pts[np.argmax(s)]  # Bottom-right

    # Difference of coordinates (y - x)
    diff = np.diff(pts, axis=1)
    rect[1] = pts[np.argmin(diff)]  # Top-right
    rect[3] = pts[np.argmax(diff)]  # Bottom-left

    return rect


def warp_four_point(
    image: np.ndarray,
    pts: np.ndarray,
    target_width: Optional[int] = None,
    target_height: Optional[int] = None
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Warps a quadrilateral region of an image into a rectified top-down rectangle.
    
    Returns:
        (warped_image, homography_matrix)
    """
    rect = order_points(pts)
    (tl, tr, br, bl) = rect

    # Calculate target width: maximum of top and bottom horizontal edge lengths
    width_a = np.sqrt(((br[0] - bl[0]) ** 2) + ((br[1] - bl[1]) ** 2))
    width_b = np.sqrt(((tr[0] - tl[0]) ** 2) + ((tr[1] - tl[1]) ** 2))
    computed_width = max(int(width_a), int(width_b))

    # Calculate target height: maximum of left and right vertical edge lengths
    height_a = np.sqrt(((tr[0] - br[0]) ** 2) + ((tr[1] - br[1]) ** 2))
    height_b = np.sqrt(((tl[0] - bl[0]) ** 2) + ((tl[1] - bl[1]) ** 2))
    computed_height = max(int(height_a), int(height_b))

    max_w = target_width if target_width is not None else max(computed_width, 100)
    max_h = target_height if target_height is not None else max(computed_height, 100)

    # Destination coordinates for the flat top-down perspective
    dst = np.array([
        [0, 0],
        [max_w - 1, 0],
        [max_w - 1, max_h - 1],
        [0, max_h - 1]
    ], dtype="float32")

    # Compute perspective transform matrix and warp
    matrix = cv2.getPerspectiveTransform(rect, dst)
    warped = cv2.warpPerspective(image, matrix, (max_w, max_h), flags=cv2.INTER_LINEAR)

    return warped, matrix
