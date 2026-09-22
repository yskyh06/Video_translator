import argparse
import json
import math
import os
import subprocess
import sys
import threading
from dataclasses import dataclass
from pathlib import Path

from chunk_processor import (
    DEFAULT_CHUNK_SECONDS,
    DEFAULT_MODEL,
    build_config,
    config_fingerprint,
    time_slug,
    video_duration,
)


HIGH = "HIGH"
LOW = "LOW"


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
        description="Schedule current and prefetched video chunks from playback times."
    )
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--roi", type=parse_roi)
    parser.add_argument(
        "--ocr-lang", choices=("multi", "ja", "en", "ko"), default="multi"
    )
    parser.add_argument("--source-lang", default="auto")
    parser.add_argument("--target-lang", default="ko")
    parser.add_argument("--chunk-size", type=positive_float, default=DEFAULT_CHUNK_SECONDS)
    parser.add_argument("--ocr-interval", type=positive_float, default=0.5)
    parser.add_argument("--max-gap", type=positive_float, default=1.0)
    parser.add_argument("--provider", choices=("local_hymt",), default="local_hymt")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--translation-python", type=Path)
    parser.add_argument("--force", action="store_true")
    return parser.parse_args()


@dataclass(frozen=True)
class Chunk:
    start: float
    end: float

    @property
    def chunk_id(self) -> str:
        return f"chunk_{time_slug(self.start)}_{time_slug(self.end)}"


@dataclass(frozen=True)
class ChunkTask:
    chunk: Chunk
    priority: str


