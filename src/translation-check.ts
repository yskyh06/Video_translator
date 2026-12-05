export type TranslationRejectReason = "untranslated" | "missing_number";

export type TranslationCheck = { ok: true } | { ok: false; reason: TranslationRejectReason };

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
