from collections import deque
from statistics import median

from multiline_grouper import bbox_bounds
from multiline_grouper import temporal_overlap_ratio
from translation_worker import is_translatable


MIN_STABLE_DETECTIONS = 2
IMMEDIATE_MIN_LETTERS = 4
IMMEDIATE_MIN_WIDTH_RATIO = 0.20
MAX_SUCCESSOR_GAP_SECONDS = 0.75
MAX_SUCCESSOR_Y_DISTANCE_RATIO = 0.15
MIN_SUCCESSOR_SCORE_ADVANTAGE = 0.08
LANE_SAMPLE_LIMIT = 12
MIN_PROFILE_LETTERS = 4
MIN_PROFILE_WIDTH_RATIO = 0.15
MIN_PROFILE_CONFIDENCE = 0.75
MIN_TRANSLATION_CONFIDENCE = 0.50
PROFILE_MATCH_THRESHOLD = 0.70
PROFILE_CONFIRMATIONS = 2
PROFILE_PENDING_MAX_AGE = 6
PROFILE_MAX_UNUSED_OBSERVATIONS = 40
MAX_ACTIVE_PROFILES = 8
MIN_ATTACHED_WIDTH_RATIO = 0.35
MIN_NARROW_ATTACHED_WIDTH_RATIO = 0.20
MAX_ATTACHED_CENTER_DISTANCE_RATIO = 0.12
MAX_NARROW_CENTER_DISTANCE_RATIO = 0.08
MIN_ATTACHED_HORIZONTAL_OVERLAP = 0.50
MIN_NARROW_TIME_OVERLAP = 0.90
BOTTOM_PRIORITY_START = 0.35


class _SubtitleStyle:
    def __init__(self, bbox: list, region: tuple[int, int, int, int], tick: int) -> None:
        self._center_xs: deque[float] = deque(maxlen=LANE_SAMPLE_LIMIT)
        self._center_ys: deque[float] = deque(maxlen=LANE_SAMPLE_LIMIT)
        self._widths: deque[float] = deque(maxlen=LANE_SAMPLE_LIMIT)
        self._heights: deque[float] = deque(maxlen=LANE_SAMPLE_LIMIT)
        self.last_seen = tick
        self.observe(bbox, region, tick)

    @property
    def sample_count(self) -> int:
        return len(self._center_ys)

    def observe(
        self,
        bbox: list,
        region: tuple[int, int, int, int],
        tick: int,
    ) -> None:
        x1, y1, x2, y2 = bbox_bounds(bbox)
        region_width = max(float(region[2] - region[0]), 1.0)
        region_height = max(float(region[3] - region[1]), 1.0)
        self._center_xs.append(((x1 + x2) / 2.0 - region[0]) / region_width)
        self._center_ys.append(((y1 + y2) / 2.0 - region[1]) / region_height)
        self._widths.append((x2 - x1) / region_width)
        self._heights.append((y2 - y1) / region_height)
        self.last_seen = tick

    def similarity(self, bbox: list, region: tuple[int, int, int, int]) -> float:
        x1, y1, x2, y2 = bbox_bounds(bbox)
        region_width = max(float(region[2] - region[0]), 1.0)
        region_height = max(float(region[3] - region[1]), 1.0)
        center_x = ((x1 + x2) / 2.0 - region[0]) / region_width
        center_y = ((y1 + y2) / 2.0 - region[1]) / region_height
        width = max((x2 - x1) / region_width, 1e-6)
        height = max((y2 - y1) / region_height, 1e-6)
        x_score = _clamp(1.0 - abs(center_x - median(self._center_xs)) / 0.25)
        center_score = _clamp(1.0 - abs(center_y - median(self._center_ys)) / 0.15)
        profile_width = max(median(self._widths), 1e-6)
        profile_height = max(median(self._heights), 1e-6)
        width_score = min(width, profile_width) / max(width, profile_width)
        height_score = min(height, profile_height) / max(height, profile_height)
        return (
            0.50 * center_score
            + 0.25 * height_score
            + 0.15 * x_score
            + 0.10 * width_score
        )


