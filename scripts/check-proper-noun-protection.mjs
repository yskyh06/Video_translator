import assert from "node:assert/strict";
import {
  safeProperNouns,
  translateWithProperNounMappings,
  translateWithProtectedProperNouns
} from "../src/proper-noun-protection.ts";

const source = "西九州新幹線N700S指定席車両には各座席にコンセントがある";
const translations = new Map([
  ["西九州新幹線", "서큐슈 신칸센"],
  ["N700S", "N700S"]
]);

const protectedResult = await translateWithProtectedProperNouns(source, [
  { text: "西九州", kind: "place" },
  { text: "西九州新幹線", kind: "route" },
  { text: "N700S", kind: "vehicle" }
], async (text) => translations.get(text) ?? text
  .replace("ZXQPN0ZXQ", "ZXQPN0ZXQ")
  .replace("ZXQPN1ZXQ", "ZXQPN1ZXQ"));

assert.deepEqual(protectedResult.mappings, [
  { source: "西九州新幹線", target: "서큐슈 신칸센" },
  { source: "N700S", target: "N700S" }
]);
assert.ok(protectedResult.text.includes("서큐슈 신칸센"));
assert.ok(protectedResult.text.includes("N700S"));
assert.equal(protectedResult.text.includes("ZXQPN"), false);

await assert.rejects(
  translateWithProtectedProperNouns(source, [
    { text: "西九州新幹線", kind: "route" }
  ], async (text) => text === "西九州新幹線" ? "서큐슈 신칸센" : text.replace("ZXQPN0ZXQ", "번역기가 지운 표식")),
  /보호 표식을 보존하지 않았습니다/u
);

assert.deepEqual(safeProperNouns("二俣川まで5駅", [
  { text: "二俣川", kind: "place" },
  { text: "5駅", kind: "route" },
  { text: "駅", kind: "place" }
]), [{ text: "二俣川", kind: "place" }]);

const cachedResult = await translateWithProperNounMappings(
  "二俣川まで5駅",
  [{ source: "二俣川", target: "후타마타가와" }],
  async (text) => text.replace("ZXQPN0ZXQ", "ZXQPN0ZXQ")
);
assert.ok(cachedResult.text.includes("후타마타가와"));

console.log("Proper-noun protection checks passed (4 cases).");
