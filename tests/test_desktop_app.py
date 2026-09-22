import tempfile
import unittest
from pathlib import Path
from unittest import mock

from desktop_app import (
    DEFAULT_MODEL,
    LARGE_MODEL,
    available_models,
    build_server_command,
    clear_directory_contents,
    delete_supported_ocr_model_data,
    delete_supported_model_data,
    ocr_model_is_cached,
    paddlex_model_cache_root,
    validate_delete_target,
)


class DesktopAppTests(unittest.TestCase):
    def test_only_small_model_is_available_without_large_cache(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(available_models(Path(directory)), [DEFAULT_MODEL])

    def test_large_model_is_available_when_snapshot_exists(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            snapshots = (
                Path(directory)
                / "models--tencent--Hy-MT2-7B"
                / "snapshots"
                / "revision"
            )
            snapshots.mkdir(parents=True)
            (snapshots / "config.json").write_text("{}", encoding="utf-8")
            (snapshots / "model.safetensors").write_bytes(b"weights")
            self.assertEqual(available_models(Path(directory)), [DEFAULT_MODEL, LARGE_MODEL])

    def test_incomplete_model_download_is_not_available(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            snapshots = (
                Path(directory)
                / "models--tencent--Hy-MT2-7B"
                / "snapshots"
                / "revision"
            )
            snapshots.mkdir(parents=True)
            (snapshots / "config.json").write_text("{}", encoding="utf-8")
            self.assertEqual(available_models(Path(directory)), [DEFAULT_MODEL])

    def test_complete_ocr_model_is_detected(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            model = Path(directory) / "PP-OCRv6_small_det"
            model.mkdir()
            (model / "inference.pdiparams").write_bytes(b"weights")
            (model / "inference.yml").write_text("model: det", encoding="utf-8")
            (model / "inference.json").write_text("{}", encoding="utf-8")

            self.assertTrue(ocr_model_is_cached("PP-OCRv6_small_det", Path(directory)))

    def test_incomplete_or_unknown_ocr_model_is_not_detected(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            model = Path(directory) / "PP-OCRv6_small_rec"
            model.mkdir()
            (model / "inference.yml").write_text("model: rec", encoding="utf-8")

            self.assertFalse(ocr_model_is_cached("PP-OCRv6_small_rec", Path(directory)))
            self.assertFalse(ocr_model_is_cached("unknown", Path(directory)))

    def test_paddlex_cache_root_honors_environment(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            with mock.patch.dict("os.environ", {"PADDLE_PDX_CACHE_HOME": directory}):
                self.assertEqual(
                    paddlex_model_cache_root(),
                    Path(directory) / "official_models",
                )

    def test_server_command_preserves_paths_and_avoids_shell_string(self) -> None:
        command = build_server_command(
            Path("C:/한글 경로/python.exe"),
            Path("C:/project/src/local_server.py"),
            Path("C:/결과 폴더"),
            Path("C:/번역 환경/python.exe"),
            "ja",
            "ko",
            DEFAULT_MODEL,
            8765,
            "secret",
        )
        self.assertIsInstance(command, list)
        self.assertIn("C:\\결과 폴더", command)
        self.assertEqual(command[-2:], ["--control-token", "secret"])

    def test_clear_cache_preserves_target_directory(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            project = Path(directory) / "project"
            target = project / "output" / "live"
            (target / "nested").mkdir(parents=True)
            (target / "result.json").write_text("{}", encoding="utf-8")
            (target / "nested" / "frame.jpg").write_bytes(b"data")

            removed = clear_directory_contents(target, project)

            self.assertEqual(removed, 2)
            self.assertTrue(target.is_dir())
            self.assertEqual(list(target.iterdir()), [])

    def test_project_root_cannot_be_deleted(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            project = Path(directory) / "project"
            project.mkdir()
            with self.assertRaises(ValueError):
                validate_delete_target(project, project)

    def test_desktop_environment_cannot_be_deleted(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            project = Path(directory) / "project"
            desktop_environment = project / ".venv-1"
            desktop_environment.mkdir(parents=True)
            with self.assertRaises(ValueError):
                validate_delete_target(desktop_environment, project)

    def test_delete_models_only_removes_supported_model_directories(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            supported = root / "models--tencent--Hy-MT2-1.8B"
            unrelated = root / "models--another--model"
            supported.mkdir()
            unrelated.mkdir()

            removed = delete_supported_model_data(root)

            self.assertEqual(removed, [supported.resolve()])
            self.assertFalse(supported.exists())
            self.assertTrue(unrelated.exists())

    def test_delete_ocr_models_preserves_unrelated_directories(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            supported = root / "PP-OCRv6_small_det"
            unrelated = root / "another_model"
            supported.mkdir()
            unrelated.mkdir()

            removed = delete_supported_ocr_model_data(root)

            self.assertEqual(removed, [supported.resolve()])
            self.assertFalse(supported.exists())
            self.assertTrue(unrelated.exists())


if __name__ == "__main__":
    unittest.main()
