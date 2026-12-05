import { PaddleOCR } from "@paddleocr/paddleocr-js";
import {
  isNumericOnlyOcrNoise,
  reconstructedSubtitleText,
  selectSubtitleBlock,
  type SubtitleAnchor
} from "./subtitle-reconstruction";
import { TranslateGemma } from "./translategemma";
import type { CatalogModel } from "./catalog";
import {
  type SubtitleTranslationContext
} from "./translation-prompt";

type Stage = "OCR_INITIALIZE" | "TRANSLATEGEMMA_INITIALIZE" | "PIPELINE_READY";
type TargetLanguage = "ko" | "en";
type OcrInstance = Awaited<ReturnType<typeof PaddleOCR.create>>;

let ocrPromise: Promise<OcrInstance> | null = null;
let translateGemmaPromise: Promise<TranslateGemma> | null = null;
let preparedModel: CatalogModel | undefined;
const subtitleAnchors = new Map<string, SubtitleAnchor>();
const latestSeekSequences = new Map<number, number>();
let previousText = "";
let previousUrl = "";
let previousSeenAt = 0;
let candidateText = "";
let candidateUrl = "";
let candidateCount = 0;
let previousTranslationContext: (SubtitleTranslationContext & {
  sourceUrl: string;
  lastSeenAt: number;
}) | null = null;

const MIN_RECOGNITION_SCORE = 0.6;
const IMMEDIATE_RECOGNITION_SCORE = 0.82;
const PREVIOUS_CONTEXT_MAX_IDLE_MS = 5000;

function serializeError(error: unknown): { message: string; details?: string } {
  return error instanceof Error ? { message: error.message, details: error.stack } : { message: String(error) };
}

async function sendStatus(
  tabId: number,
  stage: Stage,
  status: "loading" | "ready" | "error",
  message: string,
  details?: unknown
): Promise<void> {
  await chrome.runtime.sendMessage({ type: "PIPELINE_STATUS", tabId, stage, status, message, details }).catch(() => {});
}

async function getOcr(tabId: number): Promise<OcrInstance> {
  if (!ocrPromise) {
    ocrPromise = (async () => {
      await sendStatus(tabId, "OCR_INITIALIZE", "loading", "PP-OCRv6 Small을 WebGPU에 로드하는 중…", {
        crossOriginIsolated: globalThis.crossOriginIsolated,
        webgpuAvailable: "gpu" in navigator
      });
      try {
        if (!("gpu" in navigator)) throw new Error("오프스크린 문서에서 WebGPU를 사용할 수 없습니다.");
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) throw new Error("WebGPU 어댑터를 찾지 못했습니다.");
        const startedAt = performance.now();
        const instance = await PaddleOCR.create({
          initialize: false,
          unsupportedBehavior: "error",
          textDetectionModelName: "PP-OCRv6_small_det",
          textRecognitionModelName: "PP-OCRv6_small_rec",
          ortOptions: { backend: "webgpu", wasmPaths: chrome.runtime.getURL("ort/"), proxy: false }
        });
        const summary = await instance.initialize();
        if (summary.detProvider !== "webgpu" || summary.recProvider !== "webgpu") {
          await instance.dispose();
          throw new Error(`WebGPU provider 불일치: det=${summary.detProvider}, rec=${summary.recProvider}`);
        }
        await sendStatus(tabId, "OCR_INITIALIZE", "ready", "PP-OCRv6 Small WebGPU 로드 완료", {
          detProvider: summary.detProvider,
          recProvider: summary.recProvider,
          elapsedMs: performance.now() - startedAt
        });
        return instance;
      } catch (error) {
        ocrPromise = null;
        const detail = serializeError(error);
        await sendStatus(tabId, "OCR_INITIALIZE", "error", detail.message, detail.details);
        throw error;
      }
    })();
  }
  return ocrPromise;
}

