import unittest

from translation_worker import is_translatable, translate_tracks


class RecordingProvider:
    name = "test"
    model_name = "test-model"

    def __init__(self) -> None:
        self.calls = []

    def translate(self, text, source_lang, target_lang, context):
        self.calls.append(text)
        return f"translated:{text}"


class TranslationFilterTests(unittest.TestCase):
    def test_numeric_and_symbol_only_text_is_skipped(self) -> None:
        for text in ("123984", "2026", "123,984", "50%", "12:34", "×", "   "):
            with self.subTest(text=text):
                self.assertFalse(is_translatable(text))

    def test_mixed_text_is_kept(self) -> None:
        for text in ("iPhone 18", "50% OFF", "RTX 5070", "가격 1299달러", "熱い"):
            with self.subTest(text=text):
                self.assertTrue(is_translatable(text))

    def test_skipped_group_does_not_block_following_group(self) -> None:
        provider = RecordingProvider()
        groups = [
            {
                "group_id": 1,
                "track_ids": [1],
                "start": 0.0,
                "end": 1.0,
                "source_text": "50%",
                "lines": ["50%"],
            },
            {
                "group_id": 2,
                "track_ids": [2],
                "start": 1.0,
                "end": 2.0,
                "source_text": "50% OFF",
                "lines": ["50% OFF"],
            },
        ]

        translated = translate_tracks(groups, provider, input_type="groups")

        self.assertEqual([item["group_id"] for item in translated], [2])
        self.assertEqual(provider.calls, ["50% OFF"])


if __name__ == "__main__":
    unittest.main()
