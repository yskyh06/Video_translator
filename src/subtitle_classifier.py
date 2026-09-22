import argparse
import json
import statistics
from pathlib import Path


SUBTITLE_THRESHOLD = 0.65
UNCERTAIN_THRESHOLD = 0.40
HIGH_MOTION_INDEPENDENCE = 0.75
RELIABLE_MOTION_SAMPLES = 3
LOWER_POSITION_START = 0.50
LOWER_POSITION_FULL = 0.80
POSITION_PRIOR_WEIGHT = 0.05
POSITION_STABILITY_SCALE = 0.10
MOTION_GATE_POSITION_STABILITY = 0.75
STABILITY_GATE_POSITION_STABILITY = 0.90
STABILITY_GATE_SIZE_STABILITY = 0.80
PROFILE_BONUS_START = 0.60
PROFILE_PROMOTION_THRESHOLD = 0.80
PROFILE_MAX_BONUS = 0.05
PROFILE_SEED_SCORE = 0.82
PROFILE_SEED_POSITION_STABILITY = 0.90
LARGE_TEXT_HEIGHT = 0.04
SHORT_TRACK_DURATION = 1.0
ENOUGH_DETECTIONS = 3
GOOD_STABILITY = 0.75
SHORT_FIXED_TEXT_CAP = 0.55


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Classify OCR text tracks.")
    parser.add_argument("--tracks", required=True, type=Path, help="Text track JSON file")
    parser.add_argument(
        "--motion-scores", required=True, type=Path, help="Motion score JSON file"
    )
    parser.add_argument("--profile-results", type=Path, help="Subtitle profile result JSON")
    parser.add_argument("--output", type=Path, help="Path to save classified results")
    parser.add_argument("--frame-width", required=True, type=int)
    parser.add_argument("--frame-height", required=True, type=int)
    return parser.parse_args()


def bbox_size_and_center(bbox: list) -> tuple[float, float, float, float]:
    if len(bbox) == 4 and all(isinstance(value, (int, float)) for value in bbox):
        x1, y1, x2, y2 = (float(value) for value in bbox)
    else:
        xs = [float(point[0]) for point in bbox]
        ys = [float(point[1]) for point in bbox]
        x1, y1, x2, y2 = min(xs), min(ys), max(xs), max(ys)
    return (
        max(x2 - x1, 1.0),
        max(y2 - y1, 1.0),
        (x1 + x2) / 2,
        (y1 + y2) / 2,
    )


def size_stability(sizes: list[tuple[float, float]]) -> float:
    if len(sizes) < 2:
        return 0.0

    widths = [width for width, _ in sizes]
    heights = [height for _, height in sizes]
    aspects = [width / height for width, height in sizes]

    def variation(values: list[float]) -> float:
        mean = statistics.fmean(values)
        return statistics.pstdev(values) / mean if mean else 1.0

    average_variation = statistics.fmean(
        [variation(widths), variation(heights), variation(aspects)]
    )
    return max(0.0, min(1.0, 1.0 - average_variation))


def screen_position_stability(
    centers: list[tuple[float, float]], frame_width: int, frame_height: int
) -> float:
    if len(centers) < 2:
        return 0.0

    movements = [
        (
            ((current[0] - previous[0]) / frame_width) ** 2
            + ((current[1] - previous[1]) / frame_height) ** 2
        )
        ** 0.5
        for previous, current in zip(centers, centers[1:])
    ]
    mean_movement = statistics.fmean(movements)
    return max(0.0, min(1.0, 1.0 - mean_movement / POSITION_STABILITY_SCALE))


