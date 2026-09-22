import json
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from local_server import LocalTranslationServer


class FakeLiveProcessor:
    def __init__(self) -> None:
        self.source_lang = "ko"
        self.target_lang = "en"
        self.model = "model-fast"

    def language_config(self) -> dict:
        return {
            "ocr_lang": self.source_lang,
            "source_lang": self.source_lang,
            "target_lang": self.target_lang,
            "model": self.model,
            "supported_languages": ["en", "ja", "ko"],
        }

    def configure_languages(
        self, source_lang: str, target_lang: str, model: str | None = None
    ) -> dict:
        if source_lang == target_lang:
            raise ValueError("Source and target languages must be different")
        if source_lang not in {"ko", "en", "ja"} or target_lang not in {"ko", "en", "ja"}:
            raise ValueError("Unsupported language")
        self.source_lang = source_lang
        self.target_lang = target_lang
        if model is not None:
            self.model = model
        return self.language_config()


class LiveLanguageConfigApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.processor = FakeLiveProcessor()
        self.server = LocalTranslationServer(
            ("127.0.0.1", 0),
            None,
            live_processor=self.processor,
            model_catalog=[
                {
                    "id": "model-fast",
                    "label": "Fast",
                    "installed": True,
                    "selectable": True,
                    "selected": True,
                },
                {
                    "id": "model-large",
                    "label": "Large",
                    "installed": True,
                    "selectable": True,
                    "selected": False,
                },
                {
                    "id": "model-missing",
                    "label": "Missing",
                    "installed": False,
                    "selectable": False,
                    "selected": False,
                },
            ],
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def request_json(self, path: str, payload: dict | None = None) -> dict:
        data = None
        headers = {}
        method = "GET"
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
            method = "POST"
        request = Request(self.base_url + path, data=data, headers=headers, method=method)
        with urlopen(request, timeout=2) as response:
            return json.loads(response.read().decode("utf-8"))

    def test_get_and_change_language_pair(self) -> None:
        initial = self.request_json("/live/config")
        self.assertEqual((initial["source_lang"], initial["target_lang"]), ("ko", "en"))

        changed = self.request_json(
            "/live/config", {"source_lang": "ja", "target_lang": "ko"}
        )

        self.assertEqual(changed["status"], "ok")
        self.assertEqual(changed["ocr_lang"], "ja")
        self.assertEqual((changed["source_lang"], changed["target_lang"]), ("ja", "ko"))

    def test_list_and_change_translation_model(self) -> None:
        models = self.request_json("/models")
        self.assertEqual(models["current_model"], "model-fast")
        self.assertEqual(len(models["models"]), 3)

        changed = self.request_json(
            "/live/config",
            {"source_lang": "ko", "target_lang": "en", "model": "model-large"},
        )
        self.assertEqual(changed["model"], "model-large")
        self.assertEqual(self.request_json("/models")["current_model"], "model-large")

    def test_uninstalled_model_is_rejected(self) -> None:
        with self.assertRaises(HTTPError) as caught:
            self.request_json(
                "/live/config",
                {"source_lang": "ko", "target_lang": "en", "model": "model-missing"},
            )
        self.assertEqual(caught.exception.code, 400)

    def test_same_language_pair_returns_api_error(self) -> None:
        with self.assertRaises(HTTPError) as caught:
            self.request_json(
                "/live/config", {"source_lang": "en", "target_lang": "en"}
            )
        self.assertEqual(caught.exception.code, 400)


if __name__ == "__main__":
    unittest.main()
