import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

from model_download_worker import download_ocr_model


class FakeOfficialModels:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail

    def get_model_path(self, model_name: str) -> Path:
        if self.fail:
            raise RuntimeError("synthetic download failure")
        model_dir = (
            Path(os.environ["PADDLE_PDX_CACHE_HOME"])
            / "official_models"
            / model_name
        )
        model_dir.mkdir(parents=True)
        (model_dir / "version.txt").write_text("new", encoding="utf-8")
        return model_dir


def fake_paddlex_modules(manager: FakeOfficialModels) -> dict[str, types.ModuleType]:
    modules = {
        name: types.ModuleType(name)
        for name in (
            "paddlex",
            "paddlex.inference",
            "paddlex.inference.utils",
            "paddlex.inference.utils.official_models",
        )
    }
    modules["paddlex.inference.utils.official_models"].official_models = manager
    return modules


class OcrModelUpdateTests(unittest.TestCase):
    def test_update_replaces_model_only_after_staged_download(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            cache_root = Path(directory) / "official_models"
            model_dir = cache_root / "PP-OCRv6_small_det"
            model_dir.mkdir(parents=True)
            (model_dir / "version.txt").write_text("old", encoding="utf-8")

            with mock.patch(
                "model_download_worker.paddlex_model_cache_root",
                return_value=cache_root,
            ), mock.patch.dict(sys.modules, fake_paddlex_modules(FakeOfficialModels())):
                result = download_ocr_model("PP-OCRv6_small_det", update=True)

            self.assertEqual(result, model_dir)
            self.assertEqual((model_dir / "version.txt").read_text(encoding="utf-8"), "new")

    def test_failed_update_keeps_existing_model(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            cache_root = Path(directory) / "official_models"
            model_dir = cache_root / "PP-OCRv6_small_det"
            model_dir.mkdir(parents=True)
            (model_dir / "version.txt").write_text("old", encoding="utf-8")

            with mock.patch(
                "model_download_worker.paddlex_model_cache_root",
                return_value=cache_root,
            ), mock.patch.dict(
                sys.modules,
                fake_paddlex_modules(FakeOfficialModels(fail=True)),
            ):
                with self.assertRaises(RuntimeError):
                    download_ocr_model("PP-OCRv6_small_det", update=True)

            self.assertEqual((model_dir / "version.txt").read_text(encoding="utf-8"), "old")


if __name__ == "__main__":
    unittest.main()
