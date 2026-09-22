import argparse
import json
import math
import statistics
from pathlib import Path


MAX_PROFILES = 4
SEED_SCORE_THRESHOLD = 0.82
SEED_POSITION_STABILITY_THRESHOLD = 0.90
FALLBACK_SEED_SCORE_THRESHOLD = 0.76
FALLBACK_SEED_POSITION_STABILITY_THRESHOLD = 0.95
FALLBACK_SEED_MIN_VALID_CHARACTERS = 5
PROFILE_MATCH_THRESHOLD = 0.70


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build adaptive subtitle profiles.")
    parser.add_argument("--tracks", required=True, type=Path, help="Text track JSON file")
    parser.add_argument(
        "--classified", required=True, type=Path, help="Classified track JSON file"
    )
    parser.add_argument("--output", type=Path, help="Path to save profile results")
    parser.add_argument("--frame-width", required=True, type=int)
    parser.add_argument("--frame-height", required=True, type=int)
    return parser.parse_args()


def bbox_geometry(bbox: list) -> tuple[float, float, float, float]:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        x1, y1, x2, y2 = (float(value) for value in bbox)
    else:
        xs = [float(point[0]) for point in bbox]
        ys = [float(point[1]) for point in bbox]
        x1, y1, x2, y2 = min(xs), min(ys), max(xs), max(ys)
    width = max(x2 - x1, 1.0)
    height = max(y2 - y1, 1.0)
    return width, height, (x1 + x2) / 2, (y1 + y2) / 2


def extract_features(
    track: dict, classified: dict, frame_width: int, frame_height: int
) -> dict:
    geometry = [bbox_geometry(bbox) for bbox in track["bboxes"]]
    return {
        "normalized_bbox_height": statistics.fmean(
            height / frame_height for _, height, _, _ in geometry
        ),
        "aspect_ratio": statistics.fmean(
            width / height for width, height, _, _ in geometry
        ),
        "center_x": statistics.fmean(
            center_x / frame_width for _, _, center_x, _ in geometry
        ),
        "center_y": statistics.fmean(
            center_y / frame_height for _, _, _, center_y in geometry
        ),
        "duration": max(0.0, float(track["end"]) - float(track["start"])),
        "screen_position_stability": float(
            classified["screen_position_stability"]
        ),
    }


def is_seed(classified: dict) -> bool:
    text = "".join(str(classified.get("text", "")).split())
    reasons = classified.get("reasons", [])
    letter_ratio = (
        sum(character.isalpha() for character in text) / len(text) if text else 0.0
    )
    excluded_reason = any(
        reason in {"very short text", "numeric/symbol-heavy text"}
        for reason in reasons
    )
    return (
        classified["classification"] == "subtitle"
        and float(classified["subtitle_score"]) >= SEED_SCORE_THRESHOLD
        and float(classified["screen_position_stability"])
        >= SEED_POSITION_STABILITY_THRESHOLD
        and "background-independent motion" in reasons
        and len(text) > 2
        and letter_ratio >= 0.5
        and not excluded_reason
    )


def is_fallback_seed(classified: dict) -> bool:
    text = str(classified.get("text", ""))
    valid_characters = [character for character in text if character.isalnum()]
    reasons = classified.get("reasons", [])
    excluded_reason = any(
        reason in {"very short text", "numeric/symbol-heavy text"}
        for reason in reasons
    )
    return (
        classified["classification"] == "subtitle"
        and float(classified["subtitle_score"]) >= FALLBACK_SEED_SCORE_THRESHOLD
        and float(classified["screen_position_stability"])
        >= FALLBACK_SEED_POSITION_STABILITY_THRESHOLD
        and "background-independent motion" in reasons
        and len(valid_characters) >= FALLBACK_SEED_MIN_VALID_CHARACTERS
        and not excluded_reason
    )


