import argparse
import json
import math
from pathlib import Path

import cv2
import numpy as np
import paddle
from paddleocr import PaddleOCR


RECOGNITION_MODELS = {
    "multi": "PP-OCRv6_small_rec",
    "ja": "PP-OCRv6_small_rec",
    "en": "en_PP-OCRv5_mobile_rec",
    "ko": "korean_PP-OCRv5_mobile_rec",
}
ROI_EDGE_RATIO = 0.075
ROI_EXPANSION_RATIO = 0.30
ROI_GUARD_X_RATIO = 0.10
ROI_GUARD_Y_RATIO = 0.05
MAX_HORIZONTAL_EXPANSION_PER_SIDE_RATIO = 0.50
MAX_ROI_RETRIES = 3


def parse_roi(value: str) -> tuple[int, int, int, int]:
    try:
        coordinates = tuple(int(part.strip()) for part in value.split(","))
    except ValueError as error:
        raise argparse.ArgumentTypeError("ROI must contain four integers") from error
    if len(coordinates) != 4 or coordinates[0] >= coordinates[2] or coordinates[1] >= coordinates[3]:
        raise argparse.ArgumentTypeError("ROI must be x1,y1,x2,y2 with x1<x2 and y1<y2")
    return coordinates


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run PaddleOCR on an image or video.")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--image", type=Path, help="Path to one image")
    source.add_argument("--video", type=Path, help="Path to one video")
    parser.add_argument("--output", type=Path, help="Path to save OCR results as JSON")
    parser.add_argument(
        "--lang", choices=RECOGNITION_MODELS, default="multi", help="OCR language"
    )
    parser.add_argument("--roi", type=parse_roi, help="Base ROI as x1,y1,x2,y2")
    parser.add_argument(
        "--interval", type=float, default=0.5, help="Video sampling interval in seconds"
    )
    parser.add_argument("--start", type=float, help="Video start time in seconds")
    parser.add_argument("--end", type=float, help="Video end time in seconds")
    return parser.parse_args()


def load_ocr(lang: str = "multi") -> PaddleOCR:
    cuda_available = paddle.is_compiled_with_cuda()
    device = "gpu:0" if cuda_available else "cpu"
    paddle.device.set_device(device)

    print(f"Paddle version: {paddle.__version__}")
    print(f"CUDA: {cuda_available}")
    print(f"Device: {paddle.device.get_device()}")

    ocr = PaddleOCR(
        text_detection_model_name="PP-OCRv6_small_det",
        text_recognition_model_name=RECOGNITION_MODELS[lang],
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        device=device,
    )
    print("Model load: success")
    return ocr


def run_ocr(ocr: PaddleOCR, image_source) -> list[dict]:
    source = str(image_source) if isinstance(image_source, Path) else image_source
    results = ocr.predict(source)
    output = []

    for result in results:
        data = result.json["res"]
        for text, confidence, bbox in zip(
            data["rec_texts"], data["rec_scores"], data["rec_polys"]
        ):
            output.append(
                {
                    "text": str(text),
                    "confidence": float(confidence),
                    "bbox": bbox.tolist() if hasattr(bbox, "tolist") else bbox,
                }
            )

    return output


def validate_roi(
    roi: tuple[int, int, int, int], frame_width: int, frame_height: int
) -> tuple[int, int, int, int]:
    x1, y1, x2, y2 = roi
    if x1 < 0 or y1 < 0 or x2 > frame_width or y2 > frame_height:
        raise ValueError(
            f"ROI {list(roi)} is outside frame {frame_width}x{frame_height}"
        )
    return roi


def guarded_roi(
    base_roi: tuple[int, int, int, int], frame_width: int, frame_height: int
) -> tuple[int, int, int, int]:
    x1, y1, x2, y2 = base_roi
    width, height = x2 - x1, y2 - y1
    return (
        max(0, x1 - round(width * ROI_GUARD_X_RATIO)),
        max(0, y1 - round(height * ROI_GUARD_Y_RATIO)),
        min(frame_width, x2 + round(width * ROI_GUARD_X_RATIO)),
        min(frame_height, y2 + round(height * ROI_GUARD_Y_RATIO)),
    )


def adaptive_roi_bounds(
    base_roi: tuple[int, int, int, int], frame_width: int, frame_height: int
) -> tuple[int, int, int, int]:
    x1, _, x2, _ = base_roi
    guarded = guarded_roi(base_roi, frame_width, frame_height)
    horizontal_limit = round(
        (x2 - x1) * MAX_HORIZONTAL_EXPANSION_PER_SIDE_RATIO
    )
    return (
        max(0, x1 - horizontal_limit),
        guarded[1],
        min(frame_width, x2 + horizontal_limit),
        guarded[3],
    )


def bbox_bounds(bbox: list) -> tuple[float, float, float, float]:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        return tuple(float(value) for value in bbox)
    xs = [float(point[0]) for point in bbox]
    ys = [float(point[1]) for point in bbox]
    return min(xs), min(ys), max(xs), max(ys)


def touched_edges(detections: list[dict], roi_width: int, roi_height: int) -> tuple[bool, bool, bool, bool]:
    left = right = top = bottom = False
    margin_x = roi_width * ROI_EDGE_RATIO
    margin_y = roi_height * ROI_EDGE_RATIO
    for detection in detections:
        x1, y1, x2, y2 = bbox_bounds(detection["bbox"])
        left = left or x1 <= margin_x
        right = right or x2 >= roi_width - margin_x
        top = top or y1 <= margin_y
        bottom = bottom or y2 >= roi_height - margin_y
    return left, right, top, bottom


