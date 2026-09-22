import argparse
import json
from pathlib import Path

from translation_worker import representative_detection


MIN_TIME_OVERLAP_RATIO = 0.70
TIMESTAMP_FALLBACK_TOLERANCE = 0.10
MIN_HEIGHT_RATIO = 0.65
MAX_SAME_LINE_OVERLAP_RATIO = 0.35
MAX_VERTICAL_GAP_HEIGHT_RATIO = 1.50
MIN_HORIZONTAL_OVERLAP_RATIO = 0.20
MAX_CENTER_X_WIDTH_RATIO = 0.50
MAX_GROUP_LINES = 3


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Group simultaneous subtitle tracks into multiline subtitles."
    )
    parser.add_argument("--tracks", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    return parser.parse_args()


def bbox_bounds(bbox: list) -> tuple[float, float, float, float]:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        return tuple(float(value) for value in bbox)
    xs = [float(point[0]) for point in bbox]
    ys = [float(point[1]) for point in bbox]
    return min(xs), min(ys), max(xs), max(ys)


def track_times(track: dict) -> list[float]:
    timestamps = track.get("timestamps") or []
    if timestamps:
        return [float(timestamp) for timestamp in timestamps]
    return [float(track["start"]), float(track["end"])]


def temporal_overlap_ratio(first: dict, second: dict) -> float:
    first_start, first_end = float(first["start"]), float(first["end"])
    second_start, second_end = float(second["start"]), float(second["end"])
    first_duration = max(0.0, first_end - first_start)
    second_duration = max(0.0, second_end - second_start)

    if first_duration > 0.0 and second_duration > 0.0:
        intersection = max(0.0, min(first_end, second_end) - max(first_start, second_start))
        return intersection / min(first_duration, second_duration)

    if first_duration == 0.0 and second_duration > 0.0:
        return 1.0 if second_start <= first_start <= second_end else 0.0
    if second_duration == 0.0 and first_duration > 0.0:
        return 1.0 if first_start <= second_start <= first_end else 0.0

    closest = min(
        abs(first_time - second_time)
        for first_time in track_times(first)
        for second_time in track_times(second)
    )
    return 1.0 if closest <= TIMESTAMP_FALLBACK_TOLERANCE else 0.0


def geometry_matches(first: dict, second: dict) -> bool:
    ax1, ay1, ax2, ay2 = first["bounds"]
    bx1, by1, bx2, by2 = second["bounds"]
    first_width, first_height = max(ax2 - ax1, 1.0), max(ay2 - ay1, 1.0)
    second_width, second_height = max(bx2 - bx1, 1.0), max(by2 - by1, 1.0)

    height_ratio = min(first_height, second_height) / max(first_height, second_height)
    if height_ratio < MIN_HEIGHT_RATIO:
        return False

    vertical_overlap = max(0.0, min(ay2, by2) - max(ay1, by1))
    vertical_overlap_ratio = vertical_overlap / min(first_height, second_height)
    if vertical_overlap_ratio > MAX_SAME_LINE_OVERLAP_RATIO:
        return False

    vertical_gap = max(0.0, max(ay1, by1) - min(ay2, by2))
    average_height = (first_height + second_height) / 2.0
    if vertical_gap > MAX_VERTICAL_GAP_HEIGHT_RATIO * average_height:
        return False

    horizontal_overlap = max(0.0, min(ax2, bx2) - max(ax1, bx1))
    horizontal_overlap_ratio = horizontal_overlap / min(first_width, second_width)
    center_distance = abs((ax1 + ax2) / 2.0 - (bx1 + bx2) / 2.0)
    center_aligned = center_distance <= MAX_CENTER_X_WIDTH_RATIO * max(
        first_width, second_width
    )
    return (
        horizontal_overlap_ratio >= MIN_HORIZONTAL_OVERLAP_RATIO or center_aligned
    )


def tracks_match(first: dict, second: dict) -> bool:
    return (
        temporal_overlap_ratio(first["track"], second["track"])
        >= MIN_TIME_OVERLAP_RATIO
        and geometry_matches(first, second)
    )


def prepare_track(track: dict) -> dict:
    text, bbox = representative_detection(track)
    if bbox is None:
        raise ValueError(f'Track {track.get("track_id")} has no representative bbox')
    bounds = bbox_bounds(bbox)
    return {
        "track": track,
        "text": text,
        "bbox": bbox,
        "bounds": bounds,
        "center_y": (bounds[1] + bounds[3]) / 2.0,
    }


def make_group(group_id: int, members: list[dict]) -> dict:
    ordered = sorted(members, key=lambda member: member["center_y"])
    x1 = min(member["bounds"][0] for member in ordered)
    y1 = min(member["bounds"][1] for member in ordered)
    x2 = max(member["bounds"][2] for member in ordered)
    y2 = max(member["bounds"][3] for member in ordered)
    lines = [member["text"] for member in ordered]
    return {
        "group_id": group_id,
        "track_ids": [int(member["track"]["track_id"]) for member in ordered],
        "start": min(float(member["track"]["start"]) for member in ordered),
        "end": max(float(member["track"]["end"]) for member in ordered),
        "source_text": "\n".join(lines),
        "lines": lines,
        "bboxes": [member["bbox"] for member in ordered],
        "bbox": [[x1, y1], [x2, y1], [x2, y2], [x1, y2]],
    }


def group_tracks(tracks: list[dict]) -> list[dict]:
    prepared = [prepare_track(track) for track in tracks]
    prepared.sort(
        key=lambda item: (
            float(item["track"]["start"]),
            item["center_y"],
            int(item["track"]["track_id"]),
        )
    )
    member_groups: list[list[dict]] = []

    for candidate in prepared:
        matching_group = None
        for members in member_groups:
            if len(members) >= MAX_GROUP_LINES:
                continue
            if all(tracks_match(candidate, member) for member in members):
                matching_group = members
                break
        if matching_group is None:
            member_groups.append([candidate])
        else:
            matching_group.append(candidate)

    member_groups.sort(
        key=lambda members: (
            min(float(member["track"]["start"]) for member in members),
            min(member["center_y"] for member in members),
        )
    )
    return [
        make_group(group_id, members)
        for group_id, members in enumerate(member_groups, start=1)
    ]


def main() -> None:
    args = parse_args()
    tracks_path = args.tracks.expanduser().resolve()
    if not tracks_path.is_file():
        raise FileNotFoundError(f"Tracks not found: {tracks_path}")
    tracks = json.loads(tracks_path.read_text(encoding="utf-8"))
    groups = group_tracks(tracks)

    output_path = args.output.expanduser().resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(groups, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Subtitle groups: {len(groups)}")
    print(f"Output: {output_path}")


if __name__ == "__main__":
    main()
