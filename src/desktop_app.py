"""Desktop launcher helpers and the PySide6 entry point.

The dependency-free helpers intentionally live in this module so the OCR
environment can run its unit tests without installing the desktop UI stack.
"""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path


APP_NAME = "Local Video Translator"
DEFAULT_MODEL = "tencent/Hy-MT2-1.8B"
LARGE_MODEL = "tencent/Hy-MT2-7B"
LANGUAGES = {"한국어": "ko", "영어": "en", "일본어": "ja"}
MODEL_LABELS = {
    DEFAULT_MODEL: "Hy-MT2 1.8B (빠름 · 권장)",
    LARGE_MODEL: "Hy-MT2 7B (고품질 · VRAM 16GB 권장)",
}
OCR_MODEL_NAMES = (
    "PP-OCRv6_small_det",
    "PP-OCRv6_small_rec",
    "en_PP-OCRv5_mobile_rec",
    "korean_PP-OCRv5_mobile_rec",
)


def huggingface_cache_root() -> Path:
    explicit = os.environ.get("HF_HUB_CACHE")
    if explicit:
        return Path(explicit).expanduser()
    hf_home = os.environ.get("HF_HOME")
    if hf_home:
        return Path(hf_home).expanduser() / "hub"
    return Path.home() / ".cache" / "huggingface" / "hub"


def paddlex_model_cache_root() -> Path:
    base = Path(os.environ.get("PADDLE_PDX_CACHE_HOME", Path.home() / ".paddlex"))
    return base.expanduser() / "official_models"


def ocr_model_is_cached(model_name: str, cache_root: Path | None = None) -> bool:
    if model_name not in OCR_MODEL_NAMES:
        return False
    model_dir = (cache_root or paddlex_model_cache_root()) / model_name
    return (
        model_dir.is_dir()
        and (model_dir / "inference.pdiparams").is_file()
        and (model_dir / "inference.yml").is_file()
        and (
            (model_dir / "inference.json").is_file()
            or (model_dir / "inference.pdmodel").is_file()
        )
    )


def model_is_cached(model_id: str, cache_root: Path | None = None) -> bool:
    root = cache_root or huggingface_cache_root()
    snapshots = root / f"models--{model_id.replace('/', '--')}" / "snapshots"
    try:
        return snapshots.is_dir() and any(
            _snapshot_has_complete_weights(item)
            for item in snapshots.iterdir()
            if item.is_dir()
        )
    except (OSError, json.JSONDecodeError):
        return False


def _snapshot_has_complete_weights(snapshot: Path) -> bool:
    if not (snapshot / "config.json").is_file():
        return False
    index_files = list(snapshot.glob("*.index.json"))
    if index_files:
        for index_file in index_files:
            data = json.loads(index_file.read_text(encoding="utf-8"))
            weight_files = set(data.get("weight_map", {}).values())
            if weight_files and all((snapshot / name).is_file() for name in weight_files):
                return True
        return False
    return any(snapshot.glob("*.safetensors")) or any(snapshot.glob("pytorch_model*.bin"))


def available_models(cache_root: Path | None = None) -> list[str]:
    models = [DEFAULT_MODEL]
    if model_is_cached(LARGE_MODEL, cache_root):
        models.append(LARGE_MODEL)
    return models


def build_server_command(
    python_path: Path,
    server_path: Path,
    output_dir: Path,
    translation_python: Path,
    source_lang: str,
    target_lang: str,
    model: str,
    port: int,
    control_token: str,
) -> list[str]:
    return [
        str(python_path),
        str(server_path),
        "--output-dir",
        str(output_dir),
        "--ocr-lang",
        source_lang,
        "--source-lang",
        source_lang,
        "--target-lang",
        target_lang,
        "--model",
        model,
        "--translation-python",
        str(translation_python),
        "--port",
        str(port),
        "--control-token",
        control_token,
    ]


def settings_path() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA", Path.home()))
    return base / "LocalVideoTranslator" / "settings.json"


def load_settings(path: Path | None = None) -> dict:
    try:
        return json.loads((path or settings_path()).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def save_settings(data: dict, path: Path | None = None) -> None:
    target = path or settings_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def validate_delete_target(path: Path, project_dir: Path) -> Path:
    target = path.expanduser().resolve()
    forbidden = {
        Path(target.anchor).resolve(),
        Path.home().resolve(),
        project_dir.resolve(),
        project_dir.parent.resolve(),
        (project_dir / "src").resolve(),
        (project_dir / "extension").resolve(),
        (project_dir / ".venv").resolve(),
        (project_dir / ".venv-1").resolve(),
        (project_dir / ".venv-desktop").resolve(),
        (project_dir / ".venv-ocr").resolve(),
        (project_dir / ".venv-translate").resolve(),
    }
    if target in forbidden:
        raise ValueError(f"안전을 위해 이 경로는 삭제할 수 없습니다:\n{target}")
    return target


def clear_directory_contents(path: Path, project_dir: Path) -> int:
    target = validate_delete_target(path, project_dir)
    if not target.exists():
        return 0
    if not target.is_dir():
        raise ValueError(f"결과 저장 경로가 폴더가 아닙니다:\n{target}")
    removed = 0
    for item in target.iterdir():
        if item.is_symlink() or item.is_file():
            item.unlink()
        elif item.is_dir():
            shutil.rmtree(item)
        removed += 1
    return removed


def delete_supported_model_data(cache_root: Path | None = None) -> list[Path]:
    root = (cache_root or huggingface_cache_root()).expanduser().resolve()
    removed = []
    for model_id in MODEL_LABELS:
        model_dir = (root / f"models--{model_id.replace('/', '--')}").resolve()
        if not model_dir.is_relative_to(root) or model_dir == root:
            raise ValueError(f"잘못된 모델 캐시 경로입니다: {model_dir}")
        if model_dir.is_symlink() or model_dir.is_file():
            model_dir.unlink()
            removed.append(model_dir)
        elif model_dir.is_dir():
            shutil.rmtree(model_dir)
            removed.append(model_dir)
    return removed


def delete_supported_ocr_model_data(cache_root: Path | None = None) -> list[Path]:
    root = (cache_root or paddlex_model_cache_root()).expanduser().resolve()
    removed = []
    for model_name in OCR_MODEL_NAMES:
        model_dir = (root / model_name).resolve()
        if not model_dir.is_relative_to(root) or model_dir == root:
            raise ValueError(f"잘못된 OCR 모델 캐시 경로입니다: {model_dir}")
        if model_dir.is_symlink() or model_dir.is_file():
            model_dir.unlink()
            removed.append(model_dir)
        elif model_dir.is_dir():
            shutil.rmtree(model_dir)
            removed.append(model_dir)
    return removed


def main() -> None:
    try:
        from desktop_app_qt import main as qt_main
    except ModuleNotFoundError as error:
        if error.name == "PySide6":
            raise SystemExit(
                "PySide6가 설치된 데스크톱 환경으로 실행하세요: "
                ".venv-1\\Scripts\\python.exe src\\desktop_app.py"
            ) from error
        raise
    qt_main()


if __name__ == "__main__":
    main()