class SubtitleLaneProfile:
    def __init__(self) -> None:
        self._profiles: list[_SubtitleStyle] = []
        self._pending: list[_SubtitleStyle] = []
        self._tick = 0

    @property
    def sample_count(self) -> int:
        return sum(profile.sample_count for profile in self._profiles)

    @property
    def profile_count(self) -> int:
        return len(self._profiles)

    @property
    def ready(self) -> bool:
        return bool(self._profiles)

    def reset(self) -> None:
        self._profiles.clear()
        self._pending.clear()
        self._tick = 0

    def similarity(self, bbox: list, region: tuple[int, int, int, int]) -> float:
        if not self._profiles:
            return 0.5
        # A profile is supporting evidence. A mismatch never scores below the
        # neutral value, so a genuinely new subtitle style is not rejected.
        return max(0.5, *(profile.similarity(bbox, region) for profile in self._profiles))

    def observe(self, bbox: list, region: tuple[int, int, int, int]) -> None:
        self._tick += 1
        self._profiles = [
            profile
            for profile in self._profiles
            if self._tick - profile.last_seen <= PROFILE_MAX_UNUSED_OBSERVATIONS
        ]
        self._pending = [
            profile
            for profile in self._pending
            if self._tick - profile.last_seen <= PROFILE_PENDING_MAX_AGE
        ]

        if self._profiles:
            matched = max(
                self._profiles,
                key=lambda profile: profile.similarity(bbox, region),
            )
            if matched.similarity(bbox, region) >= PROFILE_MATCH_THRESHOLD:
                matched.observe(bbox, region, self._tick)
                return

        if self._pending:
            pending = max(
                self._pending,
                key=lambda profile: profile.similarity(bbox, region),
            )
            if pending.similarity(bbox, region) >= PROFILE_MATCH_THRESHOLD:
                pending.observe(bbox, region, self._tick)
                if pending.sample_count >= PROFILE_CONFIRMATIONS:
                    self._pending.remove(pending)
                    self._profiles.append(pending)
                    self._enforce_limit()
                return

        self._pending.append(_SubtitleStyle(bbox, region, self._tick))

    def _enforce_limit(self) -> None:
        if len(self._profiles) <= MAX_ACTIVE_PROFILES:
            return
        self._profiles.sort(
            key=lambda profile: (profile.last_seen, profile.sample_count),
            reverse=True,
        )
        del self._profiles[MAX_ACTIVE_PROFILES:]


def _clamp(value: float) -> float:
    return max(0.0, min(1.0, value))


def _bottom_priority(position: float) -> float:
    return _clamp(
        (position - BOTTOM_PRIORITY_START) / (1.0 - BOTTOM_PRIORITY_START)
    )


def _region(
    frame_width: int,
    frame_height: int,
    roi: tuple[int, int, int, int] | None,
) -> tuple[int, int, int, int]:
    return roi or (0, 0, frame_width, frame_height)


def _horizontal_overlap_ratio(first: tuple, second: tuple) -> float:
    overlap = max(0.0, min(first[2], second[2]) - max(first[0], second[0]))
    return overlap / max(min(first[2] - first[0], second[2] - second[0]), 1.0)


def _line_info(
    track_id: int,
    text: str,
    bbox: list,
    tracks_by_id: dict[int, dict],
    region: tuple[int, int, int, int],
    profile: SubtitleLaneProfile | None,
) -> dict:
    bounds = bbox_bounds(bbox)
    width = max(bounds[2] - bounds[0], 1.0)
    region_width = max(float(region[2] - region[0]), 1.0)
    track = tracks_by_id[track_id]
    detection_count = len(track.get("timestamps") or track.get("texts") or [])
    return {
        "track_id": track_id,
        "track": track,
        "text": text,
        "bbox": bbox,
        "bounds": bounds,
        "width": width,
        "width_ratio": _clamp(width / region_width),
        "center_x": (bounds[0] + bounds[2]) / 2.0,
        "center_y": (bounds[1] + bounds[3]) / 2.0,
        "bottom_position": _clamp(
            ((bounds[1] + bounds[3]) / 2.0 - region[1])
            / max(float(region[3] - region[1]), 1.0)
        ),
        "detection_count": detection_count,
        "letter_count": sum(character.isalpha() for character in text),
        "lane_similarity": profile.similarity(bbox, region) if profile else 0.5,
    }


