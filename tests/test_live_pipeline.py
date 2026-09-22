import time
import unittest

from live_frame_processor import LiveFrameProcessor
from live_subtitle_selector import select_live_subtitle_group
from multiline_grouper import group_tracks


def detection(
    timestamp: float,
    text: str,
    y1: float,
    y2: float,
    x1: float = 100,
    x2: float = 300,
) -> dict:
    return {
        "timestamp": timestamp,
        "text": text,
        "confidence": 0.95,
        "bbox": [[x1, y1], [x2, y1], [x2, y2], [x1, y2]],
    }


class FakeTranslator:
    def __init__(self) -> None:
        self.calls = []
        self.source_lang = "ko"
        self.target_lang = "en"

    def translate(self, group: dict) -> dict:
        self.calls.append(group["source_text"])
        return {**group, "translated_text": f'T:{group["source_text"]}'}

    def close(self) -> None:
        return

    def is_alive(self) -> bool:
        return True

    def configure_languages(self, source_lang: str, target_lang: str) -> None:
        self.source_lang = source_lang
        self.target_lang = target_lang


class SelectiveFailTranslator(FakeTranslator):
    def __init__(self, failures_by_text: dict[str, int]) -> None:
        super().__init__()
        self.failures_by_text = failures_by_text.copy()

    def translate(self, group: dict) -> dict:
        text = group["source_text"]
        self.calls.append(text)
        remaining = self.failures_by_text.get(text, 0)
        if remaining:
            self.failures_by_text[text] = remaining - 1
            raise RuntimeError(f"synthetic failure: {text}")
        return {**group, "translated_text": f"T:{text}"}


