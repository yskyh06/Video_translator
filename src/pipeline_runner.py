import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

import cv2


def positive_float(value: str) -> float:
    number = float(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be greater than 0")
    return number


def positive_int(value: str) -> int:
    number = int(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be greater than 0")
    return number


def parse_roi(value: str) -> tuple[int, int, int, int]:
    try:
        roi = tuple(int(part.strip()) for part in value.split(","))
    except ValueError as error:
        raise argparse.ArgumentTypeError("ROI must contain four integers") from error
    if len(roi) != 4 or roi[0] >= roi[2] or roi[1] >= roi[3]:
        raise argparse.ArgumentTypeError("ROI must be x1,y1,x2,y2 with x1<x2 and y1<y2")
    return roi


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run the subtitle detection pipeline.")
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--ocr-interval", type=positive_float, default=0.5)
    parser.add_argument(
        "--ocr-lang", choices=("multi", "ja", "en", "ko"), default="multi"
    )
    parser.add_argument("--motion-interval", type=positive_float, default=0.25)
    parser.add_argument("--max-gap", type=positive_float, default=1.0)
    parser.add_argument("--suggest-roi", action="store_true")
    roi_selection = parser.add_mutually_exclusive_group()
    roi_selection.add_argument("--roi-id", type=positive_int)
    roi_selection.add_argument("--roi", type=parse_roi)
    parser.add_argument("--roi-suggestions", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--resume", action="store_true")
    mode.add_argument("--force", action="store_true")
    return parser.parse_args()


def read_frame_size(video_path: Path) -> tuple[int, int]:
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        raise RuntimeError(f"Could not open video: {video_path}")
    try:
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    finally:
        capture.release()
    if width <= 0 or height <= 0:
        raise RuntimeError(f"Could not read video frame size: {video_path}")
    return width, height


def read_preview_frame(video_path: Path):
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        raise RuntimeError(f"Could not open video: {video_path}")
    try:
        success, frame = capture.read()
    finally:
        capture.release()
    if not success:
        raise RuntimeError(f"Could not read preview frame: {video_path}")
    return frame


def save_jpeg(path: Path, image) -> None:
    success, encoded = cv2.imencode(".jpg", image)
    if not success:
        raise RuntimeError(f"Could not encode preview: {path}")
    encoded.tofile(str(path))


def validate_roi(
    roi: tuple[int, int, int, int], frame_width: int, frame_height: int
) -> tuple[int, int, int, int]:
    if roi[0] < 0 or roi[1] < 0 or roi[2] > frame_width or roi[3] > frame_height:
        raise ValueError(f"ROI {list(roi)} is outside frame {frame_width}x{frame_height}")
    return roi


def save_roi_previews(video_path: Path, output_dir: Path, roi: tuple[int, int, int, int]) -> None:
    frame = read_preview_frame(video_path)
    x1, y1, x2, y2 = roi
    save_jpeg(output_dir / "roi_preview.jpg", frame[y1:y2, x1:x2])
    full_preview = frame.copy()
    cv2.rectangle(full_preview, (x1, y1), (x2, y2), (0, 255, 0), 3)
    save_jpeg(output_dir / "roi_preview_full.jpg", full_preview)


def save_expanded_preview(
    video_path: Path,
    output_dir: Path,
    ocr_result_path: Path,
    base_roi: tuple[int, int, int, int],
) -> None:
    detections = json.loads(ocr_result_path.read_text(encoding="utf-8"))
    final_rois = [
        tuple(detection["roi"]["final_roi"])
        for detection in detections
        if detection.get("roi", {}).get("final_roi")
    ]
    if not final_rois:
        return
    final_roi = max(
        final_rois, key=lambda roi: (roi[2] - roi[0]) * (roi[3] - roi[1])
    )
    if final_roi == base_roi:
        return
    frame = read_preview_frame(video_path)
    cv2.rectangle(
        frame,
        (final_roi[0], final_roi[1]),
        (final_roi[2], final_roi[3]),
        (0, 165, 255),
        3,
    )
    save_jpeg(output_dir / "roi_preview_expanded.jpg", frame)


def load_selected_roi(path: Path, roi_id: int) -> tuple[int, int, int, int]:
    data = json.loads(path.read_text(encoding="utf-8"))
    for suggestion in data.get("suggestions", []):
        if int(suggestion["id"]) == roi_id:
            return tuple(int(value) for value in suggestion["bbox"])
    raise ValueError(f"ROI id {roi_id} not found in {path}")


def run_stage(
    number: int,
    total: int,
    name: str,
    command: list[str],
    result_path: Path,
    resume: bool,
) -> None:
    if resume and result_path.is_file():
        print(f"[SKIP] {number}/{total} {name}: {result_path}")
        return

    print(f"[START] {number}/{total} {name}")
    environment = os.environ.copy()
    environment["PYTHONUTF8"] = "1"
    completed = subprocess.run(
        command,
        shell=False,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=environment,
    )
    if completed.returncode != 0:
        print(f"[FAILED] {number}/{total} {name} (exit code {completed.returncode})")
        if completed.stderr:
            print(completed.stderr.rstrip())
        raise SystemExit(completed.returncode or 1)
    if not result_path.is_file():
        print(f"[FAILED] {number}/{total} {name}: result file was not created")
        raise SystemExit(1)
    print(f"[DONE] {number}/{total} {name}: {result_path}")


def ocr_stage(
    python: str,
    source_dir: Path,
    video_path: Path,
    output_path: Path,
    interval: float,
    language: str,
    roi: tuple[int, int, int, int] | None = None,
) -> tuple[str, list[str], Path]:
    command = [
        python,
        str(source_dir / "ocr_worker.py"),
        "--video",
        str(video_path),
        "--interval",
        str(interval),
        "--lang",
        language,
        "--output",
        str(output_path),
    ]
    if roi is not None:
        command.extend(("--roi", ",".join(str(value) for value in roi)))
    return "Video OCR", command, output_path


def tracking_stage(
    python: str, source_dir: Path, input_path: Path, output_path: Path, max_gap: float
) -> tuple[str, list[str], Path]:
    return (
        "Text tracking",
        [
            python,
            str(source_dir / "text_tracker.py"),
            "--input",
            str(input_path),
            "--max-gap",
            str(max_gap),
            "--output",
            str(output_path),
        ],
        output_path,
    )


def analysis_stages(
    python: str,
    source_dir: Path,
    video_path: Path,
    tracks_path: Path,
    motion_path: Path,
    scores_path: Path,
    classified_path: Path,
    profiles_path: Path,
    final_path: Path,
    motion_interval: float,
    frame_width: int,
    frame_height: int,
) -> list[tuple[str, list[str], Path]]:
    dimensions = [
        "--frame-width",
        str(frame_width),
        "--frame-height",
        str(frame_height),
    ]
    return [
        (
            "Scene motion",
            [
                python,
                str(source_dir / "scene_motion.py"),
                "--video",
                str(video_path),
                "--motion-interval",
                str(motion_interval),
                "--output",
                str(motion_path),
            ],
            motion_path,
        ),
        (
            "Motion score",
            [
                python,
                str(source_dir / "motion_score.py"),
                "--tracks",
                str(tracks_path),
                "--motion",
                str(motion_path),
                "--output",
                str(scores_path),
            ],
            scores_path,
        ),
        (
            "Subtitle classification",
            [
                python,
                str(source_dir / "subtitle_classifier.py"),
                "--tracks",
                str(tracks_path),
                "--motion-scores",
                str(scores_path),
                *dimensions,
                "--output",
                str(classified_path),
            ],
            classified_path,
        ),
        (
            "Subtitle profile",
            [
                python,
                str(source_dir / "subtitle_profile.py"),
                "--tracks",
                str(tracks_path),
                "--classified",
                str(classified_path),
                *dimensions,
                "--output",
                str(profiles_path),
            ],
            profiles_path,
        ),
        (
            "Profile-assisted classification",
            [
                python,
                str(source_dir / "subtitle_classifier.py"),
                "--tracks",
                str(tracks_path),
                "--motion-scores",
                str(scores_path),
                "--profile-results",
                str(profiles_path),
                *dimensions,
                "--output",
                str(final_path),
            ],
            final_path,
        ),
    ]


def main() -> None:
    args = parse_args()
    if args.suggest_roi and (args.roi_id is not None or args.roi is not None):
        raise ValueError("--suggest-roi cannot be combined with --roi-id or --roi")

    video_path = args.video.expanduser().resolve()
    if not video_path.is_file():
        raise FileNotFoundError(f"Video not found: {video_path}")
    output_dir = args.output_dir.expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    frame_width, frame_height = read_frame_size(video_path)
    source_dir = Path(__file__).resolve().parent
    python = sys.executable

    full_outputs = {
        "ocr": output_dir / "ocr_results.json",
        "tracks": output_dir / "tracks.json",
        "motion": output_dir / "motion.json",
        "scores": output_dir / "scores.json",
        "classified": output_dir / "classified.json",
        "profiles": output_dir / "profile_results.json",
        "final": output_dir / "classified_profiled.json",
        "suggestions": output_dir / "roi_suggestions.json",
    }
    roi_outputs = {
        "ocr": output_dir / "ocr_results_roi.json",
        "tracks": output_dir / "tracks_roi.json",
        "scores": output_dir / "scores_roi.json",
        "classified": output_dir / "classified_roi.json",
        "profiles": output_dir / "profile_results_roi.json",
        "final": output_dir / "classified_profiled_roi.json",
    }

    selected_roi = args.roi
    if args.roi_id is not None:
        suggestions_path = (
            args.roi_suggestions.expanduser().resolve()
            if args.roi_suggestions
            else full_outputs["suggestions"]
        )
        if not suggestions_path.is_file():
            raise FileNotFoundError(f"ROI suggestions not found: {suggestions_path}")
        selected_roi = load_selected_roi(suggestions_path, args.roi_id)
    if selected_roi is not None:
        selected_roi = validate_roi(selected_roi, frame_width, frame_height)

    if args.suggest_roi:
        stages = [
            ocr_stage(
                python,
                source_dir,
                video_path,
                full_outputs["ocr"],
                args.ocr_interval,
                args.ocr_lang,
            ),
            tracking_stage(
                python,
                source_dir,
                full_outputs["ocr"],
                full_outputs["tracks"],
                args.max_gap,
            ),
            (
                "ROI suggestion",
                [
                    python,
                    str(source_dir / "roi_suggester.py"),
                    "--tracks",
                    str(full_outputs["tracks"]),
                    "--frame-width",
                    str(frame_width),
                    "--frame-height",
                    str(frame_height),
                    "--output",
                    str(full_outputs["suggestions"]),
                ],
                full_outputs["suggestions"],
            ),
        ]
        final_path = full_outputs["suggestions"]
    elif selected_roi is not None:
        save_roi_previews(video_path, output_dir, selected_roi)
        stages = [
            ocr_stage(
                python,
                source_dir,
                video_path,
                roi_outputs["ocr"],
                args.ocr_interval,
                args.ocr_lang,
                selected_roi,
            ),
            tracking_stage(
                python,
                source_dir,
                roi_outputs["ocr"],
                roi_outputs["tracks"],
                args.max_gap,
            ),
            *analysis_stages(
                python,
                source_dir,
                video_path,
                roi_outputs["tracks"],
                full_outputs["motion"],
                roi_outputs["scores"],
                roi_outputs["classified"],
                roi_outputs["profiles"],
                roi_outputs["final"],
                args.motion_interval,
                frame_width,
                frame_height,
            ),
        ]
        final_path = roi_outputs["final"]
    else:
        stages = [
            ocr_stage(
                python,
                source_dir,
                video_path,
                full_outputs["ocr"],
                args.ocr_interval,
                args.ocr_lang,
            ),
            tracking_stage(
                python,
                source_dir,
                full_outputs["ocr"],
                full_outputs["tracks"],
                args.max_gap,
            ),
            *analysis_stages(
                python,
                source_dir,
                video_path,
                full_outputs["tracks"],
                full_outputs["motion"],
                full_outputs["scores"],
                full_outputs["classified"],
                full_outputs["profiles"],
                full_outputs["final"],
                args.motion_interval,
                frame_width,
                frame_height,
            ),
        ]
        final_path = full_outputs["final"]

    if not args.resume and not args.force:
        existing = [result_path for _, _, result_path in stages if result_path.exists()]
        if existing:
            raise FileExistsError(
                f"Output already exists: {existing[0]} (use --resume or --force)"
            )

    total = len(stages)
    for number, (name, command, result_path) in enumerate(stages, start=1):
        run_stage(number, total, name, command, result_path, args.resume)

    if args.suggest_roi:
        suggestions = json.loads(final_path.read_text(encoding="utf-8"))["suggestions"]
        for suggestion in suggestions:
            print(
                f'ROI {suggestion["id"]}: {suggestion["bbox"]} '
                f'score={suggestion["score"]:.3f}'
            )
        print(f"ROI suggestions: {final_path}")
        return
    if selected_roi is not None:
        save_expanded_preview(video_path, output_dir, roi_outputs["ocr"], selected_roi)
    print(f"Final result: {final_path}")


if __name__ == "__main__":
    main()
