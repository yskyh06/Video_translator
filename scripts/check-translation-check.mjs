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

console.log("translation check: 7 cases passed");
