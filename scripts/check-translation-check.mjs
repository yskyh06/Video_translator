import assert from "node:assert/strict";
import { checkTranslation, translateWithRetry } from "../src/translation-check.ts";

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

// Rule 3: empty, error, or rejected output is retried once; a second failure shows the marked source.
// The fake model returns replies[attempt - 1]; an Error reply is thrown. A third reply proves no third call.
function fakeModel(...replies) {
  const attempts = [];
  const generate = async (attempt) => {
    attempts.push(attempt);
    const reply = replies[attempt - 1];
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { generate, attempts };
}
const src = "次は新宿です";
const good = "다음은 신주쿠입니다";
const ok = (calls, source = src, text = good) => ({ text, fallback: false, calls, context: { source, translation: text } });
const fellBack = (reason, calls, source = src) => ({ text: `[원문] ${source}`, fallback: true, reason, calls, context: undefined });

async function run(source, ...replies) {
  const model = fakeModel(...replies, good);
  const outcome = await translateWithRetry(source, "ko", model.generate);
  assert.ok(model.attempts.length <= 2, "the model is called at most twice"); // J
  assert.equal(outcome.calls, model.attempts.length);
  return outcome;
}

assert.deepEqual(await run(src, good), ok(1)); // A
assert.deepEqual(await run(src, "", good), ok(2)); // B
assert.deepEqual(await run(src, "   ", good), ok(2)); // C
assert.deepEqual(await run(src, new Error("gpu"), good), ok(2)); // D
assert.deepEqual(await run(src, src, good), ok(2)); // E
assert.deepEqual(await run("3両編成です", "두 량 편성입니다", "3량 편성입니다"), ok(2, "3両編成です", "3량 편성입니다")); // F
assert.deepEqual(await run(src, "", ""), fellBack("empty", 2)); // G
assert.deepEqual(await run(src, new Error("gpu"), new Error("gpu")), fellBack("error", 2)); // H
assert.deepEqual(await run("3両編成です", "3両編成です", "두 량 편성입니다"), fellBack("missing_number", 2, "3両編成です")); // I
// K: a fallback caption never becomes the previous-caption context (covered by context: undefined above).

console.log("translation check: 25 cases passed");