async function getTranslateGemma(tabId: number): Promise<TranslateGemma> {
  if (!translateGemmaPromise) {
    translateGemmaPromise = (async () => {
      await sendStatus(tabId, "TRANSLATEGEMMA_INITIALIZE", "loading", "TranslateGemma 4B를 GPU 메모리에 로드하는 중…");
      try {
        const startedAt = performance.now();
        const instance = await TranslateGemma.create(undefined, preparedModel);
        await sendStatus(tabId, "TRANSLATEGEMMA_INITIALIZE", "ready", "TranslateGemma 4B 준비 완료", {
          elapsedMs: performance.now() - startedAt
        });
        return instance;
      } catch (error) {
        translateGemmaPromise = null;
        const detail = serializeError(error);
        await sendStatus(tabId, "TRANSLATEGEMMA_INITIALIZE", "error", detail.message, detail.details);
        throw error;
      }
    })();
  }
  return translateGemmaPromise;
}

async function preparePipeline(tabId: number): Promise<void> {
  try {
    await Promise.all([getOcr(tabId), getTranslateGemma(tabId)]);
    await sendStatus(tabId, "PIPELINE_READY", "ready", "OCR과 TranslateGemma 4B 준비 완료");
  } catch {
    // 각 초기화 함수가 정확한 단계와 스택을 전달한다.
  }
}

async function releasePipelineResources(): Promise<void> {
  const pendingOcr = ocrPromise;
  const pendingGemma = translateGemmaPromise;
  ocrPromise = null;
  translateGemmaPromise = null;
  const resources = await Promise.allSettled([pendingOcr, pendingGemma]);
  await Promise.allSettled(resources.map(async (resource) => {
    if (resource.status === "fulfilled" && resource.value) await resource.value.dispose();
  }));
  subtitleAnchors.clear();
  latestSeekSequences.clear();
  resetCandidate();
  previousText = "";
  previousUrl = "";
  previousSeenAt = 0;
  previousTranslationContext = null;
}

function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, "").trim();
}

function readableCharacterCount(text: string): number {
  return [...normalizeText(text)].filter((character) => /[\p{L}\p{N}]/u.test(character)).length;
}

function resetCandidate(): void {
  candidateText = "";
  candidateUrl = "";
  candidateCount = 0;
}

function isStableRecognition(sourceUrl: string, normalized: string, averageScore: number, forceConfirmation = false): boolean {
  const hasKana = /[\u3040-\u30ff]/u.test(normalized);
  const needsConfirmation = forceConfirmation || averageScore < IMMEDIATE_RECOGNITION_SCORE || normalized.length < 6 || !hasKana;
  if (!needsConfirmation) {
    resetCandidate();
    return true;
  }
  if (candidateUrl === sourceUrl && candidateText === normalized) candidateCount += 1;
  else {
    candidateUrl = sourceUrl;
    candidateText = normalized;
    candidateCount = 1;
  }
  if (candidateCount < 2) return false;
  resetCandidate();
  return true;
}

