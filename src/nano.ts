export type SubtitleKind = "sentence" | "fragment" | "list" | "schedule";

export interface NanoRefinementResult {
  text: string;
  kinds: SubtitleKind[];
}

export type NanoTranslationResult = NanoRefinementResult;

export const NANO_AVAILABILITY_OPTIONS: LanguageModelOptions = {
  expectedInputs: [{ type: "text", languages: ["ja"] }],
  expectedOutputs: [{ type: "text", languages: ["ja"] }]
};

export const NANO_SESSION_OPTIONS: LanguageModelOptions = {
  ...NANO_AVAILABILITY_OPTIONS,
  initialPrompts: [{
    role: "system",
    content: [
      "あなたは映像内の日本語字幕を翻訳前に整える校正器です。翻訳はしません。",
      "各入力行を sentence、fragment、list、schedule のどれかに分類してください。",
      "sentence は意味を変えず最小限だけ校正してください。",
      "fragment、list、schedule は、固有名詞、数字、時刻、順序を保った自然で明確な日本語にしてください。",
      "原文にない情報を推測または追加しないでください。入力行と出力項目の数を必ず同じにしてください。"
    ].join("\n")
  }]
};

const RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    items: {
      type: "array",
      minItems: 1,
      maxItems: 8,
      items: {
        type: "object",
        properties: {
          kind: { enum: ["sentence", "fragment", "list", "schedule"] },
          text: { type: "string", minLength: 1, maxLength: 300 }
        },
        required: ["kind", "text"],
        additionalProperties: false
      }
    }
  },
  required: ["items"],
  additionalProperties: false
};

const NANO_TEXT_LANGUAGES = new Set(["en", "ja", "es", "de", "fr"]);

const LANGUAGE_NAMES: Record<string, string> = {
  de: "German",
  en: "English",
  es: "Spanish",
  fr: "French",
  ja: "Japanese"
};

export function nanoSupportsLanguage(language: string): boolean {
  return NANO_TEXT_LANGUAGES.has(language);
}

async function withIsolatedSession<T>(
  baseSession: LanguageModelSession,
  task: (session: LanguageModelSession) => Promise<T>
): Promise<T> {
  const session = await baseSession.clone();
  try {
    return await task(session);
  } finally {
    session.destroy?.();
  }
}

export function nanoTranslationAvailabilityOptions(
  sourceLanguage: string,
  targetLanguage: string
): LanguageModelOptions {
  return {
    expectedInputs: [{ type: "text", languages: [...new Set(["en", sourceLanguage])] }],
    expectedOutputs: [{ type: "text", languages: [targetLanguage] }]
  };
}

export function nanoTranslationSessionOptions(
  sourceLanguage: string,
  targetLanguage: string
): LanguageModelOptions {
  return {
    ...nanoTranslationAvailabilityOptions(sourceLanguage, targetLanguage),
    initialPrompts: [{
      role: "system",
      content: [
        `Translate video subtitles from ${LANGUAGE_NAMES[sourceLanguage] ?? sourceLanguage} to ${LANGUAGE_NAMES[targetLanguage] ?? targetLanguage}.`,
        "Classify each input line as sentence, fragment, list, or schedule before translating it.",
        "Preserve line count, proper nouns, numbers, times, units, and item order.",
        "Translate labels, lists, and schedules as information layouts instead of forcing them into prose.",
        "Do not infer or add information that is absent from the source."
      ].join("\n")
    }]
  };
}

function numberTokens(text: string): string[] {
  return text.normalize("NFKC").match(/\d+/gu) ?? [];
}

function hasJapaneseText(text: string): boolean {
  return /[\u3040-\u30ff\u3400-\u9fff]/u.test(text);
}

export async function refineJapaneseSubtitle(
  session: LanguageModelSession,
  sourceText: string
): Promise<NanoRefinementResult> {
  const sourceLines = sourceText.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (sourceLines.length === 0) return { text: sourceText, kinds: [] };

  const numberedLines = sourceLines.map((line, index) => `${index + 1}: ${line}`).join("\n");
  const response = await withIsolatedSession(session, (isolatedSession) => isolatedSession.prompt(
    `次のOCR字幕を行ごとに分類し、翻訳しやすい日本語に整えてください。\n\n${numberedLines}`,
    { responseConstraint: RESPONSE_SCHEMA }
  ));
  const parsed = JSON.parse(response) as {
    items?: Array<{ kind?: SubtitleKind; text?: string }>;
  };
  if (!Array.isArray(parsed.items) || parsed.items.length !== sourceLines.length) {
    throw new Error("Gemini Nano가 원문과 다른 줄 수를 반환했습니다.");
  }

  const refinedLines: string[] = [];
  const kinds: SubtitleKind[] = [];
  for (let index = 0; index < sourceLines.length; index += 1) {
    const sourceLine = sourceLines[index]!;
    const item = parsed.items[index];
    const text = item?.text?.trim() ?? "";
    const kind = item?.kind;
    if (!text || !kind || !["sentence", "fragment", "list", "schedule"].includes(kind)) {
      throw new Error("Gemini Nano가 유효하지 않은 자막 정제 결과를 반환했습니다.");
    }
    if (!hasJapaneseText(text) || numberTokens(text).join("|") !== numberTokens(sourceLine).join("|")) {
      throw new Error("Gemini Nano 정제 중 언어 또는 숫자 정보가 달라졌습니다.");
    }
    refinedLines.push(text);
    kinds.push(kind);
  }
  return { text: refinedLines.join("\n"), kinds };
}

export async function translateSubtitleWithNano(
  session: LanguageModelSession,
  sourceText: string,
  targetLanguage: string
): Promise<NanoTranslationResult> {
  const sourceLines = sourceText.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (sourceLines.length === 0) return { text: sourceText, kinds: [] };

  const numberedLines = sourceLines.map((line, index) => `${index + 1}: ${line}`).join("\n");
  const response = await withIsolatedSession(session, (isolatedSession) => isolatedSession.prompt(
    [
      `Translate every numbered subtitle line into ${LANGUAGE_NAMES[targetLanguage] ?? targetLanguage}.`,
      "Return exactly one item for each input line and keep the original order.",
      "",
      numberedLines
    ].join("\n"),
    { responseConstraint: RESPONSE_SCHEMA }
  ));
  const parsed = JSON.parse(response) as {
    items?: Array<{ kind?: SubtitleKind; text?: string }>;
  };
  if (!Array.isArray(parsed.items) || parsed.items.length !== sourceLines.length) {
    throw new Error("Gemini Nano가 원문과 다른 줄 수의 번역을 반환했습니다.");
  }

  const translatedLines: string[] = [];
  const kinds: SubtitleKind[] = [];
  for (let index = 0; index < sourceLines.length; index += 1) {
    const sourceLine = sourceLines[index]!;
    const item = parsed.items[index];
    const text = item?.text?.trim() ?? "";
    const kind = item?.kind;
    if (!text || !kind || !["sentence", "fragment", "list", "schedule"].includes(kind)) {
      throw new Error("Gemini Nano가 유효하지 않은 자막 번역 결과를 반환했습니다.");
    }
    if (numberTokens(text).join("|") !== numberTokens(sourceLine).join("|")) {
      throw new Error("Gemini Nano 번역 중 숫자 정보가 달라졌습니다.");
    }
    translatedLines.push(text);
    kinds.push(kind);
  }
  return { text: translatedLines.join("\n"), kinds };
}
