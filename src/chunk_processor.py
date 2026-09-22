import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import cv2


DEFAULT_CHUNK_SECONDS = 30.0
DEFAULT_MODEL = "tencent/Hy-MT2-1.8B"


class StageError(RuntimeError):
    pass


def nonnegative_float(value: str) -> float:
    number = float(value)
    if number < 0:
        raise argparse.ArgumentTypeError("must be greater than or equal to 0")
    return number


def positive_float(value: str) -> float:
    number = float(value)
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
    parser = argparse.ArgumentParser(
        description="Process one video time chunk through OCR, tracking, grouping, and translation."
    )
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--start", required=True, type=nonnegative_float)
    parser.add_argument("--end", type=positive_float)
    parser.add_argument("--roi", type=parse_roi)
    parser.add_argument(
        "--ocr-lang", choices=("multi", "ja", "en", "ko"), default="multi"
    )
    parser.add_argument("--source-lang", default="auto")
    parser.add_argument("--target-lang", default="ko")
    parser.add_argument("--ocr-interval", type=positive_float, default=0.5)
    parser.add_argument("--max-gap", type=positive_float, default=1.0)
    parser.add_argument("--provider", choices=("local_hymt",), default="local_hymt")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--translation-python", type=Path)
    parser.add_argument("--force", action="store_true")
    return parser.parse_args()


def video_duration(video_path: Path) -> float:
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        raise RuntimeError(f"Could not open video: {video_path}")
    try:
        fps = capture.get(cv2.CAP_PROP_FPS)
        frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
    finally:
        capture.release()
    if fps <= 0 or frame_count <= 0:
        raise RuntimeError(f"Could not read video duration: {video_path}")
    return frame_count / fps


def time_slug(seconds: float) -> str:
    if float(seconds).is_integer():
        return f"{int(seconds):06d}"
    return f"{seconds:010.3f}".rstrip("0").rstrip(".").replace(".", "p")


def default_translation_python(project_dir: Path) -> Path:
    if os.name == "nt":
        return project_dir / ".venv-translate" / "Scripts" / "python.exe"
    return project_dir / ".venv-translate" / "bin" / "python"


def config_fingerprint(config: dict) -> str:
    encoded = json.dumps(
        config, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def write_meta(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def run_stage(name: str, command: list[str]) -> None:
    print(f"[START] {name}")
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
        detail = completed.stderr.strip()
        raise StageError(
            f"{name} failed with exit code {completed.returncode}"
            + (f": {detail}" if detail else "")
        )
    print(f"[DONE] {name}")


def build_config(
    args: argparse.Namespace,
    video_path: Path,
    start: float,
    end: float,
) -> dict:
    stat = video_path.stat()
    return {
        "video": str(video_path),
        "video_size": stat.st_size,
        "video_mtime_ns": stat.st_mtime_ns,
        "start": start,
        "end": end,
        "roi": list(args.roi) if args.roi else None,
        "ocr_lang": args.ocr_lang,
        "ocr_interval": args.ocr_interval,
        "max_gap": args.max_gap,
        "source_lang": args.source_lang,
        "target_lang": args.target_lang,
        "provider": args.provider,
        "model": args.model,
    }


def process_chunk(args: argparse.Namespace) -> Path:
    video_path = args.video.expanduser().resolve()
    if not video_path.is_file():
        raise FileNotFoundError(f"Video not found: {video_path}")

    duration = video_duration(video_path)
    requested_end = args.end if args.end is not None else args.start + DEFAULT_CHUNK_SECONDS
    if requested_end <= args.start:
        raise ValueError("--end must be greater than --start")
    if args.start >= duration:
        raise ValueError(f"--start must be before video end ({duration:.3f})")
    actual_end = min(requested_end, duration)

    output_dir = args.output_dir.expanduser().resolve()
    chunk_id = f"chunk_{time_slug(args.start)}_{time_slug(actual_end)}"
    chunk_dir = output_dir / "chunks" / chunk_id
    chunk_dir.mkdir(parents=True, exist_ok=True)
    paths = {
        "ocr": chunk_dir / "ocr.json",
        "tracks": chunk_dir / "tracks.json",
        "groups": chunk_dir / "subtitle_groups.json",
        "translated": chunk_dir / "translated_groups.json",
        "meta": chunk_dir / "chunk_meta.json",
    }

    config = build_config(args, video_path, args.start, actual_end)
    fingerprint = config_fingerprint(config)
    if not args.force and paths["meta"].is_file() and paths["translated"].is_file():
        existing = json.loads(paths["meta"].read_text(encoding="utf-8"))
        if existing.get("status") == "complete" and existing.get("fingerprint") == fingerprint:
            print(f"[CACHE HIT] {chunk_id}")
            print(f"Translated groups: {paths['translated']}")
            return paths["translated"]

    meta = {
        **config,
        "chunk_id": chunk_id,
        "requested_end": requested_end,
        "status": "processing",
        "fingerprint": fingerprint,
    }
    write_meta(paths["meta"], meta)

    source_dir = Path(__file__).resolve().parent
    project_dir = source_dir.parent
    translation_python = (
        args.translation_python.expanduser().resolve()
        if args.translation_python
        else default_translation_python(project_dir)
    )
    if not translation_python.is_file():
        error = FileNotFoundError(f"Translation Python not found: {translation_python}")
        meta["status"] = "failed"
        meta["error"] = {"type": type(error).__name__, "message": str(error)}
        write_meta(paths["meta"], meta)
        raise error

    ocr_command = [
        sys.executable,
        str(source_dir / "ocr_worker.py"),
        "--video",
        str(video_path),
        "--interval",
        str(args.ocr_interval),
        "--lang",
        args.ocr_lang,
        "--start",
        str(args.start),
        "--end",
        str(actual_end),
        "--output",
        str(paths["ocr"]),
    ]
    if args.roi:
        ocr_command.extend(("--roi", ",".join(str(value) for value in args.roi)))

    stages = [
        ("OCR", ocr_command),
        (
            "Tracking",
            [
                sys.executable,
                str(source_dir / "text_tracker.py"),
                "--input",
                str(paths["ocr"]),
                "--max-gap",
                str(args.max_gap),
                "--output",
                str(paths["tracks"]),
            ],
        ),
        (
            "Multiline grouping",
            [
                sys.executable,
                str(source_dir / "multiline_grouper.py"),
                "--tracks",
                str(paths["tracks"]),
                "--output",
                str(paths["groups"]),
            ],
        ),
        (
            "Translation",
            [
                str(translation_python),
                str(source_dir / "translation_worker.py"),
                "--tracks",
                str(paths["groups"]),
                "--input-type",
                "groups",
                "--output",
                str(paths["translated"]),
                "--provider",
                args.provider,
                "--model",
                args.model,
                "--source-lang",
                args.source_lang,
                "--target-lang",
                args.target_lang,
            ],
        ),
    ]

    try:
        for name, command in stages:
            run_stage(name, command)
    except Exception as error:
        meta["status"] = "failed"
        meta["error"] = {"type": type(error).__name__, "message": str(error)}
        write_meta(paths["meta"], meta)
        raise

    meta["status"] = "complete"
    write_meta(paths["meta"], meta)
    print(f"[COMPLETE] {chunk_id}")
    print(f"Translated groups: {paths['translated']}")
    return paths["translated"]


def main() -> None:
    args = parse_args()
    process_chunk(args)


if __name__ == "__main__":
    main()
