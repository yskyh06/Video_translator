export type TranslationRejectReason = "untranslated";

export type TranslationCheck = { ok: true } | { ok: false; reason: TranslationRejectReason };

export function checkTranslation(source: string, output: string, targetLanguage: "ko" | "en"): TranslationCheck {
  const compactSource = source.normalize("NFKC").replace(/\s+/gu, "");
  const compactOutput = output.normalize("NFKC").replace(/\s+/gu, "");
  if (compactSource === compactOutput) return { ok: false, reason: "untranslated" };
  const japaneseCount = (compactOutput.match(/[぀-ヿ㐀-鿿]/gu) ?? []).length;
  if (japaneseCount < 2) return { ok: true };
  const translated =
    targetLanguage === "ko"
      ? /[가-힣]/u.test(compactOutput)
      : (compactOutput.match(/[A-Za-z]/gu) ?? []).length >= 3;
  return translated ? { ok: true } : { ok: false, reason: "untranslated" };
}
