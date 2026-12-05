import assert from "node:assert/strict";
import { checkTranslation } from "../src/translation-check.ts";

// Rule 1: output equal to the source, or Japanese with no Hangul, is rejected as untranslated.
assert.deepEqual(checkTranslation("東京から品川まで", "東京から品川まで", "ko"), { ok: false, reason: "untranslated" });
assert.deepEqual(checkTranslation("東京から品川まで", "東京 から 品川 まで", "ko"), { ok: false, reason: "untranslated" });
assert.deepEqual(checkTranslation("ＡＢＣ駅です", "ABC駅です", "ko"), { ok: false, reason: "untranslated" });
assert.deepEqual(checkTranslation("次は新宿です", "次は新宿でございます", "ko"), { ok: false, reason: "untranslated" });

assert.deepEqual(checkTranslation("次は新宿です", "다음은 신주쿠입니다", "ko"), { ok: true });
assert.deepEqual(checkTranslation("品川駅に到着", "品川역에 도착", "ko"), { ok: true });
assert.deepEqual(checkTranslation("次は新宿です", "Next is Shinjuku", "en"), { ok: true });

// Rule 2: an Arabic number in the source that is missing from the output is rejected as missing_number.
const missingNumber = { ok: false, reason: "missing_number" };
assert.deepEqual(checkTranslation("2004年に開業", "2004년에 개업", "ko"), { ok: true });
assert.deepEqual(checkTranslation("2004年に開業", "2014년에 개업", "ko"), missingNumber);
assert.deepEqual(checkTranslation("3両編成です", "두 량 편성입니다", "ko"), missingNumber);
assert.deepEqual(checkTranslation("５番線", "5번 승강장", "ko"), { ok: true });
assert.deepEqual(checkTranslation("07:47発 新宿行き", "07:47 출발 신주쿠행", "ko"), { ok: true });
assert.deepEqual(checkTranslation("07:47発", "7:47 출발", "ko"), { ok: true });
assert.deepEqual(checkTranslation("1,200円", "1200엔", "ko"), { ok: true });
// Known limits: kanji numerals are not checked, and numbers added by the model are out of scope.
assert.deepEqual(checkTranslation("三両編成", "3량 편성", "ko"), { ok: true });
assert.deepEqual(checkTranslation("次は新宿", "다음은 3번 신주쿠", "ko"), { ok: true });

console.log("translation check: 16 cases passed");
