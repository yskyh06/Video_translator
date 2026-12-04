/// <reference types="vite/client" />

declare module "*.css";

type TranslatorAvailability = "unavailable" | "downloadable" | "downloading" | "available";

interface TranslatorInstance {
  translate(input: string): Promise<string>;
  destroy?(): void;
}

interface TranslatorFactory {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<TranslatorAvailability>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    monitor?: (monitor: EventTarget) => void;
  }): Promise<TranslatorInstance>;
}

declare const Translator: TranslatorFactory;

type LanguageModelAvailability = "unavailable" | "downloadable" | "downloading" | "available";
type LanguageModelExpectedContent = { type: "text"; languages: string[] };
type LanguageModelPrompt = { role: "system" | "user" | "assistant"; content: string };

interface LanguageModelSession {
  prompt(input: string, options?: { responseConstraint?: Record<string, unknown>; signal?: AbortSignal }): Promise<string>;
  clone(options?: { signal?: AbortSignal }): Promise<LanguageModelSession>;
  readonly contextUsage?: number;
  readonly contextWindow?: number;
  destroy?(): void;
}

interface LanguageModelOptions {
  expectedInputs: LanguageModelExpectedContent[];
  expectedOutputs: LanguageModelExpectedContent[];
  initialPrompts?: LanguageModelPrompt[];
}

interface LanguageModelFactory {
  availability(options: LanguageModelOptions): Promise<LanguageModelAvailability>;
  create(options: LanguageModelOptions & {
    monitor?: (monitor: EventTarget) => void;
  }): Promise<LanguageModelSession>;
}

declare const LanguageModel: LanguageModelFactory;