class ChunkScheduler:
    def __init__(self, args: argparse.Namespace, autostart: bool = True) -> None:
        self.args = args
        self.video_path = args.video.expanduser().resolve()
        if not self.video_path.is_file():
            raise FileNotFoundError(f"Video not found: {self.video_path}")
        self.output_dir = args.output_dir.expanduser().resolve()
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.duration = video_duration(self.video_path)
        self.source_dir = Path(__file__).resolve().parent

        self.current_time: float | None = None
        self.active_chunk: Chunk | None = None
        self.queued_chunks: list[ChunkTask] = []
        self.completed_chunks: set[Chunk] = set()
        self.processing_chunk: Chunk | None = None
        self.failed_chunks: set[Chunk] = set()

        self._condition = threading.Condition()
        self._stopping = False
        self._worker: threading.Thread | None = None
        if autostart:
            self._worker = threading.Thread(target=self._worker_loop, daemon=False)
            self._worker.start()

    def chunk_for_time(self, current_time: float) -> Chunk:
        if current_time < 0:
            raise ValueError("current time must be greater than or equal to 0")
        if self.duration <= 0:
            raise ValueError("video duration must be greater than 0")
        bounded_time = min(current_time, math.nextafter(self.duration, 0.0))
        start = math.floor(bounded_time / self.args.chunk_size) * self.args.chunk_size
        return Chunk(start, min(start + self.args.chunk_size, self.duration))

    def next_chunk(self, chunk: Chunk) -> Chunk | None:
        if chunk.end >= self.duration:
            return None
        return Chunk(chunk.end, min(chunk.end + self.args.chunk_size, self.duration))

    def _chunk_dir(self, chunk: Chunk) -> Path:
        return self.output_dir / "chunks" / chunk.chunk_id

    def _processor_args(self, chunk: Chunk) -> argparse.Namespace:
        return argparse.Namespace(
            roi=self.args.roi,
            ocr_lang=self.args.ocr_lang,
            ocr_interval=self.args.ocr_interval,
            max_gap=self.args.max_gap,
            source_lang=self.args.source_lang,
            target_lang=self.args.target_lang,
            provider=self.args.provider,
            model=self.args.model,
        )

    def _cache_result(self, chunk: Chunk, respect_force: bool = True) -> Path | None:
        if respect_force and self.args.force:
            return None
        chunk_dir = self._chunk_dir(chunk)
        meta_path = chunk_dir / "chunk_meta.json"
        translated_path = chunk_dir / "translated_groups.json"
        if not meta_path.is_file() or not translated_path.is_file():
            return None
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        config = build_config(
            self._processor_args(chunk), self.video_path, chunk.start, chunk.end
        )
        if (
            meta.get("status") == "complete"
            and meta.get("fingerprint") == config_fingerprint(config)
        ):
            return translated_path
        return None

    def _enqueue(self, chunk: Chunk, priority: str) -> None:
        cached = self._cache_result(chunk)
        if cached is not None:
            self.completed_chunks.add(chunk)
            self.failed_chunks.discard(chunk)
            print(f"[CACHE HIT] {priority} {chunk.chunk_id}: {cached}")
            return
        if chunk == self.processing_chunk or chunk in self.completed_chunks:
            return
        if any(task.chunk == chunk for task in self.queued_chunks):
            return
        task = ChunkTask(chunk, priority)
        if priority == HIGH:
            low_index = next(
                (index for index, queued in enumerate(self.queued_chunks) if queued.priority == LOW),
                len(self.queued_chunks),
            )
            self.queued_chunks.insert(low_index, task)
        else:
            self.queued_chunks.append(task)
        print(f"[QUEUE] {priority} {chunk.chunk_id}")

    def set_current_time(self, current_time: float) -> None:
        chunk = self.chunk_for_time(current_time)
        prefetch = self.next_chunk(chunk)
        with self._condition:
            self.current_time = current_time
            self.active_chunk = chunk
            self.queued_chunks.clear()
            self._enqueue(chunk, HIGH)
            if prefetch is not None:
                self._enqueue(prefetch, LOW)
            self._condition.notify_all()

    def _command(self, chunk: Chunk) -> list[str]:
        command = [
            sys.executable,
            str(self.source_dir / "chunk_processor.py"),
            "--video",
            str(self.video_path),
            "--output-dir",
            str(self.output_dir),
            "--start",
            str(chunk.start),
            "--end",
            str(chunk.end),
            "--ocr-lang",
            self.args.ocr_lang,
            "--source-lang",
            self.args.source_lang,
            "--target-lang",
            self.args.target_lang,
            "--ocr-interval",
            str(self.args.ocr_interval),
            "--max-gap",
            str(self.args.max_gap),
            "--provider",
            self.args.provider,
            "--model",
            self.args.model,
        ]
        if self.args.roi is not None:
            command.extend(("--roi", ",".join(str(value) for value in self.args.roi)))
        if self.args.translation_python is not None:
            command.extend(("--translation-python", str(self.args.translation_python)))
        if self.args.force:
            command.append("--force")
        return command

    def _process(self, task: ChunkTask) -> bool:
        print(f"[START] {task.priority} {task.chunk.chunk_id}")
        environment = os.environ.copy()
        environment["PYTHONUTF8"] = "1"
        completed = subprocess.run(
            self._command(task.chunk),
            shell=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=environment,
        )
        if completed.returncode != 0:
            print(
                f"[FAILED] {task.chunk.chunk_id}: "
                f"chunk_processor exited with {completed.returncode}",
                file=sys.stderr,
            )
            if completed.stderr:
                print(completed.stderr.rstrip(), file=sys.stderr)
            return False
        print(f"[DONE] {task.priority} {task.chunk.chunk_id}")
        return True

    def process_next(self) -> bool:
        with self._condition:
            if not self.queued_chunks:
                return False
            task = self.queued_chunks.pop(0)
            self.processing_chunk = task.chunk
        try:
            success = self._process(task)
        except Exception as error:
            print(
                f"[FAILED] {task.chunk.chunk_id}: "
                f"{type(error).__name__}: {error}",
                file=sys.stderr,
            )
            success = False
        with self._condition:
            if success:
                self.completed_chunks.add(task.chunk)
                self.failed_chunks.discard(task.chunk)
            else:
                self.failed_chunks.add(task.chunk)
            self.processing_chunk = None
            self._condition.notify_all()
        return True

    def _worker_loop(self) -> None:
        while True:
            with self._condition:
                self._condition.wait_for(lambda: self.queued_chunks or self._stopping)
                if self._stopping and not self.queued_chunks:
                    return
            self.process_next()

    def wait_until_idle(self) -> None:
        with self._condition:
            self._condition.wait_for(
                lambda: not self.queued_chunks and self.processing_chunk is None
            )

    def close(self) -> None:
        self.wait_until_idle()
        with self._condition:
            self._stopping = True
            self._condition.notify_all()
        if self._worker is not None:
            self._worker.join()

    def get_translation_for_time(self, current_time: float) -> Path | None:
        return self._cache_result(
            self.chunk_for_time(current_time), respect_force=False
        )

    def state_snapshot(self) -> dict:
        with self._condition:
            return {
                "current_time": self.current_time,
                "active_chunk": (
                    self.active_chunk.chunk_id if self.active_chunk is not None else None
                ),
                "queued_chunks": [
                    {"chunk": task.chunk.chunk_id, "priority": task.priority}
                    for task in self.queued_chunks
                ],
                "completed_chunks": sorted(
                    chunk.chunk_id for chunk in self.completed_chunks
                ),
                "processing_chunk": (
                    self.processing_chunk.chunk_id
                    if self.processing_chunk is not None
                    else None
                ),
                "failed_chunks": sorted(chunk.chunk_id for chunk in self.failed_chunks),
            }


def main() -> None:
    scheduler = ChunkScheduler(parse_args())
    print("Enter: time <seconds>, lookup <seconds>, status, wait, or quit")
    try:
        for raw_line in sys.stdin:
            parts = raw_line.strip().split()
            if not parts:
                continue
            command = parts[0].casefold()
            if command == "time" and len(parts) == 2:
                scheduler.set_current_time(float(parts[1]))
            elif command == "lookup" and len(parts) == 2:
                result = scheduler.get_translation_for_time(float(parts[1]))
                print(result if result is not None else "pending")
            elif command == "status" and len(parts) == 1:
                print(json.dumps(scheduler.state_snapshot(), ensure_ascii=False))
            elif command == "wait" and len(parts) == 1:
                scheduler.wait_until_idle()
                print("[IDLE]")
            elif command in {"quit", "exit"} and len(parts) == 1:
                break
            else:
                print(f"Invalid command: {raw_line.strip()}", file=sys.stderr)
    finally:
        scheduler.close()


if __name__ == "__main__":
    main()