class LivePipelineTests(unittest.TestCase):
    def setUp(self) -> None:
        self.translator = FakeTranslator()
        self.processor = LiveFrameProcessor(
            "ko", max_gap=1.0, translator=self.translator
        )

    def tearDown(self) -> None:
        self.processor.close()

    def update(self, timestamp: float, detections: list[dict]) -> None:
        with self.processor._state_lock:
            self.processor._update_tracks(timestamp, detections)

    def wait_for_translation(self) -> None:
        deadline = time.monotonic() + 2.0
        while self.processor._translation_queue.unfinished_tasks and time.monotonic() < deadline:
            time.sleep(0.01)

    def test_single_track_finalizes_once_and_is_queryable(self) -> None:
        self.update(0.0, [detection(0.0, "Hello", 100, 130)])
        self.update(0.5, [detection(0.5, "Hello", 100, 130)])
        self.wait_for_translation()
        self.assertEqual(self.processor.translation_for_time(0.5)["status"], "ready")
        self.update(2.0, [])
        self.wait_for_translation()
        result = self.processor.translation_for_time(0.5)
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["groups"][0]["track_ids"], [1])
        self.update(2.5, [])
        self.wait_for_translation()
        self.assertEqual(len(self.translator.calls), 1)

    def test_two_lines_are_translated_as_one_group(self) -> None:
        lines = [
            detection(0.0, "first", 100, 130),
            detection(0.0, "second", 140, 170),
        ]
        self.update(0.0, lines)
        self.update(0.5, [{**item, "timestamp": 0.5} for item in lines])
        self.update(2.0, [])
        self.wait_for_translation()
        self.assertEqual(self.translator.calls, ["first\nsecond"])

    def test_short_ui_line_is_removed_before_multiline_translation(self) -> None:
        lines = [
            detection(0.0, "1D 순방향", 790, 825, 690, 780),
            detection(
                0.0,
                "그 다음 일반열차 정차역인 대구역이 표시되고 있습니다.",
                840,
                880,
                250,
                850,
            ),
        ]
        self.update(0.0, lines)
        self.update(0.5, [{**item, "timestamp": 0.5} for item in lines])
        self.wait_for_translation()

        self.assertEqual(
            self.translator.calls,
            ["그 다음 일반열차 정차역인 대구역이 표시되고 있습니다."],
        )

    def test_similarly_sized_multiline_caption_keeps_both_lines(self) -> None:
        lines = [
            detection(0.0, "This is the first subtitle line", 790, 825, 250, 800),
            detection(0.0, "and this is the second line", 840, 880, 300, 760),
        ]
        self.update(0.0, lines)
        self.update(0.5, [{**item, "timestamp": 0.5} for item in lines])
        self.wait_for_translation()

        self.assertEqual(
            self.translator.calls,
            ["This is the first subtitle line\nand this is the second line"],
        )

    def test_lane_profile_survives_seek_generation_reset(self) -> None:
        for timestamp in (0.0, 0.5, 1.0, 1.5):
            self.update(
                timestamp,
                [detection(timestamp, "stable subtitle", 840, 880, 250, 800)],
            )
        self.assertGreaterEqual(self.processor._subtitle_lane.sample_count, 3)

        with self.processor._state_lock:
            self.processor._reset_generation()

        self.assertGreaterEqual(self.processor._subtitle_lane.sample_count, 3)

    def test_language_change_resets_live_state_and_reloads_ocr_lazily(self) -> None:
        self.update(0.0, [detection(0.0, "기존 자막", 840, 880, 250, 800)])
        self.processor._ocr = object()

        config = self.processor.configure_languages("ja", "ko")

        self.assertEqual(config["ocr_lang"], "ja")
        self.assertEqual(config["source_lang"], "ja")
        self.assertEqual(config["target_lang"], "ko")
        self.assertIsNone(self.processor._ocr)
        self.assertEqual(self.processor.buffered_frames(), [])
        self.assertEqual(self.processor.translation_for_time(0.0)["status"], "empty")

    def test_new_subtitle_style_is_translated_then_learned(self) -> None:
        for timestamp in (0.0, 0.5, 1.0):
            self.update(
                timestamp,
                [detection(timestamp, "departure information", 840, 880, 250, 800)],
            )
        self.assertEqual(self.processor._subtitle_lane.profile_count, 1)
        self.update(2.5, [])

        for timestamp in (3.0, 3.5, 4.0):
            self.update(
                timestamp,
                [detection(timestamp, "special announcement", 360, 400, 250, 800)],
            )
        self.wait_for_translation()

        self.assertIn("special announcement", self.translator.calls)
        self.assertEqual(self.processor._subtitle_lane.profile_count, 2)

    def test_one_off_style_does_not_create_profile(self) -> None:
        for timestamp in (0.0, 0.5, 1.0):
            self.update(
                timestamp,
                [detection(timestamp, "stable subtitle style", 840, 880, 250, 800)],
            )
        self.assertEqual(self.processor._subtitle_lane.profile_count, 1)

        self.update(
            2.0,
            [detection(2.0, "one off upper caption", 360, 400, 250, 800)],
        )
        self.wait_for_translation()

        self.assertIn("one off upper caption", self.translator.calls)
        self.assertEqual(self.processor._subtitle_lane.profile_count, 1)

    def test_seek_generation_hides_old_translation(self) -> None:
        self.update(0.0, [detection(0.0, "old", 100, 130)])
        self.update(2.0, [])
        self.wait_for_translation()
        self.assertEqual(self.processor.translation_for_time(0.0)["status"], "ready")
        with self.processor._state_lock:
            self.processor._reset_generation()
        self.assertNotEqual(self.processor.translation_for_time(0.0)["status"], "ready")

    def test_failed_group_does_not_stop_following_group(self) -> None:
        self.processor.close()
        translator = SelectiveFailTranslator({"bad": 2})
        self.processor = LiveFrameProcessor("ko", max_gap=1.0, translator=translator)
        self.update(0.0, [detection(0.0, "bad", 100, 130)])
        self.update(2.0, [])
        self.wait_for_translation()
        self.update(3.0, [detection(3.0, "good", 100, 130)])
        self.update(5.0, [])
        self.wait_for_translation()
        self.assertEqual(translator.calls, ["bad", "bad", "good"])
        self.assertEqual(self.processor.translation_for_time(3.0)["status"], "ready")
        status = self.processor.status()
        self.assertEqual(status["translation_jobs"]["failed"], 1)
        self.assertEqual(status["translation_jobs"]["translated"], 1)
        self.assertEqual(status["translation_failures"], 2)

    def test_transient_failure_retries_once(self) -> None:
        self.processor.close()
        translator = SelectiveFailTranslator({"retry": 1})
        self.processor = LiveFrameProcessor("ko", max_gap=1.0, translator=translator)
        self.update(0.0, [detection(0.0, "retry", 100, 130)])
        self.update(2.0, [])
        self.wait_for_translation()
        self.assertEqual(translator.calls, ["retry", "retry"])
        self.assertEqual(self.processor.translation_for_time(0.0)["status"], "ready")
        self.assertEqual(self.processor.status()["translation_jobs"]["translated"], 1)

    def test_one_bottom_wide_candidate_wins_over_same_line_ui_fragments(self) -> None:
        detections = [
            detection(0.0, "호차", 900, 940, 100, 150),
            detection(0.0, "야 이런 건 좋네.", 900, 940, 300, 750),
            detection(0.0, "1호차", 900, 940, 800, 900),
        ]
        self.update(0.0, detections)
        self.update(0.5, [{**item, "timestamp": 0.5} for item in detections])
        self.wait_for_translation()

        self.assertEqual(self.translator.calls, ["야 이런 건 좋네."])

    def test_lower_candidate_is_preferred_when_other_evidence_is_similar(self) -> None:
        detections = [
            detection(0.0, "screen label", 300, 340, 200, 700),
            detection(0.0, "actual subtitle", 850, 890, 200, 700),
        ]
        self.update(0.0, detections)
        self.update(0.5, [{**item, "timestamp": 0.5} for item in detections])
        self.wait_for_translation()

        self.assertEqual(self.translator.calls, ["actual subtitle"])

    def test_lower_candidate_beats_wider_more_persistent_upper_text(self) -> None:
        upper_bbox = [[50, 300], [950, 300], [950, 340], [50, 340]]
        lower_bbox = [[250, 850], [750, 850], [750, 890], [250, 890]]
        tracks = [
            {
                "track_id": 1,
                "start": 0.0,
                "end": 1.0,
                "texts": ["station information"] * 3,
                "confidences": [0.95] * 3,
                "bboxes": [upper_bbox] * 3,
                "timestamps": [0.0, 0.5, 1.0],
            },
            {
                "track_id": 2,
                "start": 0.5,
                "end": 1.0,
                "texts": ["actual subtitle"] * 2,
                "confidences": [0.95] * 2,
                "bboxes": [lower_bbox] * 2,
                "timestamps": [0.5, 1.0],
            },
        ]

        selected = select_live_subtitle_group(
            group_tracks(tracks), tracks, 1000, 1000
        )

        self.assertEqual(selected["track_ids"], [2])

    def test_short_subtitle_translates_after_two_samples(self) -> None:
        self.update(0.0, [detection(0.0, "왜?", 850, 890, 450, 550)])
        self.assertEqual(self.translator.calls, [])
        self.update(0.5, [detection(0.5, "왜?", 850, 890, 450, 550)])
        self.wait_for_translation()

        self.assertEqual(self.translator.calls, ["왜?"])

    def test_stronger_successor_suppresses_finalized_ui_fragment(self) -> None:
        ui = detection(0.0, "<이전", 900, 930, 100, 170)
        subtitle = detection(0.5, "실제 하단 자막입니다", 900, 950, 200, 800)
        self.update(0.0, [ui])
        self.update(0.5, [{**ui, "timestamp": 0.5}, subtitle])
        self.wait_for_translation()
        for timestamp in (1.0, 1.5, 2.0):
            self.update(timestamp, [{**subtitle, "timestamp": timestamp}])
        self.wait_for_translation()

        self.assertEqual(self.translator.calls, ["실제 하단 자막입니다"])


if __name__ == "__main__":
    unittest.main()
