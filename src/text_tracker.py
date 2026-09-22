import argparse
import json
import math
from difflib import SequenceMatcher
from pathlib import Path


LONG_TEXT_MIN_LENGTH = 5
LONG_TEXT_CONTINUITY_THRESHOLD = 0.35


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Connect OCR detections into text tracks.")
    parser.add_argument("--input", required=True, type=Path, help="OCR result JSON file")
    parser.add_argument("--output", type=Path, help="Path to save text tracks as JSON")
    parser.add_argument(
        "--max-gap", type=float, default=1.0, help="Maximum track gap in seconds"
    )
    return parser.parse_args()


def bbox_bounds(bbox: list) -> tuple[float, float, float, float]:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        return tuple(float(value) for value in bbox)

    xs = [float(point[0]) for point in bbox]
    ys = [float(point[1]) for point in bbox]
    return min(xs), min(ys), max(xs), max(ys)


def bbox_similarity(previous: list, current: list) -> tuple[float, float]:
    px1, py1, px2, py2 = bbox_bounds(previous)
    cx1, cy1, cx2, cy2 = bbox_bounds(current)
    pw, ph = max(px2 - px1, 1.0), max(py2 - py1, 1.0)
    cw, ch = max(cx2 - cx1, 1.0), max(cy2 - cy1, 1.0)

    center_distance = math.hypot(
        (px1 + px2) / 2 - (cx1 + cx2) / 2,
        (py1 + py2) / 2 - (cy1 + cy2) / 2,
    )
    distance_limit = max(24.0, 1.5 * ((math.hypot(pw, ph) + math.hypot(cw, ch)) / 2))
    center_score = max(0.0, 1.0 - center_distance / distance_limit)

    size_score = (min(pw, cw) / max(pw, cw)) * (min(ph, ch) / max(ph, ch))
    intersection_w = max(0.0, min(px2, cx2) - max(px1, cx1))
    intersection_h = max(0.0, min(py2, cy2) - max(py1, cy1))
    intersection = intersection_w * intersection_h
    union = pw * ph + cw * ch - intersection
    iou = intersection / union if union else 0.0
    return center_score, (size_score + iou) / 2


def text_similarity(previous: str, current: str) -> float:
    previous = "".join(previous.casefold().split())
    current = "".join(current.casefold().split())
    if not previous or not current:
        return 0.0
    return SequenceMatcher(None, previous, current).ratio()


def match_score(previous: dict, current: dict) -> float | None:
    center_score, box_score = bbox_similarity(previous["bbox"], current["bbox"])
    text_score = text_similarity(previous["text"], current["text"])
    previous_length = len("".join(str(previous["text"]).casefold().split()))
    current_length = len("".join(str(current["text"]).casefold().split()))
    if (
        previous_length >= LONG_TEXT_MIN_LENGTH
        and current_length >= LONG_TEXT_MIN_LENGTH
        and text_score < LONG_TEXT_CONTINUITY_THRESHOLD
    ):
        return None
    passed_conditions = sum(
        (center_score >= 0.35, box_score >= 0.25, text_score >= 0.45)
    )
    score = center_score * 0.35 + box_score * 0.30 + text_score * 0.35
    return score if passed_conditions >= 2 and score >= 0.42 else None


def build_tracks(detections: list[dict], max_gap: float = 1.0) -> list[dict]:
    if max_gap <= 0:
        raise ValueError("max_gap must be greater than 0")

    frames = {}
    for detection in detections:
        timestamp = float(detection["timestamp"])
        frames.setdefault(timestamp, []).append(detection)

    tracks = []
    active_tracks = []

    for timestamp, current_frame in sorted(frames.items()):
        active_tracks = [
            active
            for active in active_tracks
            if timestamp - active["timestamp"] <= max_gap
        ]

        candidates = []
        for active_index, active in enumerate(active_tracks):
            for current_index, current in enumerate(current_frame):
                score = match_score(active, current)
                if score is not None:
                    candidates.append((score, active_index, current_index))

        matches = {}
        used_active = set()
        for _, active_index, current_index in sorted(candidates, reverse=True):
            if active_index not in used_active and current_index not in matches:
                matches[current_index] = active_index
                used_active.add(active_index)

        for current_index, detection in enumerate(current_frame):
            if current_index in matches:
                active_index = matches[current_index]
                track_id = active_tracks[active_index]["track_id"]
                track = tracks[track_id - 1]
                track["end"] = timestamp
                track["texts"].append(str(detection["text"]))
                track["bboxes"].append(detection["bbox"])
                track["confidences"].append(float(detection["confidence"]))
                track["timestamps"].append(timestamp)
            else:
                track = {
                    "track_id": len(tracks) + 1,
                    "start": timestamp,
                    "end": timestamp,
                    "texts": [str(detection["text"])],
                    "bboxes": [detection["bbox"]],
                    "confidences": [float(detection["confidence"])],
                    "timestamps": [timestamp],
                }
                tracks.append(track)
                active_index = len(active_tracks)
                active_tracks.append({})

            active_tracks[active_index] = {
                **detection,
                "timestamp": timestamp,
                "track_id": track["track_id"],
            }

    return tracks


def representative_text(track: dict) -> str:
    best_index = max(
        range(len(track["texts"])), key=lambda index: track["confidences"][index]
    )
    return track["texts"][best_index]


def main() -> None:
    args = parse_args()
    input_path = args.input.expanduser().resolve()
    if not input_path.is_file():
        raise FileNotFoundError(f"Input not found: {input_path}")

    detections = json.loads(input_path.read_text(encoding="utf-8"))
    tracks = build_tracks(detections, args.max_gap)
    if args.output:
        output_path = args.output.expanduser().resolve()
        output_path.write_text(
            json.dumps(tracks, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    print("Track ID / Start / End / 대표 Text / detection count")
    for track in tracks:
        print(
            f'{track["track_id"]} / {track["start"]:.3f} / {track["end"]:.3f} / '
            f'{representative_text(track)} / {len(track["texts"])}'
        )


if __name__ == "__main__":
    main()