def profile_similarity(profile: dict, features: dict) -> float:
    height_score = max(
        0.0,
        1.0
        - abs(
            profile["mean_normalized_bbox_height"]
            - features["normalized_bbox_height"]
        )
        / 0.03,
    )
    aspect_score = max(
        0.0,
        1.0
        - abs(math.log(profile["mean_aspect_ratio"] / features["aspect_ratio"]))
        / 0.70,
    )
    center_x_score = max(
        0.0, 1.0 - abs(profile["mean_center_x"] - features["center_x"]) / 0.20
    )
    center_y_score = max(
        0.0, 1.0 - abs(profile["mean_center_y"] - features["center_y"]) / 0.15
    )
    duration_score = max(
        0.0, 1.0 - abs(profile["mean_duration"] - features["duration"]) / 3.0
    )
    stability_score = max(
        0.0,
        1.0
        - abs(
            profile["mean_screen_position_stability"]
            - features["screen_position_stability"]
        )
        / 0.25,
    )
    return float(
        height_score * 0.25
        + aspect_score * 0.20
        + center_x_score * 0.15
        + center_y_score * 0.20
        + duration_score * 0.10
        + stability_score * 0.10
    )


def create_profile(profile_id: int, features: dict) -> dict:
    return {
        "profile_id": profile_id,
        "mean_normalized_bbox_height": features["normalized_bbox_height"],
        "mean_aspect_ratio": features["aspect_ratio"],
        "mean_center_x": features["center_x"],
        "mean_center_y": features["center_y"],
        "mean_duration": features["duration"],
        "mean_screen_position_stability": features["screen_position_stability"],
        "sample_count": 1,
    }


def update_profile(profile: dict, features: dict) -> None:
    count = int(profile["sample_count"])
    feature_names = {
        "mean_normalized_bbox_height": "normalized_bbox_height",
        "mean_aspect_ratio": "aspect_ratio",
        "mean_center_x": "center_x",
        "mean_center_y": "center_y",
        "mean_duration": "duration",
        "mean_screen_position_stability": "screen_position_stability",
    }
    for profile_name, feature_name in feature_names.items():
        profile[profile_name] = (
            profile[profile_name] * count + features[feature_name]
        ) / (count + 1)
    profile["sample_count"] = count + 1


def build_profiles(feature_rows: list[dict]) -> list[dict]:
    profiles = []
    seed_rows = [row for row in feature_rows if row["seed"]]
    if not seed_rows:
        seed_rows = [row for row in feature_rows if row["fallback_seed"]]
    for row in sorted(
        seed_rows,
        key=lambda row: row["subtitle_score"],
        reverse=True,
    ):
        similarities = [
            profile_similarity(profile, row["features"]) for profile in profiles
        ]
        best_index = max(range(len(profiles)), key=similarities.__getitem__) if profiles else None
        if best_index is not None and similarities[best_index] >= PROFILE_MATCH_THRESHOLD:
            update_profile(profiles[best_index], row["features"])
        elif len(profiles) < MAX_PROFILES:
            profiles.append(create_profile(len(profiles) + 1, row["features"]))
    return profiles


def build_output(
    tracks: list[dict], classified_tracks: list[dict], frame_width: int, frame_height: int
) -> dict:
    if frame_width <= 0 or frame_height <= 0:
        raise ValueError("frame dimensions must be greater than 0")

    classified_by_id = {
        int(classified["track_id"]): classified for classified in classified_tracks
    }
    feature_rows = []
    for track in tracks:
        track_id = int(track["track_id"])
        classified = classified_by_id.get(track_id)
        if classified is None:
            continue
        feature_rows.append(
            {
                "track_id": track_id,
                "subtitle_score": float(classified["subtitle_score"]),
                "seed": is_seed(classified),
                "fallback_seed": is_fallback_seed(classified),
                "features": extract_features(
                    track, classified, frame_width, frame_height
                ),
            }
        )

    profiles = build_profiles(feature_rows)
    track_matches = []
    for row in feature_rows:
        similarities = [
            profile_similarity(profile, row["features"]) for profile in profiles
        ]
        if similarities:
            best_index = max(range(len(profiles)), key=similarities.__getitem__)
            best_profile_id = int(profiles[best_index]["profile_id"])
            best_similarity = float(similarities[best_index])
        else:
            best_profile_id = None
            best_similarity = 0.0
        track_matches.append(
            {
                "track_id": row["track_id"],
                "best_profile_id": best_profile_id,
                "profile_similarity": best_similarity,
            }
        )

    return {"profiles": profiles, "tracks": track_matches}


def load_json(path: Path) -> list[dict]:
    return json.loads(path.expanduser().resolve().read_text(encoding="utf-8"))


def main() -> None:
    args = parse_args()
    output = build_output(
        load_json(args.tracks),
        load_json(args.classified),
        args.frame_width,
        args.frame_height,
    )
    if args.output:
        output_path = args.output.expanduser().resolve()
        output_path.write_text(
            json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
