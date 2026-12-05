export const TRANSLATEGEMMA_MODEL_ID = "onnx-community/translategemma-text-4b-it-ONNX";
export const TRANSLATEGEMMA_EXPECTED_DOWNLOAD_BYTES = 3_111_894_696;

import {
  buildTranslateGemmaSubtitlePrompt,
  type SubtitleTranslationContext
} from "./translation-prompt";
import { translateWithRetry, type TranslationOutcome } from "./translation-check";
import type { CatalogModel } from "./catalog";
import { BUNDLED_CATALOG } from "./bundled-catalog";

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

  // model comes from the validated catalog; the download host stays Transformers.js's fixed Hugging Face host.
  static async create(
    onProgress?: (progress: TranslateGemmaProgress) => void,
    model: CatalogModel = BUNDLED_CATALOG[0]!
  ): Promise<TranslateGemma> {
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
    const generator = await pipeline("text-generation", model.repo, {
      revision: model.revision,
      device: "webgpu",
      dtype: model.dtype,
      progress_callback(event: unknown) {
        const detail = event as ProgressEvent;
        if (detail.status !== "progress" || typeof detail.loaded !== "number") return;
        const file = detail.file ?? "unknown";
        loadedByFile.set(file, detail.loaded);
        const loadedBytes = [...loadedByFile.values()].reduce((sum, value) => sum + value, 0);
        onProgress?.({
          percent: Math.min(100, (loadedBytes / model.sizeBytes) * 100),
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
  ): Promise<TranslationOutcome & { elapsedMs: number }> {
    const trimmed = text.trim();
    const startedAt = performance.now();
    const maxNewTokens = Math.min(256, Math.max(64, [...trimmed].length * 3));
    const outcome = await translateWithRetry(trimmed, targetLanguage, async (attempt) => {
      if (attempt === 1 && options?.instructions) {
        return translatedText(await this.generator(
          buildTranslateGemmaSubtitlePrompt(options.instructions, trimmed, targetLanguage, options.previous),
          { max_new_tokens: maxNewTokens, do_sample: false, return_full_text: false }
        ));
      }
      return translatedText(await this.generator(
        structuredTranslationMessages(trimmed, targetLanguage, options?.previous),
        { max_new_tokens: maxNewTokens, do_sample: false }
      ));
    });
    return { ...outcome, elapsedMs: performance.now() - startedAt };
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
