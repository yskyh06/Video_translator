import type { SubtitleUnit } from "./subtitle-reconstruction";

export interface TranslationRouteInput {
  text: string;
  units: readonly SubtitleUnit[];
  averageScore: number;
}

export interface TranslationRouteDecision {
  useNano: boolean;
  reasons: string[];
  riskScore: number;
}

const COMPLETE_JAPANESE_ENDING = /(?:[。！？!?]|です|ます|でした|ました|ください|ません|ない|いる|ある|なる|れる|られる)$/u;
const LATIN_TOKEN = /[A-Za-z][A-Za-z0-9._-]{1,}/u;
const SUSPICIOUS_CHARACTER = /[�□■◆◇]|\uFFFD/u;

export function chooseTranslationRoute(input: TranslationRouteInput): TranslationRouteDecision {
  const normalized = input.text.normalize("NFKC").trim();
  const readable = [...normalized].filter((character) => /[\p{L}\p{N}]/u.test(character)).length;
  const reasons: string[] = [];
  let riskScore = 0;

  if (input.averageScore < 0.76) {
    riskScore += 2;
    reasons.push("low-confidence");
  }
  if (LATIN_TOKEN.test(normalized)) {
    riskScore += 2;
    reasons.push("latin-token");
  }
  if (input.units.some((unit) => unit.kind === "schedule" || unit.kind === "list")) {
    riskScore += 2;
    reasons.push("structured-caption");
  }
  if (SUSPICIOUS_CHARACTER.test(normalized)) {
    riskScore += 2;
    reasons.push("suspicious-character");
  }
  if (readable > 0 && readable <= 7) {
    riskScore += 1;
    reasons.push("short-fragment");
  }
  if (input.units.length >= 2) {
    riskScore += 1;
    reasons.push("multiple-units");
  }
  if (normalized && !COMPLETE_JAPANESE_ENDING.test(normalized)) {
    riskScore += 1;
    reasons.push("unfinished-ending");
  }

  return { useNano: riskScore >= 2, reasons, riskScore };
}
