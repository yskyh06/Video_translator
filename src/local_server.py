import argparse
import json
import math
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from chunk_processor import (
    DEFAULT_CHUNK_SECONDS,
    DEFAULT_MODEL,
    default_translation_python,
)
from chunk_scheduler import ChunkScheduler, parse_roi, positive_float
from live_frame_processor import LiveFrameProcessor
from live_translation_client import LiveTranslationClient


MODEL_DEFINITIONS = (
    {
        "id": DEFAULT_MODEL,
        "label": "Hy-MT2 1.8B (빠름 · 권장)",
        "recommended": True,
        "recommended_vram_gb": 6,
    },
    {
        "id": "tencent/Hy-MT2-7B",
        "label": "Hy-MT2 7B (고품질)",
        "recommended": False,
        "recommended_vram_gb": 16,
    },
)


def huggingface_cache_root() -> Path:
    explicit = os.environ.get("HF_HUB_CACHE")
    if explicit:
        return Path(explicit).expanduser()
    hf_home = os.environ.get("HF_HOME")
    if hf_home:
        return Path(hf_home).expanduser() / "hub"
    return Path.home() / ".cache" / "huggingface" / "hub"


def model_is_cached(model_id: str) -> bool:
    model_dir = huggingface_cache_root() / f"models--{model_id.replace('/', '--')}"
    snapshots = model_dir / "snapshots"
    try:
        return snapshots.is_dir() and any(path.is_dir() for path in snapshots.iterdir())
    except OSError:
        return False


def build_model_catalog(selected_model: str) -> list[dict]:
    definitions = list(MODEL_DEFINITIONS)
    if selected_model not in {item["id"] for item in definitions}:
        definitions.insert(
            0,
            {
                "id": selected_model,
                "label": selected_model,
                "recommended": False,
                "recommended_vram_gb": None,
            },
        )
    catalog = []
    for definition in definitions:
        selected = definition["id"] == selected_model
        installed = selected or model_is_cached(definition["id"])
        catalog.append(
            {
                **definition,
                "provider": "local_hymt",
                "installed": installed,
                "selectable": installed,
                "selected": selected,
                "status": "selected" if selected else ("installed" if installed else "download_required"),
            }
        )
    return catalog


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Serve chunk translations to the browser extension."
    )
    parser.add_argument("--video", type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--roi", type=parse_roi)
    parser.add_argument(
        "--roi-suggestions",
        type=Path,
        help="ROI suggestions JSON (defaults to output-dir/roi_suggestions.json)",
    )
    parser.add_argument(
        "--ocr-lang", choices=("multi", "ja", "en", "ko"), default="multi"
    )
    parser.add_argument("--source-lang", default="auto")
    parser.add_argument("--target-lang", default="ko")
    parser.add_argument("--chunk-size", type=positive_float, default=DEFAULT_CHUNK_SECONDS)
    parser.add_argument("--ocr-interval", type=positive_float, default=0.5)
    parser.add_argument("--max-gap", type=positive_float, default=1.0)
    parser.add_argument("--provider", choices=("local_hymt",), default="local_hymt")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--translation-python", type=Path)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--control-token", default=None, help=argparse.SUPPRESS)
    return parser.parse_args()


def parse_time(value: str | None) -> float:
    if value is None:
        raise ValueError("time is required")
    current_time = float(value)
    if not math.isfinite(current_time) or current_time < 0:
        raise ValueError("time must be a finite non-negative number")
    return current_time


def groups_for_time(path: Path, current_time: float) -> list[dict]:
    groups = json.loads(path.read_text(encoding="utf-8"))
    return [
        group
        for group in groups
        if float(group["start"]) <= current_time <= float(group["end"])
    ]