def expand_roi(
    roi: tuple[int, int, int, int],
    edges: tuple[bool, bool, bool, bool],
    frame_width: int,
    frame_height: int,
    maximum_bounds: tuple[int, int, int, int] | None = None,
) -> tuple[int, int, int, int]:
    x1, y1, x2, y2 = roi
    left, right, _, _ = edges
    bound_x1, bound_y1, bound_x2, bound_y2 = maximum_bounds or (
        0,
        0,
        frame_width,
        frame_height,
    )
    expand_x = max(1, round((x2 - x1) * ROI_EXPANSION_RATIO))
    return (
        max(bound_x1, x1 - expand_x) if left else x1,
        max(bound_y1, y1),
        min(bound_x2, x2 + expand_x) if right else x2,
        min(bound_y2, y2),
    )


def restore_bbox(bbox: list, offset_x: int, offset_y: int) -> list:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        return [
            bbox[0] + offset_x,
            bbox[1] + offset_y,
            bbox[2] + offset_x,
            bbox[3] + offset_y,
        ]
    return [[point[0] + offset_x, point[1] + offset_y] for point in bbox]


def run_adaptive_roi_ocr(
    ocr: PaddleOCR,
    frame,
    base_roi: tuple[int, int, int, int],
    current_roi: tuple[int, int, int, int] | None = None,
) -> tuple[list[dict], tuple[int, int, int, int], int]:
    frame_height, frame_width = frame.shape[:2]
    base_roi = validate_roi(base_roi, frame_width, frame_height)
    current_roi = current_roi or guarded_roi(base_roi, frame_width, frame_height)
    maximum_bounds = adaptive_roi_bounds(base_roi, frame_width, frame_height)
    retry_count = 0

    while True:
        x1, y1, x2, y2 = current_roi
        detections = run_ocr(ocr, frame[y1:y2, x1:x2])
        edges = touched_edges(detections, x2 - x1, y2 - y1)
        expanded_roi = expand_roi(
            current_roi, edges, frame_width, frame_height, maximum_bounds
        )
        if not any(edges) or expanded_roi == current_roi or retry_count >= MAX_ROI_RETRIES:
            break
        current_roi = expanded_roi
        retry_count += 1

    metadata = {
        "base_roi": list(base_roi),
        "final_roi": list(current_roi),
        "retry_count": retry_count,
    }
    for detection in detections:
        detection["bbox"] = restore_bbox(detection["bbox"], current_roi[0], current_roi[1])
        detection["roi"] = metadata
    return detections, current_roi, retry_count


def run_video_ocr(
    ocr: PaddleOCR,
    video_path: Path,
    interval: float,
    base_roi: tuple[int, int, int, int] | None = None,
    start_sec: float = 0.0,
    end_sec: float | None = None,
) -> list[dict]:
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        raise RuntimeError(f"Could not open video: {video_path}")

    fps = capture.get(cv2.CAP_PROP_FPS)
    if fps <= 0:
        capture.release()
        raise RuntimeError(f"Could not read video FPS: {video_path}")

    frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
    frame_step = max(1, round(fps * interval))
    start_frame = max(0, math.ceil(start_sec * fps - 1e-9))
    end_frame = frame_count
    if end_sec is not None:
        end_frame = min(frame_count, math.ceil(end_sec * fps - 1e-9))
    total_samples = max(0, (end_frame - start_frame + frame_step - 1) // frame_step)
    output = []
    frame_index = start_frame
    sampled_count = 0
    current_roi = None

    if not capture.set(cv2.CAP_PROP_POS_FRAMES, start_frame):
        capture.release()
        raise RuntimeError(f"Could not seek video to {start_sec} seconds: {video_path}")

    if base_roi is not None:
        frame_width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
        frame_height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
        validate_roi(base_roi, frame_width, frame_height)

    try:
        while frame_index < end_frame:
            success, frame = capture.read()
            if not success:
                break

            if (frame_index - start_frame) % frame_step == 0:
                timestamp = round(frame_index / fps, 6)
                if base_roi is None:
                    frame_results = run_ocr(ocr, frame)
                else:
                    frame_results, current_roi, _ = run_adaptive_roi_ocr(
                        ocr, frame, base_roi, current_roi
                    )
                for item in frame_results:
                    output.append({"timestamp": timestamp, **item})

                sampled_count += 1
                if sampled_count % 10 == 0:
                    print(f"Processed: {sampled_count}/{total_samples}")

            frame_index += 1
    finally:
        capture.release()

    return output


def main() -> None:
    args = parse_args()
    if args.interval <= 0:
        raise ValueError("--interval must be greater than 0")
    if args.start is not None and args.start < 0:
        raise ValueError("--start must be greater than or equal to 0")
    if args.end is not None and args.end <= (args.start or 0.0):
        raise ValueError("--end must be greater than --start")
    if args.image and (args.start is not None or args.end is not None):
        raise ValueError("--start and --end are only supported with --video")

    input_path = (args.image or args.video).expanduser().resolve()
    if not input_path.is_file():
        raise FileNotFoundError(f"Input not found: {input_path}")

    ocr = load_ocr(args.lang)
    if args.image:
        if args.roi is None:
            output = run_ocr(ocr, input_path)
        else:
            encoded = np.fromfile(str(input_path), dtype=np.uint8)
            image = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
            if image is None:
                raise RuntimeError(f"Could not read image: {input_path}")
            output, _, _ = run_adaptive_roi_ocr(ocr, image, args.roi)
    else:
        output = run_video_ocr(
            ocr,
            input_path,
            args.interval,
            args.roi,
            start_sec=args.start or 0.0,
            end_sec=args.end,
        )
    if args.output:
        output_path = args.output.expanduser().resolve()
        output_path.write_text(
            json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    print(json.dumps(output, ensure_ascii=False))


if __name__ == "__main__":
    main()
