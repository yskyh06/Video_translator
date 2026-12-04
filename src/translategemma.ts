export const TRANSLATEGEMMA_MODEL_ID = "onnx-community/translategemma-text-4b-it-ONNX";
export const TRANSLATEGEMMA_EXPECTED_DOWNLOAD_BYTES = 3_111_894_696;

import {
  buildTranslateGemmaSubtitlePrompt,
  type SubtitleTranslationContext
} from "./translation-prompt";

type GeneratorPipeline = {
  (input: unknown, options: Record<string, unknown>): Promise<unknown>;
  dispose?: () => Promise<void> | void;
};

export interface TranslateGemmaProgress {
  percent: number;
  loadedBytes: number;
  file?: string;
}

interface ProgressEvent {
  status?: string;
  file?: string;
  loaded?: number;
}

function structuredTranslationMessages(
  text: string,
  targetLanguage: "ko" | "en",
  previous?: SubtitleTranslationContext
): unknown[] {
  const content = (source: string) => [{
    type: "text",
    source_lang_code: "ja_JP",
    target_lang_code: targetLanguage === "en" ? "en" : "ko_KR",
    text: source
  }];
  if (!previous) return [{ role: "user", content: content(text) }];
  return [
    { role: "user", content: content(previous.source) },
    { role: "assistant", content: previous.translation },
    { role: "user", content: content(text) }
  ];
}

function looksUntranslated(source: string, output: string, targetLanguage: "ko" | "en"): boolean {
  const compactSource = source.normalize("NFKC").replace(/\s+/gu, "");
  const compactOutput = output.normalize("NFKC").replace(/\s+/gu, "");
  if (compactSource === compactOutput) return true;
  const japaneseCount = (compactOutput.match(/[\u3040-\u30ff\u3400-\u9fff]/gu) ?? []).length;
  if (japaneseCount < 2) return false;
  if (targetLanguage === "ko") return !/[\uac00-\ud7a3]/u.test(compactOutput);
  return (compactOutput.match(/[A-Za-z]/gu) ?? []).length < 3;
}

function translatedText(output: unknown): string {
  if (!Array.isArray(output) || output.length === 0) throw new Error("TranslateGemma 모델 출력이 비어 있습니다.");
  const generated = (output[0] as { generated_text?: unknown }).generated_text;
  if (typeof generated === "string") return generated.trim();
  if (Array.isArray(generated)) {
    const last = generated.at(-1) as { content?: unknown } | undefined;
    if (typeof last?.content === "string") return last.content.trim();
  }
  throw new Error("TranslateGemma 출력 형식을 해석하지 못했습니다.");
}

export class TranslateGemma {
  private constructor(private generator: GeneratorPipeline) {}

  static async create(onProgress?: (progress: TranslateGemmaProgress) => void): Promise<TranslateGemma> {
    if (!("gpu" in navigator)) throw new Error("이 환경에서는 WebGPU를 사용할 수 없습니다.");
    const loadedByFile = new Map<string, number>();
    const { env, pipeline } = await import("@huggingface/transformers");
    env.allowRemoteModels = true;
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    // The ORT WASM files are already packaged with the extension. Cache Storage
    // rejects chrome-extension:// request keys, while the large model files still
    // need the normal browser cache.
    env.useWasmCache = false;
    const generator = await pipeline("text-generation", TRANSLATEGEMMA_MODEL_ID, {
      device: "webgpu",
      dtype: "q4",
      progress_callback(event: unknown) {
        const detail = event as ProgressEvent;
        if (detail.status !== "progress" || typeof detail.loaded !== "number") return;
        const file = detail.file ?? "unknown";
        loadedByFile.set(file, detail.loaded);
        const loadedBytes = [...loadedByFile.values()].reduce((sum, value) => sum + value, 0);
        onProgress?.({
          percent: Math.min(100, (loadedBytes / TRANSLATEGEMMA_EXPECTED_DOWNLOAD_BYTES) * 100),
          loadedBytes,
          file
        });
      }
    }) as unknown as GeneratorPipeline;
    return new TranslateGemma(generator);
  }

  async translate(
    text: string,
    targetLanguage: "ko" | "en",
    options?: { instructions?: string; previous?: SubtitleTranslationContext }
  ): Promise<{ text: string; elapsedMs: number; usedStandardFallback: boolean }> {
    const trimmed = text.trim();
    if (!trimmed) return { text: "", elapsedMs: 0, usedStandardFallback: false };
    const startedAt = performance.now();
    const input = options?.instructions
      ? buildTranslateGemmaSubtitlePrompt(options.instructions, trimmed, targetLanguage, options.previous)
      : structuredTranslationMessages(trimmed, targetLanguage, options?.previous);
    const output = await this.generator(input, {
      max_new_tokens: Math.min(256, Math.max(64, [...trimmed].length * 3)),
      do_sample: false,
      ...(options?.instructions ? { return_full_text: false } : {})
    });
    let textResult = translatedText(output);
    let usedStandardFallback = false;
    if (options?.instructions && looksUntranslated(trimmed, textResult, targetLanguage)) {
      usedStandardFallback = true;
      const fallbackOutput = await this.generator(
        structuredTranslationMessages(trimmed, targetLanguage, options.previous),
        {
          max_new_tokens: Math.min(256, Math.max(64, [...trimmed].length * 3)),
          do_sample: false
        }
      );
      textResult = translatedText(fallbackOutput);
    }
    return { text: textResult, elapsedMs: performance.now() - startedAt, usedStandardFallback };
  }

  async dispose(): Promise<void> {
    await this.generator.dispose?.();
  }
}

export async function deleteTranslateGemmaCache(): Promise<number> {
  let deleted = 0;
  for (const cacheName of await caches.keys()) {
    const cache = await caches.open(cacheName);
    for (const request of await cache.keys()) {
      if (!decodeURIComponent(request.url).includes(TRANSLATEGEMMA_MODEL_ID)) continue;
      if (await cache.delete(request)) deleted += 1;
    }
  }
  return deleted;
}