def load_roi_suggestions(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    suggestions = data.get("suggestions", [])
    if not isinstance(suggestions, list):
        raise ValueError(f"Invalid ROI suggestions: {path}")
    return suggestions[:3]


class LocalTranslationServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(
        self,
        address: tuple[str, int],
        scheduler: ChunkScheduler | None,
        live_processor: LiveFrameProcessor | None = None,
        roi: tuple[int, int, int, int] | None = None,
        roi_suggestions: list[dict] | None = None,
        model_catalog: list[dict] | None = None,
        control_token: str | None = None,
    ) -> None:
        super().__init__(address, LocalRequestHandler)
        self.scheduler = scheduler
        self.live_processor = live_processor
        self.roi = roi
        self.roi_suggestions = roi_suggestions or []
        self.model_catalog = model_catalog or build_model_catalog(DEFAULT_MODEL)
        self.control_token = control_token

    def models(self) -> list[dict]:
        current_model = None
        if self.live_processor is not None:
            current_model = self.live_processor.language_config().get("model")
        return [
            {**item, "selected": item["id"] == current_model}
            for item in self.model_catalog
        ]


class LocalRequestHandler(BaseHTTPRequestHandler):
    server: LocalTranslationServer

    def log_message(self, format: str, *args) -> None:
        return

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status_code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, status_code: int, error: Exception) -> None:
        self.send_json(
            status_code,
            {"status": "error", "error": type(error).__name__, "message": str(error)},
        )

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            self.send_json(200, {"status": "ok"})
            return
        if parsed.path == "/models":
            models = self.server.models()
            selected = next((item["id"] for item in models if item["selected"]), None)
            self.send_json(
                200,
                {"status": "ok", "current_model": selected, "models": models},
            )
            return
        if parsed.path == "/live/config":
            roi = self.server.roi
            language_config = (
                self.server.live_processor.language_config()
                if self.server.live_processor is not None
                else {}
            )
            self.send_json(
                200,
                {
                    "status": "ok",
                    "roi": list(roi) if roi is not None else None,
                    "suggestions": self.server.roi_suggestions,
                    **language_config,
                },
            )
            return
        if parsed.path == "/live/status":
            if self.server.live_processor is None:
                self.send_json(503, {"status": "unavailable"})
            else:
                self.send_json(200, self.server.live_processor.status())
            return
        if parsed.path != "/translation":
            self.send_json(404, {"status": "error", "message": "not found"})
            return
        try:
            values = parse_qs(parsed.query)
            current_time = parse_time(values.get("time", [None])[0])
            if self.server.scheduler is None:
                self.send_json(
                    200, self.server.live_processor.translation_for_time(current_time)
                )
                return
            if current_time > self.server.scheduler.duration:
                raise ValueError("time is beyond video duration")
            result_path = self.server.scheduler.get_translation_for_time(current_time)
            if result_path is None:
                self.send_json(200, {"status": "pending"})
                return
            groups = groups_for_time(result_path, current_time)
            if groups:
                self.send_json(200, {"status": "ready", "groups": groups})
            else:
                self.send_json(200, {"status": "empty"})
        except (ValueError, TypeError) as error:
            self.send_error_json(400, error)
        except (OSError, json.JSONDecodeError, KeyError) as error:
            self.send_error_json(500, error)

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if path not in {"/playback", "/frame", "/live/config", "/shutdown"}:
            self.send_json(404, {"status": "error", "message": "not found"})
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            size_limit = 16 * 1024 * 1024 if path == "/frame" else 4096
            if content_length <= 0 or content_length > size_limit:
                raise ValueError("invalid request body size")
            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
            if path == "/shutdown":
                if (
                    self.server.control_token is None
                    or payload.get("control_token") != self.server.control_token
                ):
                    self.send_json(403, {"status": "error", "message": "forbidden"})
                    return
                self.send_json(200, {"status": "stopping"})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            if path == "/live/config":
                if self.server.live_processor is None:
                    self.send_json(503, {"status": "unavailable"})
                    return
                current_model = self.server.live_processor.language_config().get("model")
                requested_model = str(payload.get("model") or current_model or "").strip()
                model = next(
                    (item for item in self.server.models() if item["id"] == requested_model),
                    None,
                )
                if model is None:
                    raise ValueError(f"Unsupported translation model: {requested_model}")
                if not model["selectable"]:
                    raise ValueError(
                        f"Translation model is not installed: {requested_model}"
                    )
                config = self.server.live_processor.configure_languages(
                    str(payload["source_lang"]),
                    str(payload["target_lang"]),
                    requested_model,
                )
                self.send_json(200, {"status": "ok", **config})
                return
            if path == "/frame":
                if self.server.live_processor is None:
                    self.send_json(503, {"status": "unavailable"})
                    return
                result = self.server.live_processor.process(payload)
                self.send_json(202, {"status": "accepted", **result})
                return
            current_time = parse_time(payload.get("current_time"))
            if self.server.scheduler is None:
                self.send_json(
                    200,
                    {"status": "live_mode", "current_time": current_time},
                )
                return
            if current_time > self.server.scheduler.duration:
                raise ValueError("current_time is beyond video duration")
            self.server.scheduler.set_current_time(current_time)
            chunk = self.server.scheduler.active_chunk
            self.send_json(
                202,
                {
                    "status": "accepted",
                    "current_time": current_time,
                    "chunk": chunk.chunk_id if chunk is not None else None,
                },
            )
        except (ValueError, TypeError, KeyError, json.JSONDecodeError) as error:
            self.send_error_json(400, error)
        except Exception as error:
            self.send_error_json(500, error)


def main() -> None:
    args = parse_args()
    if not 1 <= args.port <= 65535:
        raise ValueError("--port must be between 1 and 65535")
    source_dir = Path(__file__).resolve().parent
    project_dir = source_dir.parent
    output_dir = args.output_dir.expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    suggestions_path = (
        args.roi_suggestions.expanduser().resolve()
        if args.roi_suggestions is not None
        else output_dir / "roi_suggestions.json"
    )
    roi_suggestions = load_roi_suggestions(suggestions_path)
    translation_python = (
        args.translation_python.expanduser().resolve()
        if args.translation_python is not None
        else default_translation_python(project_dir)
    )
    if not translation_python.is_file():
        raise FileNotFoundError(f"Translation Python not found: {translation_python}")
    args.translation_python = translation_python

    scheduler = ChunkScheduler(args) if args.video is not None else None
    live_translator = LiveTranslationClient(
        translation_python,
        source_dir / "live_translation_worker.py",
        args.provider,
        args.model,
        args.source_lang,
        args.target_lang,
    )
    live_processor = LiveFrameProcessor(
        args.ocr_lang, max_gap=args.max_gap, translator=live_translator
    )
    server = LocalTranslationServer(
        (args.host, args.port),
        scheduler,
        live_processor=live_processor,
        roi=args.roi,
        roi_suggestions=roi_suggestions,
        model_catalog=build_model_catalog(args.model),
        control_token=args.control_token,
    )
    if scheduler is None:
        print("Local server mode: live-only", flush=True)
    else:
        print("Local server mode: video", flush=True)
        print(f"Video: {scheduler.video_path}", flush=True)
    print(f"Local translation server: http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        live_processor.close()
        if scheduler is not None:
            scheduler.close()


if __name__ == "__main__":
    main()
