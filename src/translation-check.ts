export type TranslationRejectReason = "untranslated";

export type TranslationCheck = { ok: true } | { ok: false; reason: TranslationRejectReason };

export function checkTranslation(_source: string, _output: string, _targetLanguage: "ko" | "en"): TranslationCheck {
  return { ok: true };
}
