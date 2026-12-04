import assert from "node:assert/strict";
import { chooseTranslationRoute } from "../src/translation-routing.ts";

const sentence = (text) => ({ kind: "sentence", text, sourceLines: [text] });

assert.equal(chooseTranslationRoute({
  text: "乗車口は紫色の札のところでお待ちください",
  units: [sentence("乗車口は紫色の札のところでお待ちください")],
  averageScore: 0.94
}).useNano, false);

assert.equal(chooseTranslationRoute({
  text: "JR West JapanアプリWESTERから確認できます",
  units: [sentence("JR West JapanアプリWESTERから確認できます")],
  averageScore: 0.93
}).useNano, true);

assert.equal(chooseTranslationRoute({
  text: "07:47発 各駅停車 新宿三丁目ゆき",
  units: [{ kind: "schedule", text: "07:47発 各駅停車 新宿三丁目ゆき", sourceLines: ["07:47発 各駅停車 新宿三丁目ゆき"] }],
  averageScore: 0.92
}).useNano, true);

assert.equal(chooseTranslationRoute({
  text: "次は西大井です",
  units: [sentence("次は西大井です")],
  averageScore: 0.68
}).useNano, true);

console.log("Translation routing checks passed (4 cases).");