def _anchor_score(line: dict) -> float:
    return (
        0.30 * _clamp(line["width_ratio"] / 0.60)
        + 0.35 * _bottom_priority(line["bottom_position"])
        + 0.15 * _clamp(line["detection_count"] / 3.0)
        + 0.20 * line["lane_similarity"]
    )


def _should_attach(line: dict, anchor: dict, region_width: float) -> bool:
    width_ratio = min(line["width"], anchor["width"]) / max(
        line["width"], anchor["width"]
    )
    center_distance_ratio = abs(line["center_x"] - anchor["center_x"]) / region_width
    horizontal_overlap = _horizontal_overlap_ratio(line["bounds"], anchor["bounds"])
    normally_aligned = (
        center_distance_ratio <= MAX_ATTACHED_CENTER_DISTANCE_RATIO
        or horizontal_overlap >= MIN_ATTACHED_HORIZONTAL_OVERLAP
    )
    if width_ratio >= MIN_ATTACHED_WIDTH_RATIO and normally_aligned:
        return True
    time_overlap = temporal_overlap_ratio(line["track"], anchor["track"])
    return (
        width_ratio >= MIN_NARROW_ATTACHED_WIDTH_RATIO
        and center_distance_ratio <= MAX_NARROW_CENTER_DISTANCE_RATIO
        and time_overlap >= MIN_NARROW_TIME_OVERLAP
        and min(line["detection_count"], anchor["detection_count"])
        >= MIN_STABLE_DETECTIONS
    )


def _prune_group(
    group: dict,
    tracks_by_id: dict[int, dict],
    region: tuple[int, int, int, int],
    profile: SubtitleLaneProfile | None,
) -> tuple[dict, dict]:
    lines = [
        _line_info(int(track_id), text, bbox, tracks_by_id, region, profile)
        for track_id, text, bbox in zip(
            group["track_ids"], group["lines"], group["bboxes"]
        )
    ]
    anchor = max(lines, key=_anchor_score)
    region_width = max(float(region[2] - region[0]), 1.0)
    kept = [
        line
        for line in lines
        if line is anchor or _should_attach(line, anchor, region_width)
    ]
    kept.sort(key=lambda line: line["center_y"])
    x1 = min(line["bounds"][0] for line in kept)
    y1 = min(line["bounds"][1] for line in kept)
    x2 = max(line["bounds"][2] for line in kept)
    y2 = max(line["bounds"][3] for line in kept)
    pruned = {
        **group,
        "track_ids": [line["track_id"] for line in kept],
        "start": min(float(line["track"]["start"]) for line in kept),
        "end": max(float(line["track"]["end"]) for line in kept),
        "source_text": "\n".join(line["text"] for line in kept),
        "lines": [line["text"] for line in kept],
        "bboxes": [line["bbox"] for line in kept],
        "bbox": [[x1, y1], [x2, y1], [x2, y2], [x1, y2]],
    }
    return pruned, anchor


def _group_metrics(
    group: dict,
    tracks_by_id: dict[int, dict],
    frame_width: int,
    frame_height: int,
    roi: tuple[int, int, int, int] | None,
    profile: SubtitleLaneProfile | None = None,
    anchor: dict | None = None,
) -> dict:
    x1, y1, x2, y2 = bbox_bounds(group["bbox"])
    region = _region(frame_width, frame_height, roi)
    region_width = max(float(region[2] - region[0]), 1.0)
    region_height = max(float(region[3] - region[1]), 1.0)
    center_y = (y1 + y2) / 2.0
    width_ratio = _clamp((x2 - x1) / region_width)
    bottom_position = _clamp((center_y - region[1]) / region_height)
    bottom_priority = _bottom_priority(bottom_position)
    tracks = [tracks_by_id[track_id] for track_id in group["track_ids"]]
    detection_count = max(len(track.get("timestamps") or []) for track in tracks)
    duration = max(float(track["end"]) - float(track["start"]) for track in tracks)
    letter_count = sum(character.isalpha() for character in group["source_text"])
    confidences = [
        float(confidence)
        for track in tracks
        for confidence in (track.get("confidences") or [])
    ]
    ocr_confidence = median(confidences) if confidences else 0.0
    lane_similarity = (
        anchor["lane_similarity"]
        if anchor is not None
        else (profile.similarity(group["bbox"], region) if profile else 0.5)
    )
    eligible = (
        detection_count >= MIN_STABLE_DETECTIONS
        or (
            letter_count >= IMMEDIATE_MIN_LETTERS
            and width_ratio >= IMMEDIATE_MIN_WIDTH_RATIO
        )
    )
    subtitle_confidence = _clamp(
        0.35 * _clamp(ocr_confidence)
        + 0.25 * _clamp(detection_count / 3.0)
        + 0.15 * _clamp(letter_count / 12.0)
        + 0.10 * _clamp(width_ratio / 0.60)
        + 0.05 * bottom_position
        + 0.10 * lane_similarity
    )
    score = (
        0.32 * bottom_priority
        + 0.23 * _clamp(width_ratio / 0.60)
        + 0.18 * _clamp(detection_count / 3.0)
        + 0.07 * _clamp(duration / 1.0)
        + 0.05 * _clamp(letter_count / 12.0)
        + 0.15 * lane_similarity
    )
    return {
        "eligible": eligible,
        "score": score,
        "bottom_position": bottom_position,
        "bottom_priority": bottom_priority,
        "width_ratio": width_ratio,
        "detection_count": detection_count,
        "lane_similarity": lane_similarity,
        "subtitle_confidence": subtitle_confidence,
    }


