import base64
import binascii
import sys
import threading
import time
from collections import deque
from queue import Empty, Queue

import cv2
import numpy as np

from ocr_worker import load_ocr, restore_bbox, run_ocr
from multiline_grouper import group_tracks
from live_subtitle_selector import (
    SubtitleLaneProfile,
    select_live_subtitle_group,
    stronger_successor_exists,
)
from text_tracker import build_tracks


DEFAULT_BUFFER_SECONDS = 60.0
MAX_IMAGE_BYTES = 12 * 1024 * 1024
LIVE_DISPLAY_GRACE_SECONDS = 3.0
MAX_TRANSLATION_RETRIES = 1
TRANSLATION_RETRY_DELAY_SECONDS = 0.25
TRANSLATION_STATES = ("queued", "processing", "translated", "failed")
SUPPORTED_LIVE_LANGUAGES = frozenset({"ko", "en", "ja"})


def scale_bbox(bbox: list, scale_x: float, scale_y: float) -> list:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        return [
            bbox[0] * scale_x,
            bbox[1] * scale_y,
            bbox[2] * scale_x,
            bbox[3] * scale_y,
        ]
    return [[point[0] * scale_x, point[1] * scale_y] for point in bbox]


class LiveFrameProcessor:
    def __init__(
        self,
        ocr_lang: str,
        buffer_seconds: float = DEFAULT_BUFFER_SECONDS,
        max_gap: float = 1.0,
        translator=None,
    ) -> None:
        self.ocr_lang = ocr_lang
        self.buffer_seconds = buffer_seconds
        self.max_gap = max_gap
        self.translator = translator
        self._ocr = None
        self._frames: deque[dict] = deque()
        self._detections: list[dict] = []
        self._tracks: list[dict] = []
        self._finalized_tracks: list[dict] = []
        self._finalized_track_ids: set[int] = set()
        self._translated_groups: list[dict] = []
        self._queued_group_keys: set[tuple[int, ...]] = set()
        self._group_latest_end: dict[tuple[int, tuple[int, ...]], float] = {}
        self._recent_selected_group: dict | None = None
        self._subtitle_lane = SubtitleLaneProfile()
        self._subtitle_lane_geometry: tuple | None = None
        self._subtitle_video_key: str | None = None
        self._translation_states: dict[tuple[int, tuple[int, ...]], str] = {}
        self._processing_group_key: tuple[int, tuple[int, ...]] | None = None
        self._translation_failures = 0
        self._generation = 0
        self._last_timestamp: float | None = None
        self._state_lock = threading.Lock()
        self._process_lock = threading.Lock()
        self._translation_queue: Queue[
            tuple[int, tuple[int, ...], dict, int] | None
        ] = Queue()
        self._translation_thread = None
        if translator is not None:
            self._translation_thread = threading.Thread(
                target=self._translation_loop,
                name="live-translation",
                daemon=True,
            )
            self._translation_thread.start()

    def language_config(self) -> dict:
        return {
            "ocr_lang": self.ocr_lang,
            "source_lang": getattr(self.translator, "source_lang", self.ocr_lang),
            "target_lang": getattr(self.translator, "target_lang", "ko"),
            "model": getattr(self.translator, "model", None),
            "supported_languages": sorted(SUPPORTED_LIVE_LANGUAGES),
        }

    def configure_languages(
        self, source_lang: str, target_lang: str, model: str | None = None
    ) -> dict:
        if source_lang not in SUPPORTED_LIVE_LANGUAGES:
            raise ValueError(f"Unsupported source language: {source_lang}")
        if target_lang not in SUPPORTED_LIVE_LANGUAGES:
            raise ValueError(f"Unsupported target language: {target_lang}")
        if source_lang == target_lang:
            raise ValueError("Source and target languages must be different")

        with self._process_lock:
            configure_translator = getattr(
                self.translator, "configure_languages", None
            )
            if callable(configure_translator):
                configure_translator(source_lang, target_lang)
            configure_model = getattr(self.translator, "configure_model", None)
            if model is not None and callable(configure_model):
                configure_model(model)
            ocr_changed = self.ocr_lang != source_lang
            self.ocr_lang = source_lang
            if ocr_changed:
                self._ocr = None
            with self._state_lock:
                self._reset_generation()
                self._subtitle_lane.reset()
                self._subtitle_lane_geometry = None
                self._last_timestamp = None
        return self.language_config()

    def _reset_generation(self) -> None:
        self._generation += 1
        self._frames.clear()
        self._detections.clear()
        self._tracks.clear()
        self._finalized_tracks.clear()
        self._finalized_track_ids.clear()
        self._queued_group_keys.clear()
        self._group_latest_end.clear()
        self._recent_selected_group = None
        self._translation_states.clear()
        self._processing_group_key = None
        while True:
            try:
                queued = self._translation_queue.get_nowait()
            except Empty:
                break
            else:
                self._translation_queue.task_done()
                if queued is None:
                    self._translation_queue.put(None)
                    break

    def _queue_group(self, group: dict) -> None:
        key = tuple(sorted(int(track_id) for track_id in group["track_ids"]))
        state_key = (self._generation, key)
        self._group_latest_end[state_key] = max(
            float(group["end"]), self._group_latest_end.get(state_key, float("-inf"))
        )
        for translated in self._translated_groups:
            if (
                translated.get("generation") == self._generation
                and tuple(sorted(int(track_id) for track_id in translated["track_ids"]))
                == key
            ):
                translated["end"] = self._group_latest_end[state_key]
        if key in self._queued_group_keys:
            return
        self._queued_group_keys.add(key)
        if self.translator is not None:
            self._translation_states[state_key] = "queued"
            self._translation_queue.put((self._generation, key, group, 0))

    def _update_tracks(
        self,
        timestamp: float,
        detections: list[dict],
        frame_width: int = 1000,
        frame_height: int = 1000,
        roi: tuple[int, int, int, int] | None = None,
    ) -> None:
        self._detections.extend({**detection, "timestamp": timestamp} for detection in detections)
        self._tracks = build_tracks(self._detections, self.max_gap)
        newly_finalized = [
            track
            for track in self._tracks
            if int(track["track_id"]) not in self._finalized_track_ids
            and timestamp - float(track["end"]) > self.max_gap
        ]
        for track in newly_finalized:
            self._finalized_track_ids.add(int(track["track_id"]))
            self._finalized_tracks.append(track)

        visible_tracks = [
            track
            for track in self._tracks
            if int(track["track_id"]) not in self._finalized_track_ids
            and abs(float(track["end"]) - timestamp) < 1e-6
        ]
        if visible_tracks:
            selected = select_live_subtitle_group(
                group_tracks(visible_tracks),
                visible_tracks,
                frame_width,
                frame_height,
                roi,
                profile=self._subtitle_lane,
            )
            if selected is not None:
                self._recent_selected_group = selected
                self._queue_group(selected)

        if newly_finalized:
            fallback = select_live_subtitle_group(
                group_tracks(newly_finalized),
                newly_finalized,
                frame_width,
                frame_height,
                roi,
                allow_unstable=True,
                profile=self._subtitle_lane,
                update_profile=False,
            )
            if fallback is not None and not stronger_successor_exists(
                fallback,
                self._recent_selected_group,
                frame_height,
                roi,
            ):
                self._queue_group(fallback)

    def _translation_loop(self) -> None:
        while True:
            request = self._translation_queue.get()
            if request is None:
                self._translation_queue.task_done()
                return
            generation, key, group, attempt = request
            state_key = (generation, key)
            with self._state_lock:
                if generation != self._generation:
                    self._translation_queue.task_done()
                    continue
                self._translation_states[state_key] = "processing"
                self._processing_group_key = state_key
            retry = False
            try:
                translated = self.translator.translate(group)
                with self._state_lock:
                    if generation == self._generation:
                        if translated is not None:
                            translated["end"] = self._group_latest_end.get(
                                state_key, float(translated["end"])
                            )
                            translated["generation"] = generation
                            self._translated_groups.append(translated)
                        self._translation_states[state_key] = "translated"
            except Exception as error:
                print(
                    f"Live group {group['group_id']} translation failed: "
                    f"{type(error).__name__}: {error}",
                    file=sys.stderr,
                    flush=True,
                )
                with self._state_lock:
                    if generation == self._generation:
                        self._translation_failures += 1
                        if attempt < MAX_TRANSLATION_RETRIES:
                            self._translation_states[state_key] = "queued"
                            retry = True
                        else:
                            self._translation_states[state_key] = "failed"
            finally:
                with self._state_lock:
                    if self._processing_group_key == state_key:
                        self._processing_group_key = None
                if retry:
                    time.sleep(TRANSLATION_RETRY_DELAY_SECONDS)
                    self._translation_queue.put((generation, key, group, attempt + 1))
                self._translation_queue.task_done()

    def _decode_image(self, value: str):
        if not isinstance(value, str) or not value:
            raise ValueError("image must be a non-empty base64 string")
        encoded = value
        if value.startswith("data:"):
            header, separator, encoded = value.partition(",")
            if not separator or ";base64" not in header:
                raise ValueError("image data URL must be base64 encoded")
        try:
            image_bytes = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as error:
            raise ValueError("image contains invalid base64 data") from error
        if not image_bytes or len(image_bytes) > MAX_IMAGE_BYTES:
            raise ValueError("decoded image size is invalid")
        image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError("image could not be decoded")
        return image

    def process(self, payload: dict) -> dict:
        timestamp = float(payload["timestamp"])
        duration = float(payload["duration"])
        frame_width = int(payload["frame_width"])
        frame_height = int(payload["frame_height"])
        if timestamp < 0 or duration <= 0 or timestamp > duration:
            raise ValueError("timestamp or duration is invalid")
        if frame_width <= 0 or frame_height <= 0:
            raise ValueError("frame dimensions must be positive")

        roi_value = payload.get("roi")
        video_key_value = payload.get("video_key")
        video_key = (
            str(video_key_value).strip()
            if video_key_value is not None and str(video_key_value).strip()
            else None
        )
        roi = None
        if roi_value is not None:
            if not isinstance(roi_value, list) or len(roi_value) != 4:
                raise ValueError("roi must contain four coordinates")
            roi = tuple(int(value) for value in roi_value)
            if (
                roi[0] < 0
                or roi[1] < 0
                or roi[0] >= roi[2]
                or roi[1] >= roi[3]
                or roi[2] > frame_width
                or roi[3] > frame_height
            ):
                raise ValueError("roi is outside the intrinsic video frame")

        image = self._decode_image(payload["image"])
        image_height, image_width = image.shape[:2]
        source_width = roi[2] - roi[0] if roi else frame_width
        source_height = roi[3] - roi[1] if roi else frame_height
        expected_width = int(payload.get("image_width", source_width))
        expected_height = int(payload.get("image_height", source_height))
        if expected_width <= 0 or expected_height <= 0:
            raise ValueError("encoded image dimensions must be positive")
        if image_width != expected_width or image_height != expected_height:
            raise ValueError(
                f"decoded image size {image_width}x{image_height} does not match "
                f"expected crop {expected_width}x{expected_height}"
            )

        with self._process_lock:
            if self._ocr is None:
                self._ocr = load_ocr(self.ocr_lang)
            detections = run_ocr(self._ocr, image)
            scale_x = source_width / image_width
            scale_y = source_height / image_height
            for detection in detections:
                if scale_x != 1.0 or scale_y != 1.0:
                    detection["bbox"] = scale_bbox(
                        detection["bbox"], scale_x, scale_y
                    )
                if roi is not None:
                    detection["bbox"] = restore_bbox(
                        detection["bbox"], roi[0], roi[1]
                    )
            with self._state_lock:
                if payload.get("seek"):
                    self._reset_generation()
                if video_key is not None and video_key != self._subtitle_video_key:
                    self._subtitle_lane.reset()
                    self._subtitle_video_key = video_key
                lane_geometry = (
                    frame_width,
                    frame_height,
                    tuple(roi) if roi is not None else None,
                )
                if lane_geometry != self._subtitle_lane_geometry:
                    self._subtitle_lane.reset()
                    self._subtitle_lane_geometry = lane_geometry
                self._frames.append(
                    {
                        "timestamp": timestamp,
                        "duration": duration,
                        "frame_width": frame_width,
                        "frame_height": frame_height,
                        "roi": list(roi) if roi else None,
                        "detections": detections,
                    }
                )
                self._update_tracks(
                    timestamp, detections, frame_width, frame_height, roi
                )
                self._last_timestamp = timestamp
                cutoff = timestamp - self.buffer_seconds
                while self._frames and self._frames[0]["timestamp"] < cutoff:
                    self._frames.popleft()
        return {"timestamp": timestamp, "detections": len(detections)}

    def status(self) -> dict:
        with self._state_lock:
            last_frame = self._frames[-1] if self._frames else None
            active_count = sum(
                1
                for track in self._tracks
                if int(track["track_id"]) not in self._finalized_track_ids
            )
            state_counts = {
                state: sum(
                    1
                    for (generation, _), value in self._translation_states.items()
                    if generation == self._generation and value == state
                )
                for state in TRANSLATION_STATES
            }
            worker_alive = False
            if self.translator is not None:
                alive_check = getattr(self.translator, "is_alive", None)
                worker_alive = bool(alive_check()) if callable(alive_check) else True
            transport_failures = int(
                getattr(self.translator, "transport_failures", 0)
            )
            return {
                "status": "ok",
                **self.language_config(),
                "last_frame_timestamp": (
                    last_frame["timestamp"] if last_frame is not None else None
                ),
                "buffered_frames": len(self._frames),
                "last_detection_count": (
                    len(last_frame["detections"]) if last_frame is not None else 0
                ),
                "active_tracks": active_count,
                "finalized_tracks": len(self._finalized_tracks),
                "translated_groups": sum(
                    1
                    for group in self._translated_groups
                    if group.get("generation") == self._generation
                ),
                "translation_worker_alive": worker_alive,
                "translation_queue_size": state_counts["queued"],
                "translation_failures": self._translation_failures + transport_failures,
                "translation_jobs": state_counts,
            }

    def translation_for_time(self, timestamp: float) -> dict:
        with self._state_lock:
            current_groups = [
                group
                for group in self._translated_groups
                if group.get("generation") == self._generation
                and float(group["start"]) <= timestamp <= float(group["end"])
            ]
            if current_groups:
                return {"status": "ready", "groups": current_groups}
            recent_groups = [
                group
                for group in self._translated_groups
                if group.get("generation") == self._generation
                and float(group["end"]) < timestamp
                <= float(group["end"]) + self.max_gap + LIVE_DISPLAY_GRACE_SECONDS
            ]
            if recent_groups:
                latest = max(recent_groups, key=lambda group: float(group["end"]))
                return {"status": "ready", "groups": [latest]}
            active = any(
                int(track["track_id"]) not in self._finalized_track_ids
                for track in self._tracks
            )
            pending = active or any(
                generation == self._generation and state in {"queued", "processing"}
                for (generation, _), state in self._translation_states.items()
            )
            return {"status": "pending" if pending else "empty"}

    def buffered_frames(self) -> list[dict]:
        with self._state_lock:
            return list(self._frames)

    def close(self) -> None:
        if self._translation_thread is not None:
            while True:
                try:
                    self._translation_queue.get_nowait()
                except Empty:
                    break
                else:
                    self._translation_queue.task_done()
            self._translation_queue.put(None)
            self._translation_thread.join(timeout=5)
        if self.translator is not None:
            self.translator.close()
