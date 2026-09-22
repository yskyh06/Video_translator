import argparse
import json
import math
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Score track motion independence.")
    parser.add_argument("--tracks", required=True, type=Path, help="Text track JSON file")
    parser.add_argument("--motion", required=True, type=Path, help="Scene motion JSON file")
    parser.add_argument("--output", type=Path, help="Path to save motion scores as JSON")
    return parser.parse_args()


def bbox_center(bbox: list) -> tuple[float, float]:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        return (float(bbox[0]) + float(bbox[2])) / 2, (
            float(bbox[1]) + float(bbox[3])
        ) / 2

    xs = [float(point[0]) for point in bbox]
    ys = [float(point[1]) for point in bbox]
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


def detection_times(track: dict) -> list[float]:
    count = len(track["bboxes"])
    if "timestamps" in track:
        timestamps = [float(value) for value in track["timestamps"]]
        if len(timestamps) != count:
            raise ValueError(f'Track {track["track_id"]} has mismatched timestamps')
        return timestamps
    if count <= 1:
        return [float(track["start"])] if count else []

    start = float(track["start"])
    step = (float(track["end"]) - start) / (count - 1)
    return [start + index * step for index in range(count)]


def motion_tolerance(motions: list[dict]) -> float:
    intervals = [
        float(motion["to"]) - float(motion["from"])
        for motion in motions
        if float(motion["to"]) > float(motion["from"])
    ]
    if not intervals:
        return 0.001
    intervals.sort()
    return intervals[len(intervals) // 2] / 2 + 0.001


def predict_background_position(
    center: tuple[float, float],
    start: float,
    end: float,
    motions: list[dict],
    tolerance: float,
) -> tuple[tuple[float, float], float] | None:
    segments = [
        motion
        for motion in motions
        if float(motion["from"]) >= start - tolerance
        and float(motion["to"]) <= end + tolerance
    ]
    segments.sort(key=lambda motion: float(motion["from"]))
    if not segments:
        return None
    if abs(float(segments[0]["from"]) - start) > tolerance:
        return None
    if abs(float(segments[-1]["to"]) - end) > tolerance:
        return None

    x, y = center
    previous_to = start
    for motion in segments:
        if not motion["valid"] or motion.get("matrix") is None:
            return None
        if float(motion["from"]) - previous_to > tolerance:
            return None

        matrix = motion["matrix"]
        x, y = (
            float(matrix[0][0]) * x + float(matrix[0][1]) * y + float(matrix[0][2]),
            float(matrix[1][0]) * x + float(matrix[1][1]) * y + float(matrix[1][2]),
        )
        previous_to = float(motion["to"])

    background_motion = math.hypot(x - center[0], y - center[1])
    return (x, y), background_motion


def score_track(track: dict, motions: list[dict], tolerance: float) -> dict:
    centers = [bbox_center(bbox) for bbox in track["bboxes"]]
    timestamps = detection_times(track)
    weighted_errors = []
    independence_values = []

    for index in range(1, len(centers)):
        prediction = predict_background_position(
            centers[index - 1],
            timestamps[index - 1],
            timestamps[index],
            motions,
            tolerance,
        )
        if prediction is None:
            continue

        predicted_center, background_motion = prediction
        error = math.hypot(
            centers[index][0] - predicted_center[0],
            centers[index][1] - predicted_center[1],
        )
        motion_weight = min(1.0, background_motion / 5.0)
        weighted_errors.append((error, motion_weight))
        independence_values.append((min(1.0, error / 10.0), motion_weight))

    weight_sum = sum(weight for _, weight in weighted_errors)
    error_mean = (
        sum(error * weight for error, weight in weighted_errors) / weight_sum
        if weight_sum > 0
        else None
    )
    independence = (
        sum(value * weight for value, weight in independence_values)
        / weight_sum
        if weight_sum > 0
        else 0.0
    )
    return {
        "track_id": int(track["track_id"]),
        "motion_error_mean": float(error_mean) if error_mean is not None else None,
        "motion_samples": len(weighted_errors),
        "motion_independence": float(independence),
    }


def score_tracks(tracks: list[dict], motions: list[dict]) -> list[dict]:
    motions = sorted(motions, key=lambda motion: float(motion["from"]))
    tolerance = motion_tolerance(motions)
    return [score_track(track, motions, tolerance) for track in tracks]


def load_json(path: Path) -> list[dict]:
    return json.loads(path.expanduser().resolve().read_text(encoding="utf-8"))


def main() -> None:
    args = parse_args()
    results = score_tracks(load_json(args.tracks), load_json(args.motion))
    if args.output:
        output_path = args.output.expanduser().resolve()
        output_path.write_text(
            json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
