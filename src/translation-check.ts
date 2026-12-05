export type TranslationRejectReason = "untranslated" | "missing_number";

export type TranslationCheck = { ok: true } | { ok: false; reason: TranslationRejectReason };

export type TranslationFallbackReason = "empty" | "error" | TranslationRejectReason;

export type TranslationOutcome =
  | { text: string; fallback: false; calls: number; context: { source: string; translation: string } }
  | { text: string; fallback: true; reason: TranslationFallbackReason; calls: number; context: undefined };

// Attempt 1 uses the editable prompt, attempt 2 the model's official format.
export type TranslationAttempt = (attempt: 1 | 2) => Promise<string>;

export async function translateWithRetry(
  source: string,
  _targetLanguage: "ko" | "en",
  generate: TranslationAttempt
): Promise<TranslationOutcome> {
  const text = await generate(1);
  return { text, fallback: false, calls: 1, context: { source, translation: text } };
}

// Leading zeros and thousands separators do not change the value a viewer reads.
function arabicNumbers(text: string): string[] {
  return (text.replace(/(?<=\d),(?=\d{3})/gu, "").match(/\d+/gu) ?? []).map((n) => n.replace(/^0+(?=\d)/u, ""));
}

export function checkTranslation(source: string, output: string, targetLanguage: "ko" | "en"): TranslationCheck {
  const compactSource = source.normalize("NFKC").replace(/\s+/gu, "");
  const compactOutput = output.normalize("NFKC").replace(/\s+/gu, "");
  if (compactSource === compactOutput) return { ok: false, reason: "untranslated" };
  const japaneseCount = (compactOutput.match(/[぀-ヿ㐀-鿿]/gu) ?? []).length;
  const translated =
    japaneseCount < 2 ||
    (targetLanguage === "ko"
      ? /[가-힣]/u.test(compactOutput)
      : (compactOutput.match(/[A-Za-z]/gu) ?? []).length >= 3);
  if (!translated) return { ok: false, reason: "untranslated" };
  const outputNumbers = arabicNumbers(compactOutput);
  if (arabicNumbers(compactSource).some((n) => !outputNumbers.includes(n))) return { ok: false, reason: "missing_number" };
  return { ok: true };
}
