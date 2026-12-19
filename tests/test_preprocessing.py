"""
Unit and Integration Tests for Image Preprocessing Subsystem (Phase 3)
Tests document detection, perspective transformation, shadow removal, and binarization.
"""

import numpy as np
import cv2
import pytest

from recognition.preprocessing.perspective_warper import order_points, warp_four_point
from recognition.preprocessing.document_detector import detect_document_corners, fallback_center_crop_corners
from recognition.preprocessing.illumination import remove_shadows, enhance_contrast, binarize_adaptive, binarize_inverted
from recognition.preprocessing.quality import assess_image_quality
from recognition.preprocessing.pipeline import PreprocessingPipeline, STANDARD_RECTIFIED_WIDTH, STANDARD_RECTIFIED_HEIGHT


def create_synthetic_booklet_scene(
    bg_size=(1000, 1000),
    booklet_rect=((200, 150), (800, 150), (850, 850), (150, 800))
) -> np.ndarray:
    """
    Creates a synthetic scene with a dark desk background and a bright,
    perspective-skewed white examination booklet with sample text and border.
    """
    img = np.zeros((bg_size[1], bg_size[0], 3), dtype=np.uint8)
    img[:] = (35, 30, 25)  # Dark brown desk background

    # Draw white skewed booklet polygon
    pts = np.array(booklet_rect, dtype=np.int32)
    cv2.fillPoly(img, [pts], (245, 245, 245))
    cv2.polylines(img, [pts], isClosed=True, color=(10, 10, 10), thickness=3)

    # Draw inner table/header lines to simulate front page structure
    cv2.line(img, (pts[0] + (pts[3] - pts[0]) * 0.2).astype(int), (pts[1] + (pts[2] - pts[1]) * 0.2).astype(int), (50, 50, 50), 2)
    cv2.line(img, (pts[0] + (pts[3] - pts[0]) * 0.4).astype(int), (pts[1] + (pts[2] - pts[1]) * 0.4).astype(int), (50, 50, 50), 2)

    # Simulate an uneven lighting shadow gradient across the booklet
    shadow = np.linspace(0.6, 1.0, bg_size[0], dtype=np.float32)
    shadow_grid = np.tile(shadow, (bg_size[1], 1))
    for c in range(3):
        img[:, :, c] = np.clip(img[:, :, c].astype(np.float32) * shadow_grid, 0, 255).astype(np.uint8)

    return img


def test_order_points():
    """Verify points ordering to [TL, TR, BR, BL]."""
    unordered = np.array([[800, 150], [150, 800], [200, 150], [850, 850]], dtype="float32")
    ordered = order_points(unordered)

    assert np.allclose(ordered[0], [200, 150])  # Top-left
    assert np.allclose(ordered[1], [800, 150])  # Top-right
    assert np.allclose(ordered[2], [850, 850])  # Bottom-right
    assert np.allclose(ordered[3], [150, 800])  # Bottom-left


def test_four_point_warp_dimensions():
    """Verify perspective transform produces the requested dimensions."""
    scene = create_synthetic_booklet_scene()
    corners = np.array([[200, 150], [800, 150], [850, 850], [150, 800]], dtype="float32")

    warped, matrix = warp_four_point(scene, corners, target_width=400, target_height=600)
    assert warped.shape == (600, 400, 3)
    assert matrix.shape == (3, 3)


def test_document_boundary_detection():
    """Verify Canny + contour detection identifies corners in synthetic scene."""
    scene = create_synthetic_booklet_scene()
    detected_corners = detect_document_corners(scene)

    assert detected_corners is not None
    assert detected_corners.shape == (4, 2)

    ordered = order_points(detected_corners)
    # Check that corners are approximately near the true synthetic vertices (+- 20px)
    assert np.isclose(ordered[0][0], 200, atol=25)
    assert np.isclose(ordered[0][1], 150, atol=25)


def test_fallback_crop():
    """Verify fallback margin generation when corners cannot be detected."""
    blank_white = np.ones((500, 500, 3), dtype=np.uint8) * 255
    corners = detect_document_corners(blank_white)
    assert corners is None  # No document border in pure white

    fallback = fallback_center_crop_corners(blank_white, margin_percent=0.1)
    assert fallback.shape == (4, 2)
    assert np.allclose(fallback[0], [50, 50])
    assert np.allclose(fallback[2], [450, 450])


def test_illumination_and_binarization():
    """Verify shadow reduction and adaptive binarization."""
    scene = create_synthetic_booklet_scene()
    gray = cv2.cvtColor(scene, cv2.COLOR_BGR2GRAY)

    shadow_free = remove_shadows(gray, kernel_size=25)
    enhanced = enhance_contrast(shadow_free)
    binary = binarize_adaptive(enhanced)
    binary_inv = binarize_inverted(enhanced)

    assert shadow_free.shape == gray.shape
    assert enhanced.shape == gray.shape
    assert binary.shape == gray.shape
    # Check that binary image is strictly composed of 0 and 255
    unique_vals = set(np.unique(binary))
    assert unique_vals.issubset({0, 255})
    assert set(np.unique(binary_inv)).issubset({0, 255})


def test_quality_assessment():
    """Verify quality scoring flags sharp vs blurred images."""
    sharp_img = np.zeros((200, 200), dtype=np.uint8)
    # Draw sharp high-frequency checkerboard pattern
    sharp_img[::20, :] = 255
    sharp_img[:, ::20] = 255

    blurred_img = cv2.GaussianBlur(sharp_img, (31, 31), 0)

    sharp_metrics = assess_image_quality(sharp_img)
    blurred_metrics = assess_image_quality(blurred_img)

    assert sharp_metrics["sharpness"] > blurred_metrics["sharpness"]
    assert sharp_metrics["is_sharp"] is True
    assert blurred_metrics["is_sharp"] is False


def test_complete_preprocessing_pipeline():
    """Verify end-to-end PreprocessingPipeline execution."""
    pipeline = PreprocessingPipeline(target_width=800, target_height=1200)
    scene = create_synthetic_booklet_scene()

    result = pipeline.process(scene)

    assert result.rectified_color.shape == (1200, 800, 3)
    assert result.grayscale.shape == (1200, 800)
    assert result.binary_standard.shape == (1200, 800)
    assert result.binary_inverted.shape == (1200, 800)
    assert result.corners.shape == (4, 2)
    assert "sharpness" in result.quality_metrics
    assert "contrast" in result.quality_metrics
