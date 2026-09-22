import argparse
import json
import sys

from translation.providers import create_provider
from translation_worker import DEFAULT_MODEL, translate_tracks


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Persistent live translation worker.")
    parser.add_argument("--provider", choices=("local_hymt",), default="local_hymt")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--source-lang", default="auto")
    parser.add_argument("--target-lang", default="ko")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    provider = create_provider(args.provider, args.model)
    print("Live translation provider ready", file=sys.stderr, flush=True)

    for line in sys.stdin:
        try:
            request = json.loads(line)
            if request.get("command") == "close":
                break
            translated = translate_tracks(
                [request["group"]],
                provider,
                source_lang=request.get("source_lang", args.source_lang),
                target_lang=request.get("target_lang", args.target_lang),
                input_type="groups",
            )
            response = {
                "request_id": request.get("request_id"),
                "status": "ok",
                "item": translated[0] if translated else None,
            }
        except Exception as error:
            response = {
                "request_id": request.get("request_id") if "request" in locals() else None,
                "status": "error",
                "error": type(error).__name__,
                "message": str(error),
            }
        print(json.dumps(response, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
