"""Download supported translation or OCR models into their native caches."""

from __future__ import annotations

import argparse
import os
import shutil
import uuid
from pathlib import Path

from desktop_app import (
    DEFAULT_MODEL,
    LARGE_MODEL,
    OCR_MODEL_NAMES,
    paddlex_model_cache_root,
)


SUPPORTED_MODELS = (DEFAULT_MODEL, LARGE_MODEL)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Download a supported application model")
    models = parser.add_mutually_exclusive_group(required=True)
    models.add_argument("--model", choices=SUPPORTED_MODELS)
    models.add_argument("--ocr-model", choices=OCR_MODEL_NAMES)
    parser.add_argument("--update", action="store_true")
    return parser.parse_args()


def download_translation_model(model_id: str, update: bool) -> Path:
    try:
        from huggingface_hub import snapshot_download
    except ImportError as error:
        raise SystemExit("huggingface_hub가 번역 환경에 설치되어 있지 않습니다.") from error

    return Path(snapshot_download(repo_id=model_id, force_download=update))


def download_ocr_model(model_name: str, update: bool) -> Path:
    cache_root = paddlex_model_cache_root()
    model_dir = cache_root / model_name
    if not update:
        try:
            from paddlex.inference.utils.official_models import official_models
        except ImportError as error:
            raise SystemExit("PaddleX가 OCR 환경에 설치되어 있지 않습니다.") from error
        return Path(official_models.get_model_path(model_name))

    staging_base = cache_root.parent / f".model-update-{uuid.uuid4().hex}"
    previous_cache_home = os.environ.get("PADDLE_PDX_CACHE_HOME")
    os.environ["PADDLE_PDX_CACHE_HOME"] = str(staging_base)
    try:
        from paddlex.inference.utils.official_models import official_models
    except ImportError as error:
        if previous_cache_home is None:
            os.environ.pop("PADDLE_PDX_CACHE_HOME", None)
        else:
            os.environ["PADDLE_PDX_CACHE_HOME"] = previous_cache_home
        raise SystemExit("PaddleX가 OCR 환경에 설치되어 있지 않습니다.") from error

    backup_dir = cache_root / f".{model_name}.update-backup"
    try:
        staged_model = Path(official_models.get_model_path(model_name))
        cache_root.mkdir(parents=True, exist_ok=True)
        if backup_dir.exists():
            shutil.rmtree(backup_dir)
        if model_dir.exists():
            model_dir.rename(backup_dir)
        staged_model.rename(model_dir)
    except Exception:
        if not model_dir.exists() and backup_dir.exists():
            backup_dir.rename(model_dir)
        raise
    else:
        if backup_dir.exists():
            shutil.rmtree(backup_dir)
        return model_dir
    finally:
        if staging_base.exists():
            shutil.rmtree(staging_base, ignore_errors=True)
        if previous_cache_home is None:
            os.environ.pop("PADDLE_PDX_CACHE_HOME", None)
        else:
            os.environ["PADDLE_PDX_CACHE_HOME"] = previous_cache_home


def main() -> None:
    args = parse_args()
    model_name = args.model or args.ocr_model
    print(f"MODEL_DOWNLOAD_START {model_name}", flush=True)
    if args.ocr_model:
        snapshot = download_ocr_model(args.ocr_model, args.update)
    else:
        snapshot = download_translation_model(args.model, args.update)
    print(f"MODEL_DOWNLOAD_COMPLETE {model_name}", flush=True)
    print(f"MODEL_CACHE_PATH {snapshot}", flush=True)


if __name__ == "__main__":
    main()
