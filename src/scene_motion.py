import argparse
import json
import math
from pathlib import Path

import cv2
import numpy as np


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Estimate background motion in a video.")
    parser.add_argument("--video", required=True, type=Path, help="Path to one video")
    parser.add_argument("--output", type=Path, help="Path to save motion results as JSON")
    parser.add_argument(
        "--motion-interval",
        type=float,
        default=0.25,
        help="Motion sampling interval in seconds",
    )
    return parser.parse_args()


def invalid_result(from_time: float, to_time: float, matches: int) -> dict:
    return {
        "from": from_time,
        "to": to_time,
        "dx": None,
        "dy": None,
        "matrix": None,
        "matches": matches,
        "inlier_ratio": 0.0,
        "valid": False,
    }


def estimate_motion(
    from_time: float,
    to_time: float,
    previous_keypoints,
    previous_descriptors,
    current_keypoints,
    current_descriptors,
    matcher,
) -> dict:
    if previous_descriptors is None or current_descriptors is None:
        return invalid_result(from_time, to_time, 0)

    pairs = matcher.knnMatch(previous_descriptors, current_descriptors, k=2)
    good_matches = [
        first
        for pair in pairs
        if len(pair) == 2
        for first, second in [pair]
        if first.distance < 0.75 * second.distance
    ]
    match_count = len(good_matches)
    if match_count < 8:
        return invalid_result(from_time, to_time, match_count)

    previous_points = np.float32(
        [previous_keypoints[match.queryIdx].pt for match in good_matches]
    ).reshape(-1, 1, 2)
    current_points = np.float32(
        [current_keypoints[match.trainIdx].pt for match in good_matches]
    ).reshape(-1, 1, 2)
    matrix, inliers = cv2.estimateAffinePartial2D(
        previous_points,
        current_points,
        method=cv2.RANSAC,
        ransacReprojThreshold=3.0,
    )
    if matrix is None or inliers is None:
        return invalid_result(from_time, to_time, match_count)

    inlier_count = int(inliers.sum())
    inlier_ratio = inlier_count / match_count
    scale = math.hypot(float(matrix[0, 0]), float(matrix[0, 1]))
    rotation = abs(math.degrees(math.atan2(float(matrix[1, 0]), float(matrix[0, 0]))))
    if inlier_count < 6 or inlier_ratio < 0.35 or not 0.8 <= scale <= 1.2 or rotation > 15:
        return invalid_result(from_time, to_time, match_count)

    return {
        "from": from_time,
        "to": to_time,
        "dx": float(matrix[0, 2]),
        "dy": float(matrix[1, 2]),
        "matrix": matrix.tolist(),
        "matches": match_count,
        "inlier_ratio": float(inlier_ratio),
        "valid": True,
    }


def analyze_video(video_path: Path, motion_interval: float = 0.25) -> list[dict]:
    if motion_interval <= 0:
        raise ValueError("motion_interval must be greater than 0")

    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        raise RuntimeError(f"Could not open video: {video_path}")

    fps = capture.get(cv2.CAP_PROP_FPS)
    if fps <= 0:
        capture.release()
        raise RuntimeError(f"Could not read video FPS: {video_path}")

    orb = cv2.ORB_create(nfeatures=300)
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    output = []
    frame_index = 0
    next_sample_time = 0.0
    previous_sample = None

    try:
        while True:
            success, frame = capture.read()
            if not success:
                break

            timestamp = frame_index / fps
            if timestamp + 0.5 / fps >= next_sample_time:
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                keypoints, descriptors = orb.detectAndCompute(gray, None)
                sample_time = round(timestamp, 6)

                if previous_sample is not None:
                    output.append(
                        estimate_motion(
                            previous_sample["timestamp"],
                            sample_time,
                            previous_sample["keypoints"],
                            previous_sample["descriptors"],
                            keypoints,
                            descriptors,
                            matcher,
                        )
                    )

                previous_sample = {
                    "timestamp": sample_time,
                    "keypoints": keypoints,
                    "descriptors": descriptors,
                }
                next_sample_time += motion_interval

            frame_index += 1
    finally:
        capture.release()

    return output


def main() -> None:
    args = parse_args()
    video_path = args.video.expanduser().resolve()
    if not video_path.is_file():
        raise FileNotFoundError(f"Video not found: {video_path}")

    results = analyze_video(video_path, args.motion_interval)
    if args.output:
        output_path = args.output.expanduser().resolve()
        output_path.write_text(
            json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
