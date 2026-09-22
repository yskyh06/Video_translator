import argparse
import json
import sys
import traceback
from pathlib import Path

from translation.providers import (
    FatalTranslationError,
    TranslationContext,
    TranslationProvider,
    create_provider,
)


DEFAULT_MODEL = "tencent/Hy-MT2-1.8B"


def positive_int(value: str) -> int:
    number = int(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be greater than 0")
    return number


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Translate OCR text tracks or subtitle groups.")
    parser.add_argument("--tracks", required=True, type=Path, help="Track or subtitle group JSON")
    parser.add_argument(
        "--input-type", choices=("auto", "tracks", "groups"), default="auto"
    )
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--provider", choices=("local_hymt",), default="local_hymt")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--source-lang", default="auto")
    parser.add_argument("--target-lang", default="ko")
    parser.add_argument("--limit", type=positive_int, help="Translate only the first N tracks")
    return parser.parse_args()


def representative_detection(track: dict) -> tuple[str, list | None]:
    texts = track.get("texts", [])
    confidences = track.get("confidences", [])
    if not texts:
        return "", None

    grouped = {}
    for index, text in enumerate(texts):
        normalized = normalize_source_text(str(text))
        confidence = float(confidences[index]) if index < len(confidences) else 0.0
        grouped.setdefault(normalized, []).append((confidence, index))

    representative_text, detections = max(
        grouped.items(),
        key=lambda item: (
            len(item[1]),
            sum(confidence for confidence, _ in item[1]) / len(item[1]),
            max(confidence for confidence, _ in item[1]),
        ),
    )
    _, index = max(detections)
    bboxes = track.get("bboxes", [])
    bbox = bboxes[index] if index < len(bboxes) else None
    return representative_text, bbox


def normalize_source_text(text: str) -> str:
    return " ".join(text.split())


def normalize_group_text(group: dict) -> str:
    lines = group.get("lines")
    if lines is None:
        lines = str(group.get("source_text", "")).splitlines()
    return "\n".join(
        normalized
        for line in lines
        if (normalized := normalize_source_text(str(line)))
    )


def detect_input_type(items: list[dict], requested: str) -> str:
    if requested != "auto":
        return requested
    if items and "group_id" in items[0] and "source_text" in items[0]:
        return "groups"
    return "tracks"


def representative_input(item: dict, input_type: str) -> tuple[str, list | None]:
    if input_type == "groups":
        return normalize_group_text(item), item.get("bbox")
    return representative_detection(item)


def is_translatable(text: str) -> bool:
    normalized = normalize_source_text(text)
    return bool(normalized and any(character.isalpha() for character in normalized))


def exception_details(error: Exception) -> dict:
    return {
        "type": type(error).__name__,
        "message": str(error),
        "repr": repr(error),
    }


def log_translation_failure(track_id: int, error: Exception) -> None:
    print(
        f"Track {track_id} translation failed: "
        f"{type(error).__name__}: {error}; repr={error!r}",
        file=sys.stderr,
    )
    traceback.print_exc(file=sys.stderr)


def translate_tracks(
    tracks: list[dict],
    provider: TranslationProvider,
    source_lang: str = "auto",
    target_lang: str = "ko",
    input_type: str = "auto",
) -> list[dict]:
    input_type = detect_input_type(tracks, input_type)
    representatives = [representative_input(track, input_type) for track in tracks]
    cache = {}
    output = []

    for index, track in enumerate(tracks):
        source_text, bbox = representatives[index]
        if input_type == "tracks":
            source_text = normalize_source_text(source_text)
        if not is_translatable(source_text):
            continue

        previous_text = (
            normalize_source_text(representatives[index - 1][0]) if index > 0 else None
        )
        next_text = (
            normalize_source_text(representatives[index + 1][0])
            if index + 1 < len(tracks)
            else None
        )
        context = TranslationContext(
            previous_text=previous_text,
            current_text=source_text,
            next_text=next_text,
        )
        cache_key = (
            source_text,
            previous_text,
            next_text,
            source_lang,
            target_lang,
        )
        item = {
            "start": float(track["start"]),
            "end": float(track["end"]),
            "source_text": source_text,
            "translated_text": None,
            "source_lang": source_lang,
            "target_lang": target_lang,
            "provider": provider.name,
            "model": provider.model_name,
        }
        if input_type == "groups":
            item["group_id"] = int(track["group_id"])
            item["track_ids"] = [int(track_id) for track_id in track["track_ids"]]
            item["bboxes"] = track.get("bboxes", [])
        else:
            item["track_id"] = int(track["track_id"])
        if bbox is not None:
            item["bbox"] = bbox

        item_id = track["group_id"] if input_type == "groups" else track["track_id"]
        try:
            if cache_key not in cache:
                print(f"Translating {input_type[:-1]} {item_id}", file=sys.stderr)
                cache[cache_key] = provider.translate(
                    source_text,
                    source_lang,
                    target_lang,
                    context,
                )
            item["translated_text"] = cache[cache_key]
        except FatalTranslationError as error:
            log_translation_failure(int(item_id), error)
            raise
        except Exception as error:
            item["translation_error"] = exception_details(error)
            log_translation_failure(int(item_id), error)
        output.append(item)

    return output


def main() -> None:
    args = parse_args()
    tracks_path = args.tracks.expanduser().resolve()
    if not tracks_path.is_file():
        raise FileNotFoundError(f"Tracks not found: {tracks_path}")
    tracks = json.loads(tracks_path.read_text(encoding="utf-8"))
    if args.limit is not None:
        tracks = tracks[: args.limit]

    provider = create_provider(args.provider, args.model)
    translated = translate_tracks(
        tracks,
        provider,
        source_lang=args.source_lang,
        target_lang=args.target_lang,
        input_type=args.input_type,
    )
    output_path = args.output.expanduser().resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(translated, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Translated tracks: {len(translated)}")
    print(f"Output: {output_path}")


if __name__ == "__main__":
    main()
