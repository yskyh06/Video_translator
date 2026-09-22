import io
import json
import unittest
from pathlib import Path
from unittest.mock import patch

from live_translation_client import (
    LiveTranslationClient,
    TranslationWorkerResponseError,
)


class FakeInput(io.StringIO):
    def close(self) -> None:
        return


class FakeProcess:
    def __init__(self, return_code=None, response="") -> None:
        self.return_code = return_code
        self.stdin = FakeInput()
        self.stdout = io.StringIO(response)
        self.terminated = False

    def poll(self):
        return self.return_code

    def terminate(self) -> None:
        self.terminated = True
        self.return_code = -15

    def kill(self) -> None:
        self.return_code = -9

    def wait(self, timeout=None):
        return self.return_code


def group(text: str = "Hello") -> dict:
    return {
        "group_id": 1,
        "track_ids": [1],
        "start": 0.0,
        "end": 1.0,
        "source_text": text,
    }


class LiveTranslationClientTests(unittest.TestCase):
    def create_client(self, processes: list[FakeProcess]) -> LiveTranslationClient:
        patcher = patch(
            "live_translation_client.subprocess.Popen", side_effect=processes
        )
        self.addCleanup(patcher.stop)
        patcher.start()
        return LiveTranslationClient(
            Path("python.exe"),
            Path("worker.py"),
            "local_hymt",
            "model",
            "auto",
            "ko",
        )

    def test_dead_worker_restarts_once_and_retries_request(self) -> None:
        dead = FakeProcess(return_code=7)
        recovered = FakeProcess(
            response='{"request_id": 1, "status": "ok", '
            '"item": {"translated_text": "안녕하세요"}}\n'
        )
        client = self.create_client([dead, recovered])
        self.addCleanup(client.close)

        result = client.translate(group())

        self.assertEqual(result["translated_text"], "안녕하세요")
        self.assertEqual(client.worker_restarts, 1)
        self.assertEqual(client.transport_failures, 1)
        self.assertTrue(client.is_alive())

    def test_model_error_does_not_restart_process(self) -> None:
        process = FakeProcess(
            response='{"request_id": 1, "status": "error", '
            '"error": "RuntimeError", "message": "model failure"}\n'
        )
        client = self.create_client([process])
        self.addCleanup(client.close)

        with self.assertRaises(TranslationWorkerResponseError):
            client.translate(group())

        self.assertEqual(client.worker_restarts, 0)
        self.assertTrue(client.is_alive())

    def test_numeric_group_is_skipped_and_following_group_translates(self) -> None:
        process = FakeProcess(
            response='{"request_id": 1, "status": "ok", '
            '"item": {"translated_text": "translated"}}\n'
        )
        client = self.create_client([process])
        self.addCleanup(client.close)

        self.assertIsNone(client.translate(group("123,984")))
        result = client.translate(group("iPhone 18"))

        self.assertEqual(result["translated_text"], "translated")
        self.assertEqual(client.provider_calls, 1)
        self.assertNotIn("123,984", process.stdin.getvalue())

    def test_language_pair_changes_without_reloading_worker(self) -> None:
        process = FakeProcess(
            response=(
                '{"request_id": 1, "status": "ok", '
                '"item": {"translated_text": "Hello"}}\n'
                '{"request_id": 2, "status": "ok", '
                '"item": {"translated_text": "こんにちは"}}\n'
            )
        )
        client = self.create_client([process])
        self.addCleanup(client.close)

        client.configure_languages("ko", "en")
        first = client.translate(group("안녕하세요"))
        client.configure_languages("en", "ja")
        second = client.translate(group("Hello"))

        requests = [
            json.loads(line)
            for line in process.stdin.getvalue().splitlines()
            if '"group"' in line
        ]
        self.assertEqual(first["source_lang"], "ko")
        self.assertEqual(first["target_lang"], "en")
        self.assertEqual(second["source_lang"], "en")
        self.assertEqual(second["target_lang"], "ja")
        self.assertEqual(requests[0]["source_lang"], "ko")
        self.assertEqual(requests[1]["target_lang"], "ja")
        self.assertEqual(client.worker_restarts, 0)

    def test_same_source_and_target_are_rejected(self) -> None:
        process = FakeProcess()
        client = self.create_client([process])
        self.addCleanup(client.close)

        with self.assertRaises(ValueError):
            client.configure_languages("ko", "ko")

    def test_model_change_restarts_worker_and_clears_cache(self) -> None:
        first = FakeProcess()
        second = FakeProcess()
        client = self.create_client([first, second])
        self.addCleanup(client.close)
        client._cache[("Hello", "auto", "ko")] = {"translated_text": "안녕"}

        client.configure_model("larger-model")

        self.assertEqual(client.model, "larger-model")
        self.assertTrue(first.terminated)
        self.assertEqual(client.worker_restarts, 1)
        self.assertEqual(client._cache, {})


if __name__ == "__main__":
    unittest.main()