def select_live_subtitle_group(
    groups: list[dict],
    tracks: list[dict],
    frame_width: int,
    frame_height: int,
    roi: tuple[int, int, int, int] | None = None,
    allow_unstable: bool = False,
    profile: SubtitleLaneProfile | None = None,
    update_profile: bool = True,
) -> dict | None:
    tracks_by_id = {int(track["track_id"]): track for track in tracks}
    region = _region(frame_width, frame_height, roi)
    candidates = []
    for group in groups:
        pruned, anchor = _prune_group(group, tracks_by_id, region, profile)
        if not is_translatable(pruned.get("source_text", "")):
            continue
        metrics = _group_metrics(
            pruned,
            tracks_by_id,
            frame_width,
            frame_height,
            roi,
            profile,
            anchor,
        )
        if (
            (allow_unstable or metrics["eligible"])
            and metrics["subtitle_confidence"] >= MIN_TRANSLATION_CONFIDENCE
        ):
            candidates.append((pruned, metrics, anchor))
    if not candidates:
        return None
    group, metrics, anchor = max(
        candidates,
        key=lambda item: (
            item[1]["score"],
            item[1]["bottom_position"],
            item[1]["width_ratio"],
        ),
    )
    if (
        profile is not None
        and update_profile
        and anchor["detection_count"] >= MIN_STABLE_DETECTIONS
        and anchor["letter_count"] >= MIN_PROFILE_LETTERS
        and anchor["width_ratio"] >= MIN_PROFILE_WIDTH_RATIO
        and metrics["subtitle_confidence"] >= MIN_PROFILE_CONFIDENCE
    ):
        profile.observe(anchor["bbox"], region)
    return {
        **group,
        "selection_score": round(metrics["score"], 4),
        "subtitle_confidence": round(metrics["subtitle_confidence"], 4),
        "profile_supported": metrics["lane_similarity"] > 0.5,
    }


def stronger_successor_exists(
    candidate: dict,
    successor: dict | None,
    frame_height: int,
    roi: tuple[int, int, int, int] | None = None,
) -> bool:
    if successor is None:
        return False
    if float(successor["start"]) > float(candidate["end"]) + MAX_SUCCESSOR_GAP_SECONDS:
        return False
    candidate_bounds = bbox_bounds(candidate["bbox"])
    successor_bounds = bbox_bounds(successor["bbox"])
    candidate_y = (candidate_bounds[1] + candidate_bounds[3]) / 2.0
    successor_y = (successor_bounds[1] + successor_bounds[3]) / 2.0
    region = roi or (0, 0, 1, frame_height)
    region_height = max(float(region[3] - region[1]), 1.0)
    same_band = abs(candidate_y - successor_y) / region_height <= MAX_SUCCESSOR_Y_DISTANCE_RATIO
    return (
        same_band
        and float(successor.get("selection_score", 0.0))
        >= float(candidate.get("selection_score", 0.0))
        + MIN_SUCCESSOR_SCORE_ADVANTAGE
    )
