export const TRANSLATEGEMMA_PROMPT_STORAGE_KEY = "translateGemmaSubtitlePrompt";
export const TRANSLATEGEMMA_PROMPT_PATH = "prompts/translategemma-subtitle.txt";
export const TRANSLATEGEMMA_PROMPT_MAX_LENGTH = 6000;

export interface SubtitleTranslationContext {
  source: string;
  translation: string;
}

const RESERVED_CONTROL_TOKENS = ["<bos>", "<start_of_turn>", "<end_of_turn>"] as const;

export async function loadDefaultTranslateGemmaPrompt(): Promise<string> {
  const response = await fetch(chrome.runtime.getURL(TRANSLATEGEMMA_PROMPT_PATH));
  if (!response.ok) throw new Error(`기본 프롬프트를 불러오지 못했습니다: HTTP ${response.status}`);
  return (await response.text()).trim();
}

export async function loadTranslateGemmaPrompt(): Promise<string> {
  const stored = await chrome.storage.local.get(TRANSLATEGEMMA_PROMPT_STORAGE_KEY);
  const custom = stored[TRANSLATEGEMMA_PROMPT_STORAGE_KEY];
  return typeof custom === "string" && custom.trim() ? custom.trim() : loadDefaultTranslateGemmaPrompt();
}

export function validateTranslateGemmaPrompt(prompt: string): string {
  const trimmed = prompt.trim();
  if (!trimmed) throw new Error("프롬프트를 비워 둘 수 없습니다.");
  if (trimmed.length > TRANSLATEGEMMA_PROMPT_MAX_LENGTH) {
    throw new Error(`프롬프트는 ${TRANSLATEGEMMA_PROMPT_MAX_LENGTH.toLocaleString("ko-KR")}자 이하여야 합니다.`);
  }
  const reserved = RESERVED_CONTROL_TOKENS.find((token) => trimmed.includes(token));
  if (reserved) throw new Error(`${reserved}는 모델 제어용 예약어이므로 프롬프트에 넣을 수 없습니다.`);
  return trimmed;
}

function targetLanguageName(targetLanguage: "ko" | "en"): string {
  return targetLanguage === "en" ? "English" : "Korean";
}

function targetLanguageCode(targetLanguage: "ko" | "en"): string {
  return targetLanguage === "en" ? "en" : "ko-KR";
}

function safePromptValue(value: string): string {
  return value
    .replaceAll("<bos>", "")
    .replaceAll("<start_of_turn>", "")
    .replaceAll("<end_of_turn>", "")
    .trim();
}

export function buildTranslateGemmaSubtitlePrompt(
  instructions: string,
  currentSubtitle: string,
  targetLanguage: "ko" | "en",
  previous?: SubtitleTranslationContext
): string {
  const targetName = targetLanguageName(targetLanguage);
  const targetCode = targetLanguageCode(targetLanguage);
  const rules = validateTranslateGemmaPrompt(instructions).replaceAll("{{TARGET_LANGUAGE}}", targetName);
  const previousSource = previous ? safePromptValue(previous.source) : "(none)";
  const previousTranslation = previous ? safePromptValue(previous.translation) : "(none)";
  const current = safePromptValue(currentSubtitle);

  return `<bos><start_of_turn>user\n` +
    `You are a professional Japanese (ja-JP) to ${targetName} (${targetCode}) translator. ` +
    `Your goal is to accurately convey the meaning and nuances of the original Japanese text while adhering to ` +
    `${targetName} grammar, vocabulary, and cultural sensitivities.\n` +
    `Produce only the ${targetName} translation, without any additional explanations or commentary.\n\n` +
    `Additional subtitle instructions:\n${rules}\n\n` +
    `NON-EDITABLE OUTPUT CONTRACT: Use previous context only to understand continuity. ` +
    `Translate CURRENT SUBTITLE only, never repeat the previous translation, and output no commentary. ` +
    `Every proper noun in the output must refer to the same entity explicitly written in CURRENT SUBTITLE. ` +
    `Never substitute a different familiar or plausible name, and never import a name found only in PREVIOUS CONTEXT.\n\n` +
    `TARGET LANGUAGE: ${targetName}\n\n` +
    `PREVIOUS CONTEXT — Japanese source:\n${previousSource}\n\n` +
    `PREVIOUS CONTEXT — ${targetName} translation:\n${previousTranslation}\n\n` +
    `Please translate the following CURRENT Japanese subtitle into ${targetName}:\n\n${current}` +
    `<end_of_turn>\n<start_of_turn>model\n`;
}
