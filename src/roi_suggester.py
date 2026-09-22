import argparse
import json
import math
import statistics
from pathlib import Path


MAX_SUGGESTIONS = 3
MAX_HORIZONTAL_DISTANCE = 0.50
MAX_VERTICAL_DISTANCE = 0.10
MIN_HEIGHT_RATIO = 0.40


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Suggest recurring text regions.")
    parser.add_argument("--tracks", required=True, type=Path)
    parser.add_argument("--frame-width", required=True, type=int)
    parser.add_argument("--frame-height", required=True, type=int)
    parser.add_argument("--output", required=True, type=Path)
    return parser.parse_args()


def bbox_bounds(bbox: list) -> tuple[float, float, float, float]:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        return tuple(float(value) for value in bbox)
    xs = [float(point[0]) for point in bbox]
    ys = [float(point[1]) for point in bbox]
    return min(xs), min(ys), max(xs), max(ys)


def track_features(track: dict, frame_width: int, frame_height: int) -> dict:
    boxes = [bbox_bounds(bbox) for bbox in track["bboxes"]]
    widths = [max(x2 - x1, 1.0) for x1, _, x2, _ in boxes]
    heights = [max(y2 - y1, 1.0) for _, y1, _, y2 in boxes]
    center_xs = [(x1 + x2) / 2 for x1, _, x2, _ in boxes]
    center_ys = [(y1 + y2) / 2 for _, y1, _, y2 in boxes]
    return {
        "track_id": int(track["track_id"]),
        "center_x": statistics.fmean(center_xs) / frame_width,
        "center_y": statistics.fmean(center_ys) / frame_height,
        "width": statistics.median(widths) / frame_width,
        "height": statistics.median(heights) / frame_height,
        "detection_count": len(boxes),
        "duration": max(0.0, float(track["end"]) - float(track["start"])),
        "boxes": boxes,
    }


def group_matches(group: dict, feature: dict) -> bool:
    dx = group["center_x"] - feature["center_x"]
    dy = group["center_y"] - feature["center_y"]
    vertical_limit = max(
        MAX_VERTICAL_DISTANCE, 1.5 * (group["height"] + feature["height"]) / 2
    )
    group_top = group["center_y"] - group["height"] / 2
    group_bottom = group["center_y"] + group["height"] / 2
    feature_top = feature["center_y"] - feature["height"] / 2
    feature_bottom = feature["center_y"] + feature["height"] / 2
    vertical_overlap = max(
        0.0, min(group_bottom, feature_bottom) - max(group_top, feature_top)
    ) / min(group["height"], feature["height"])
    height_ratio = min(group["height"], feature["height"]) / max(
        group["height"], feature["height"]
    )
    horizontal_limit = min(
        MAX_HORIZONTAL_DISTANCE,
        max(0.30, (group["width"] + feature["width"]) / 2 + 0.15),
    )
    return (
        (abs(dy) <= vertical_limit or vertical_overlap >= 0.25)
        and abs(dx) <= horizontal_limit
        and height_ratio >= MIN_HEIGHT_RATIO
    )


def add_to_group(group: dict, feature: dict) -> None:
    count = len(group["tracks"])
    for name in ("center_x", "center_y", "width", "height"):
        group[name] = (group[name] * count + feature[name]) / (count + 1)
    group["tracks"].append(feature)


def group_tracks(features: list[dict]) -> list[dict]:
    groups = []
    for feature in sorted(features, key=lambda item: item["detection_count"], reverse=True):
        matching = [
            (math.hypot(group["center_x"] - feature["center_x"], group["center_y"] - feature["center_y"]), group)
            for group in groups
            if group_matches(group, feature)
        ]
        if matching:
            add_to_group(min(matching, key=lambda item: item[0])[1], feature)
        else:
            groups.append(
                {
                    "center_x": feature["center_x"],
                    "center_y": feature["center_y"],
                    "width": feature["width"],
                    "height": feature["height"],
                    "tracks": [feature],
                }
            )
    return groups


def padded_union(group: dict, frame_width: int, frame_height: int) -> list[int]:
    boxes = [box for track in group["tracks"] for box in track["boxes"]]
    x1 = min(box[0] for box in boxes)
    y1 = min(box[1] for box in boxes)
    x2 = max(box[2] for box in boxes)
    y2 = max(box[3] for box in boxes)
    width = max(x2 - x1, frame_width * 0.15)
    height = max(y2 - y1, frame_height * 0.06)
    center_x = (x1 + x2) / 2
    center_y = (y1 + y2) / 2
    x1, x2 = center_x - width / 2, center_x + width / 2
    y1, y2 = center_y - height / 2, center_y + height / 2
    x_padding = width * 0.05
    y_padding = height * 0.10
    return [
        max(0, int(math.floor(x1 - x_padding))),
        max(0, int(math.floor(y1 - y_padding))),
        min(frame_width, int(math.ceil(x2 + x_padding))),
        min(frame_height, int(math.ceil(y2 + y_padding))),
    ]


def group_score(group: dict) -> float:
    tracks = group["tracks"]
    track_count = len(tracks)
    effective_detections = sum(min(track["detection_count"], 6) for track in tracks)
    reliable_tracks = sum(track["detection_count"] >= 3 for track in tracks)
    repetition = 1.0 - math.exp(-max(0, track_count - 1) / 3.0)
    support = 1.0 - math.exp(-effective_detections / 15.0)
    reliability = reliable_tracks / track_count
    return min(1.0, repetition * 0.60 + support * 0.25 + reliability * 0.15)


def suggest_rois(tracks: list[dict], frame_width: int, frame_height: int) -> dict:
    if frame_width <= 0 or frame_height <= 0:
        raise ValueError("frame dimensions must be greater than 0")
    features = [
        track_features(track, frame_width, frame_height)
        for track in tracks
        if track.get("bboxes")
    ]
    ranked = sorted(group_tracks(features), key=group_score, reverse=True)[:MAX_SUGGESTIONS]
    suggestions = []
    for suggestion_id, group in enumerate(ranked, start=1):
        bbox = padded_union(group, frame_width, frame_height)
        track_count = len(group["tracks"])
        suggestions.append(
            {
                "id": suggestion_id,
                "bbox": bbox,
                "normalized_bbox": [
                    round(bbox[0] / frame_width, 6),
                    round(bbox[1] / frame_height, 6),
                    round(bbox[2] / frame_width, 6),
                    round(bbox[3] / frame_height, 6),
                ],
                "score": round(group_score(group), 6),
                "track_count": track_count,
                "detection_count": sum(
                    track["detection_count"] for track in group["tracks"]
                ),
                "reason": (
                    "frequent repeated text region"
                    if track_count > 1
                    else "persistent text region"
                ),
            }
        )
    return {
        "frame_width": frame_width,
        "frame_height": frame_height,
        "suggestions": suggestions,
    }


def main() -> None:
    args = parse_args()
    tracks = json.loads(args.tracks.expanduser().resolve().read_text(encoding="utf-8"))
    output = suggest_rois(tracks, args.frame_width, args.frame_height)
    output_path = args.output.expanduser().resolve()
    output_path.write_text(
        json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
