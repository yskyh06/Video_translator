import assert from "node:assert/strict";
import { isNumericOnlyOcrNoise, reconstructSubtitleUnits, selectSubtitleBlock } from "../src/subtitle-reconstruction.ts";

const line = (text, left, top, right, bottom) => ({
  text,
  poly: [[left, top], [right, top], [right, bottom], [left, bottom]]
});

const wrappedSentence = reconstructSubtitleUnits([
  line("列車の到着時刻や運行情報はJRおでかけネット", 4, 0, 196, 20),
  line("またはJR西日本アプリWESTERからご確認いただけます", 2, 24, 198, 44)
]);
assert.equal(wrappedSentence.length, 1);
assert.equal(
  wrappedSentence[0].text,
  "列車の到着時刻や運行情報はJRおでかけネットまたはJR西日本アプリWESTERからご確認いただけます"
);

const independentSentences = reconstructSubtitleUnits([
  line("臨時列車扱いだからか駅案内放送で列車名は対応していない", 0, 0, 200, 20),
  line("この列車は2両です", 55, 24, 145, 44)
]);
assert.equal(independentSentences.length, 2);

const schedule = reconstructSubtitleUnits([
  line("07:47発 各駅停車 新宿三丁目ゆき", 0, 0, 98, 20),
  line("07:43発 通勤急行 横浜ゆき", 102, 0, 200, 20)
]);
assert.equal(schedule.length, 2);
assert.deepEqual(schedule.map((unit) => unit.kind), ["schedule", "schedule"]);

const threeLineWrap = reconstructSubtitleUnits([
  line("このサービスは", 30, 0, 170, 20),
  line("駅係員またはウェブサイトから", 10, 24, 190, 44),
  line("ご利用いただけます", 35, 48, 165, 68)
]);
assert.equal(threeLineWrap.length, 1);

const selectedSubtitle = selectSubtitleBlock([
  line("JR線系統・退勤", 138, 4, 198, 16),
  line("列車の到着時刻や運行情報はJRおでかけネット", 8, 55, 192, 73),
  line("またはJR西日本アプリWESTERからご確認いただけます", 5, 76, 195, 94)
], { width: 200, height: 100 });
assert.deepEqual(selectedSubtitle.lines.map(({ text }) => text), [
  "列車の到着時刻や運行情報はJRおでかけネット",
  "またはJR西日本アプリWESTERからご確認いただけます"
]);

const anchoredSubtitle = selectSubtitleBlock([
  line("Smoking Area 喫煙所", 0, 5, 200, 25),
  line("乗車口は紫色の札のところでお待ちください", 35, 75, 165, 93)
], { width: 200, height: 100 }, { centerX: 0.5, centerY: 0.84, height: 0.18 });
assert.deepEqual(anchoredSubtitle.lines.map(({ text }) => text), [
  "乗車口は紫色の札のところでお待ちください"
]);
assert.equal(anchoredSubtitle.anchorMatched, true);

const relocatedSubtitle = selectSubtitleBlock([
  line("画面上部へ移動した字幕です", 25, 10, 175, 30)
], { width: 200, height: 100 }, { centerX: 0.5, centerY: 0.85, height: 0.15 });
assert.deepEqual(relocatedSubtitle.lines.map(({ text }) => text), ["画面上部へ移動した字幕です"]);
assert.equal(relocatedSubtitle.anchorMatched, false);

const numericNoiseFiltered = reconstructSubtitleUnits([
  line("120140", 70, 0, 130, 18),
  line("90", 85, 20, 115, 38),
  line("山間部区間を走行していくのでトンネルやカーブが多い", 0, 42, 200, 62)
]);
assert.deepEqual(numericNoiseFiltered.map((unit) => unit.text), [
  "山間部区間を走行していくのでトンネルやカーブが多い"
]);
assert.equal(isNumericOnlyOcrNoise("１２０ １４０"), true);
assert.equal(isNumericOnlyOcrNoise("2004年"), false);
assert.equal(isNumericOnlyOcrNoise("07:47発"), false);

console.log("Subtitle reconstruction checks passed (8 cases).");
