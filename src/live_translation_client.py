import json
import os
from queue import Empty, Queue
import subprocess
import threading
from pathlib import Path

from translation_worker import is_translatable


TRANSLATION_RESPONSE_TIMEOUT_SECONDS = 180.0
SUPPORTED_LIVE_LANGUAGES = frozenset({"ko", "en", "ja"})


class TranslationWorkerProcessError(RuntimeError):
    pass


class TranslationWorkerTimeoutError(RuntimeError):
    pass


class TranslationWorkerResponseError(RuntimeError):
    pass


def normalized_group_text(group: dict) -> str:
    return "\n".join(" ".join(line.split()) for line in str(group["source_text"]).splitlines())


class LiveTranslationClient:
    def __init__(
        self,
        python_path: Path,
        worker_path: Path,
        provider: str,
        model: str,
        source_lang: str,
        target_lang: str,
    ) -> None:
        self.provider = provider
        self.model = model
        self.source_lang = source_lang
        self.target_lang = target_lang
        self._python_path = python_path
        self._worker_path = worker_path
        environment = os.environ.copy()
        environment["PYTHONUTF8"] = "1"
        self._environment = environment
        self._process = self._start_process()
        self._lock = threading.Lock()
        self._cache: dict[tuple[str, str, str], dict] = {}
        self._request_id = 0
        self.provider_calls = 0
        self.worker_restarts = 0
        self.transport_failures = 0
        self._closed = False

    def _start_process(self):
        return subprocess.Popen(
            [
                str(self._python_path),
                str(self._worker_path),
                "--provider",
                self.provider,
                "--model",
                self.model,
                "--source-lang",
                self.source_lang,
                "--target-lang",
                self.target_lang,
            ],
            shell=False,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=self._environment,
            bufsize=1,
        )

    def is_alive(self) -> bool:
        return not self._closed and self._process.poll() is None

    def _terminate_process(self) -> None:
        if self._process.poll() is None:
            self._process.terminate()
            try:
                self._process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._process.kill()
                self._process.wait(timeout=5)

    def _restart_process(self) -> None:
        self._terminate_process()
        self._process = self._start_process()
        self.worker_restarts += 1

    def _read_response_line(self) -> str:
        assert self._process.stdout is not None
        result: Queue[tuple[bool, object]] = Queue(maxsize=1)

        def read_line() -> None:
            try:
                result.put((True, self._process.stdout.readline()))
            except Exception as error:
                result.put((False, error))

        reader = threading.Thread(target=read_line, daemon=True)
        reader.start()
        try:
            succeeded, value = result.get(timeout=TRANSLATION_RESPONSE_TIMEOUT_SECONDS)
        except Empty as error:
            raise TranslationWorkerTimeoutError(
                f"live translation worker timed out after "
                f"{TRANSLATION_RESPONSE_TIMEOUT_SECONDS:g} seconds"
            ) from error
        if not succeeded:
            raise TranslationWorkerProcessError(
                f"live translation worker stdout failed: {value!r}"
            )
        return str(value)

    def _request_translation(
        self, group: dict, source_lang: str, target_lang: str
    ) -> dict | None:
        return_code = self._process.poll()
        if return_code is not None:
            raise TranslationWorkerProcessError(
                f"live translation worker exited with code {return_code}"
            )
        self._request_id += 1
        request = {
            "request_id": self._request_id,
            "group": group,
            "source_lang": source_lang,
            "target_lang": target_lang,
        }
        try:
            assert self._process.stdin is not None
            self._process.stdin.write(json.dumps(request, ensure_ascii=False) + "\n")
            self._process.stdin.flush()
        except (BrokenPipeError, OSError) as error:
            raise TranslationWorkerProcessError(
                f"live translation worker input failed: {type(error).__name__}"
            ) from error
        response_line = self._read_response_line()
        if not response_line:
            raise TranslationWorkerProcessError(
                "live translation worker returned EOF without a response"
            )
        try:
            response = json.loads(response_line)
        except json.JSONDecodeError as error:
            raise TranslationWorkerProcessError(
                "live translation worker returned invalid JSON"
            ) from error
        if response.get("request_id") != self._request_id:
            raise TranslationWorkerProcessError(
                "live translation worker returned a mismatched response"
            )
        if response.get("status") != "ok":
            raise TranslationWorkerResponseError(
                f'{response.get("error", "TranslationError")}: '
                f'{response.get("message", "unknown error")}'
            )
        self.provider_calls += 1
        return response.get("item")

    def _decorate(
        self,
        group: dict,
        result: dict,
        source_lang: str,
        target_lang: str,
    ) -> dict:
        item = {
            **group,
            "translated_text": result["translated_text"],
            "source_lang": source_lang,
            "target_lang": target_lang,
            "provider": self.provider,
            "model": self.model,
        }
        return item

    def translate(self, group: dict) -> dict | None:
        source_text = normalized_group_text(group)
        if not is_translatable(source_text):
            return None
        with self._lock:
            source_lang = self.source_lang
            target_lang = self.target_lang
            cache_key = (source_text, source_lang, target_lang)
            if cache_key in self._cache:
                return self._decorate(
                    group, self._cache[cache_key], source_lang, target_lang
                )
            item = None
            for attempt in range(2):
                try:
                    item = self._request_translation(
                        group, source_lang, target_lang
                    )
                    break
                except (TranslationWorkerProcessError, TranslationWorkerTimeoutError):
                    self.transport_failures += 1
                    if attempt > 0 or self._closed:
                        raise
                    self._restart_process()
            if item is None:
                return None
            cached = {"translated_text": item["translated_text"]}
            self._cache[cache_key] = cached
            return self._decorate(
                group, cached, source_lang, target_lang
            )

    def configure_languages(self, source_lang: str, target_lang: str) -> None:
        if source_lang not in SUPPORTED_LIVE_LANGUAGES:
            raise ValueError(f"Unsupported source language: {source_lang}")
        if target_lang not in SUPPORTED_LIVE_LANGUAGES:
            raise ValueError(f"Unsupported target language: {target_lang}")
        if source_lang == target_lang:
            raise ValueError("Source and target languages must be different")
        with self._lock:
            if self._closed:
                raise RuntimeError("Translation client is closed")
            self.source_lang = source_lang
            self.target_lang = target_lang

    def configure_model(self, model: str) -> None:
        model = model.strip()
        if not model:
            raise ValueError("Translation model must not be empty")
        with self._lock:
            if self._closed:
                raise RuntimeError("Translation client is closed")
            if model == self.model:
                return
            self.model = model
            self._cache.clear()
            self._restart_process()

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
            if self._process.poll() is not None:
                return
            try:
                assert self._process.stdin is not None
                self._process.stdin.write('{"command":"close"}\n')
                self._process.stdin.flush()
                self._process.wait(timeout=5)
            except (BrokenPipeError, OSError, subprocess.TimeoutExpired):
                self._terminate_process()