def classify_track(
    track: dict, motion_score: dict, frame_width: int, frame_height: int
) -> dict:
    geometry = [bbox_size_and_center(bbox) for bbox in track["bboxes"]]
    sizes = [(width, height) for width, height, _, _ in geometry]
    centers = [(center_x, center_y) for _, _, center_x, center_y in geometry]
    vertical_position = statistics.fmean(center_y for _, center_y in centers) / frame_height
    normalized_height = statistics.fmean(height for _, height in sizes) / frame_height
    duration = max(0.0, float(track["end"]) - float(track["start"]))
    detection_count = len(track["bboxes"])
    stability = size_stability(sizes)
    position_stability = screen_position_stability(centers, frame_width, frame_height)
    independence = max(0.0, min(1.0, float(motion_score["motion_independence"])))
    motion_samples = int(motion_score["motion_samples"])
    representative_index = max(
        range(len(track["texts"])),
        key=lambda index: track["confidences"][index],
    )
    representative_text = str(track["texts"][representative_index])

    score = 0.05
    reasons = []

    motion_reliability = min(1.0, motion_samples / RELIABLE_MOTION_SAMPLES)
    score += 0.25 * independence * motion_reliability
    if independence >= HIGH_MOTION_INDEPENDENCE and motion_reliability > 0:
        reasons.append("background-independent motion")
    elif motion_samples == 0:
        reasons.append("no valid motion samples")

    lower_position_score = max(
        0.0,
        min(
            1.0,
            (vertical_position - LOWER_POSITION_START)
            / (LOWER_POSITION_FULL - LOWER_POSITION_START),
        ),
    )
    score += POSITION_PRIOR_WEIGHT * lower_position_score
    if lower_position_score >= 0.5:
        reasons.append("lower-screen soft prior")

    height_score = min(1.0, normalized_height / LARGE_TEXT_HEIGHT)
    score += 0.15 * height_score
    if normalized_height >= LARGE_TEXT_HEIGHT:
        reasons.append("large text height")

    if duration < SHORT_TRACK_DURATION:
        score -= 0.10
        reasons.append("short duration")
    else:
        score += 0.10 * min(1.0, duration / 2.0)
        reasons.append("sustained duration")

    score += 0.10 * min(1.0, detection_count / ENOUGH_DETECTIONS)
    if detection_count >= ENOUGH_DETECTIONS:
        reasons.append("repeated detections")

    score += 0.15 * stability
    if stability >= GOOD_STABILITY:
        reasons.append("stable bbox size/style")

    compact_text = "".join(representative_text.split())
    letter_ratio = (
        sum(character.isalpha() for character in compact_text) / len(compact_text)
        if compact_text
        else 0.0
    )
    if len(compact_text) <= 2:
        score -= 0.30
        reasons.append("very short text")
    if letter_ratio < 0.5:
        score -= 0.25
        reasons.append("numeric/symbol-heavy text")

    if duration < SHORT_TRACK_DURATION and detection_count < ENOUGH_DETECTIONS:
        score = min(score, SHORT_FIXED_TEXT_CAP)
        reasons.append("short fixed-text guard")

    score = max(0.0, min(1.0, score))
    motion_gate = (
        motion_samples >= RELIABLE_MOTION_SAMPLES
        and independence >= HIGH_MOTION_INDEPENDENCE
        and position_stability >= MOTION_GATE_POSITION_STABILITY
    )
    stability_gate = (
        position_stability >= STABILITY_GATE_POSITION_STABILITY
        and stability >= STABILITY_GATE_SIZE_STABILITY
        and duration >= SHORT_TRACK_DURATION
        and detection_count >= ENOUGH_DETECTIONS
    )
    if score >= SUBTITLE_THRESHOLD and (motion_gate or stability_gate):
        classification = "subtitle"
    elif score >= UNCERTAIN_THRESHOLD:
        classification = "uncertain"
    else:
        classification = "scene_text"

    return {
        "track_id": int(track["track_id"]),
        "text": representative_text,
        "subtitle_score": float(score),
        "classification": classification,
        "screen_position_stability": float(position_stability),
        "reasons": reasons,
    }


def apply_profile_assistance(result: dict, profile_similarity: float | None) -> dict:
    if profile_similarity is None:
        result["profile_similarity"] = 0.0
        result["profile_adjusted"] = False
        return result

    profile_similarity = max(0.0, min(1.0, profile_similarity))
    result["profile_similarity"] = profile_similarity
    result["profile_adjusted"] = False
    if result["classification"] == "subtitle":
        high_confidence_seed = (
            result["subtitle_score"] >= PROFILE_SEED_SCORE
            and result["screen_position_stability"]
            >= PROFILE_SEED_POSITION_STABILITY
            and "background-independent motion" in result["reasons"]
        )
        if high_confidence_seed:
            return result
        if profile_similarity >= PROFILE_BONUS_START:
            result["profile_adjusted"] = True
            result["reasons"].append("profile-supported")
        elif profile_similarity < 0.40:
            result["classification"] = "uncertain"
            result["profile_adjusted"] = True
            result["reasons"].append("profile-rejected")
        return result

    if result["classification"] != "uncertain":
        return result

    guarded_reasons = {"very short text", "numeric/symbol-heavy text"}
    if guarded_reasons.intersection(result["reasons"]):
        return result
    if profile_similarity < PROFILE_BONUS_START:
        return result

    bonus_range = PROFILE_PROMOTION_THRESHOLD - PROFILE_BONUS_START
    bonus_strength = min(
        1.0, (profile_similarity - PROFILE_BONUS_START) / bonus_range
    )
    result["subtitle_score"] = min(
        1.0, result["subtitle_score"] + PROFILE_MAX_BONUS * bonus_strength
    )
    result["profile_adjusted"] = True
    result["reasons"].append("profile-supported")
    if profile_similarity >= PROFILE_PROMOTION_THRESHOLD:
        result["classification"] = "subtitle"
        result["reasons"].append("profile-assisted promotion")
    return result


def classify_tracks(
    tracks: list[dict],
    motion_scores: list[dict],
    frame_width: int,
    frame_height: int,
    profile_results: dict | None = None,
) -> list[dict]:
    if frame_width <= 0 or frame_height <= 0:
        raise ValueError("frame dimensions must be greater than 0")

    scores_by_track = {int(score["track_id"]): score for score in motion_scores}
    profile_matches = profile_results.get("tracks", []) if profile_results else []
    profiles_by_track = {
        int(match["track_id"]): float(match["profile_similarity"])
        for match in profile_matches
    }
    default_motion = {"motion_independence": 0.0, "motion_samples": 0}
    return [
        apply_profile_assistance(
            classify_track(
                track,
                scores_by_track.get(int(track["track_id"]), default_motion),
                frame_width,
                frame_height,
            ),
            profiles_by_track.get(int(track["track_id"])),
        )
        for track in tracks
    ]


def load_json(path: Path) -> list[dict]:
    return json.loads(path.expanduser().resolve().read_text(encoding="utf-8"))


def main() -> None:
    args = parse_args()
    results = classify_tracks(
        load_json(args.tracks),
        load_json(args.motion_scores),
        args.frame_width,
        args.frame_height,
        load_json(args.profile_results) if args.profile_results else None,
    )
    if args.output:
        output_path = args.output.expanduser().resolve()
        output_path.write_text(
            json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