async function processFrame(message: {
  tabId: number;
  dataUrl: string;
  sourceUrl: string;
  targetLanguage: TargetLanguage;
  translationPrompt: string;
  seekSequence: number;
  frameId: number;
}): Promise<void> {
  const { tabId } = message;
  const trace = (event: string, details: Record<string, unknown> = {}) => chrome.runtime.sendMessage({
    type: "PIPELINE_TRACE",
    tabId,
    frameId: message.frameId,
    seekSequence: message.seekSequence,
    event,
    details
  }).catch(() => {});
  const staleAfterSeek = () => (latestSeekSequences.get(tabId) ?? message.seekSequence) !== message.seekSequence;
  const finishStaleFrame = (stage: string) => chrome.runtime.sendMessage({
    type: "OCR_PENDING",
    tabId,
    frameId: message.frameId,
    seekSequence: message.seekSequence,
    details: { reason: "stale-after-seek", stage }
  });

  try {
    if (staleAfterSeek()) return void await finishStaleFrame("before-initialize");
    const ocr = await getOcr(tabId);
    let blob: Blob;
    try {
      blob = await (await fetch(message.dataUrl)).blob();
    } catch (error) {
      await chrome.runtime.sendMessage({
        type: "OCR_ERROR", tabId, frameId: message.frameId, seekSequence: message.seekSequence,
        stage: "FRAME_DECODE", ...serializeError(error)
      });
      return;
    }

    let result;
    const ocrStartedAt = performance.now();
    try {
      [result] = await ocr.predict(blob, { textRecScoreThresh: MIN_RECOGNITION_SCORE });
    } catch (error) {
      await chrome.runtime.sendMessage({
        type: "OCR_ERROR", tabId, frameId: message.frameId, seekSequence: message.seekSequence,
        stage: "OCR_PREDICT", ...serializeError(error)
      });
      return;
    }
    if (staleAfterSeek()) return void await finishStaleFrame("after-ocr");

    const items = result?.items.filter((item) =>
      item.score >= MIN_RECOGNITION_SCORE && readableCharacterCount(item.text) >= 2
    ) ?? [];
    void trace("OCR_PREDICTED", {
      itemCount: items.length,
      elapsedMs: Math.round(performance.now() - ocrStartedAt),
      detectedBoxes: result?.metrics.detectedBoxes ?? 0
    });
    const selectedBlock = result ? selectSubtitleBlock(items, result.image, subtitleAnchors.get(message.sourceUrl)) : null;
    const selectedItems = selectedBlock?.lines.filter((item) => !isNumericOnlyOcrNoise(item.text)) ?? [];
    const japanese = reconstructedSubtitleText(selectedItems).trim();
    void trace("BLOCK_SELECTED", selectedBlock ? {
      itemCount: items.length,
      selectedLineCount: selectedItems.length,
      numericNoiseLineCount: selectedBlock.lines.length - selectedItems.length,
      score: Number(selectedBlock.score.toFixed(3)),
      centerX: Number(selectedBlock.anchor.centerX.toFixed(3)),
      centerY: Number(selectedBlock.anchor.centerY.toFixed(3)),
      height: Number(selectedBlock.anchor.height.toFixed(3)),
      anchorMatched: selectedBlock.anchorMatched,
      candidateCount: selectedBlock.candidateCount
    } : { itemCount: items.length, selectedLineCount: 0 });

    if (!japanese) {
      resetCandidate();
      await chrome.runtime.sendMessage({ type: "OCR_EMPTY", tabId, frameId: message.frameId, seekSequence: message.seekSequence });
      return;
    }

    const normalized = normalizeText(japanese);
    const averageScore = selectedItems.reduce((sum, item) => sum + (item.score ?? 0), 0) / selectedItems.length;
    const previousAnchor = subtitleAnchors.get(message.sourceUrl);
    const forceConfirmation = Boolean(previousAnchor && selectedBlock && !selectedBlock.anchorMatched);
    if (!isStableRecognition(message.sourceUrl, normalized, averageScore, forceConfirmation)) {
      await chrome.runtime.sendMessage({
        type: "OCR_PENDING", tabId, frameId: message.frameId, seekSequence: message.seekSequence,
        details: { reason: "stability-confirmation", characterCount: [...normalized].length, averageScore: Number(averageScore.toFixed(3)) }
      });
      return;
    }
    if (selectedBlock) subtitleAnchors.set(message.sourceUrl, selectedBlock.anchor);

    const now = Date.now();
    const duplicate = previousUrl === message.sourceUrl && previousText === normalized && now - previousSeenAt <= 10 * 60 * 1000;
    const translationContext = previousTranslationContext &&
      previousTranslationContext.sourceUrl === message.sourceUrl &&
      now - previousTranslationContext.lastSeenAt <= PREVIOUS_CONTEXT_MAX_IDLE_MS
      ? { source: previousTranslationContext.source, translation: previousTranslationContext.translation }
      : undefined;
    previousUrl = message.sourceUrl;
    previousText = normalized;
    previousSeenAt = now;
    if (duplicate && previousTranslationContext?.sourceUrl === message.sourceUrl) {
      previousTranslationContext.lastSeenAt = now;
    }

    let korean: string | undefined;
    let translationStartedAt = 0;
    if (!duplicate) {
      try {
        void trace("TRANSLATION_ROUTE", { requestedEngine: "gemma", selectedEngine: "translategemma" });
        translationStartedAt = performance.now();
        void trace("TRANSLATE_STARTED", { engine: "translategemma" });
        const translation = await (await getTranslateGemma(tabId)).translate(japanese, message.targetLanguage, {
          instructions: message.translationPrompt,
          previous: translationContext
        });
        korean = translation.text;
        if (translation.fallback) {
          // A marked source caption is shown, but never reused as the next caption's context.
          void trace("SOURCE_FALLBACK", { reason: translation.reason });
        } else {
          if (translation.calls === 2) void trace("PROMPT_TRANSLATION_FALLBACK", { reason: "retried" });
          previousTranslationContext = { sourceUrl: message.sourceUrl, ...translation.context, lastSeenAt: now };
        }
      } catch (error) {
        const pendingGemma = translateGemmaPromise;
        translateGemmaPromise = null;
        void pendingGemma?.then((instance) => instance.dispose()).catch(() => {});
        await chrome.runtime.sendMessage({
          type: "OCR_ERROR", tabId, frameId: message.frameId, seekSequence: message.seekSequence,
          stage: "TRANSLATE", ...serializeError(error)
        });
        return;
      }
    }
    if (staleAfterSeek()) return void await finishStaleFrame("after-translation");
    await chrome.runtime.sendMessage({
      type: "OCR_RESULT", tabId, frameId: message.frameId, japanese, korean, duplicate,
      seekSequence: message.seekSequence
    });
    void trace("TRANSLATE_COMPLETED", {
      duplicate,
      outputAvailable: Boolean(korean),
      elapsedMs: translationStartedAt > 0 ? Math.round(performance.now() - translationStartedAt) : 0,
      engine: "translategemma"
    });
  } catch (error) {
    await chrome.runtime.sendMessage({
      type: "OCR_ERROR", tabId, frameId: message.frameId, seekSequence: message.seekSequence,
      stage: "OCR_INITIALIZE", ...serializeError(error)
    }).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "PREPARE_PIPELINE_OFFSCREEN" && typeof message.tabId === "number") {
    preparedModel = message.model;
    void preparePipeline(message.tabId);
  } else if (message.type === "PROCESS_CROP_FRAME_OFFSCREEN" && typeof message.tabId === "number") {
    const incomingSeekSequence = Number.isInteger(message.seekSequence) ? message.seekSequence : 0;
    const currentSeekSequence = latestSeekSequences.get(message.tabId);
    if (currentSeekSequence === undefined || incomingSeekSequence > currentSeekSequence) {
      latestSeekSequences.set(message.tabId, incomingSeekSequence);
    }
    void processFrame({
      tabId: message.tabId,
      dataUrl: String(message.dataUrl),
      sourceUrl: String(message.sourceUrl),
      targetLanguage: message.targetLanguage === "en" ? "en" : "ko",
      translationPrompt: typeof message.translationPrompt === "string" ? message.translationPrompt : "",
      seekSequence: incomingSeekSequence,
      frameId: Number.isInteger(message.frameId) ? message.frameId : 0
    });
  } else if (message.type === "RESET_VIDEO_OCR_STATE_OFFSCREEN") {
    if (typeof message.tabId === "number") {
      const incomingSeekSequence = Number.isInteger(message.seekSequence) ? message.seekSequence : 0;
      if (incomingSeekSequence < (latestSeekSequences.get(message.tabId) ?? 0)) return;
      latestSeekSequences.set(message.tabId, incomingSeekSequence);
    }
    resetCandidate();
    previousText = "";
    previousUrl = "";
    previousSeenAt = 0;
    previousTranslationContext = null;
  } else if (message.type === "RELEASE_PIPELINE_OFFSCREEN") {
    return releasePipelineResources();
  }
});
