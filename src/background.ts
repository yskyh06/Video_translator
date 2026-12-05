import {
  loadTranslateGemmaPrompt,
  TRANSLATEGEMMA_PROMPT_STORAGE_KEY
} from "./translation-prompt";
import { validateCatalog } from "./catalog";

interface FrameRequest {
  tabId: number;
  dataUrl: string;
  sourceUrl: string;
  sourceLanguage: string;
  targetLanguage: "ko" | "en";
  translationEngine: "gemma";
  seekSequence: number;
  videoTime: number;
}

interface ActiveFrame {
  frameId: number;
  timeoutId: ReturnType<typeof setTimeout>;
}

const activeFrames = new Map<number, ActiveFrame>();
const queuedFrames = new Map<number, FrameRequest>();
const latestSeekSequences = new Map<number, number>();
const recognitionTabs = new Set<number>();
const FRAME_TIMEOUT_MS = 30_000;
const OFFSCREEN_RELEASE_DELAY_MS = 5_000;
const TRACE_STORAGE_KEY = "pipelineTrace";
const TRACE_LIMIT = 80;
let nextFrameId = 1;
let creatingOffscreen: Promise<void> | null = null;
let traceWriteChain: Promise<void> = Promise.resolve();
let offscreenReleaseTimer: ReturnType<typeof setTimeout> | null = null;
let translationPromptPromise: Promise<string> | null = null;

function getTranslationPrompt(): Promise<string> {
  translationPromptPromise ??= loadTranslateGemmaPrompt();
  return translationPromptPromise;
}

interface PipelineTraceEntry {
  at: number;
  tabId?: number;
  event: string;
  seekSequence?: number;
  frameId?: number;
  details?: Record<string, unknown>;
}

function appendTrace(entry: Omit<PipelineTraceEntry, "at">): void {
  const complete: PipelineTraceEntry = { at: Date.now(), ...entry };
  console.debug("[Pipeline trace]", complete);
  traceWriteChain = traceWriteChain.then(async () => {
    const stored = await chrome.storage.session.get(TRACE_STORAGE_KEY);
    const existing = Array.isArray(stored[TRACE_STORAGE_KEY]) ? stored[TRACE_STORAGE_KEY] : [];
    await chrome.storage.session.set({
      [TRACE_STORAGE_KEY]: [...existing, complete].slice(-TRACE_LIMIT)
    });
  }).catch(() => {});
}

async function ensureOffscreenDocument(): Promise<void> {
  const url = chrome.runtime.getURL("offscreen.html");
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url]
  });
  if (contexts.length > 0) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.BLOBS],
      justification: "Run local WebGPU OCR and translation for user-selected YouTube video regions."
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

function cancelOffscreenRelease(): void {
  if (offscreenReleaseTimer) clearTimeout(offscreenReleaseTimer);
  offscreenReleaseTimer = null;
}

async function releaseOffscreenIfIdle(): Promise<void> {
  offscreenReleaseTimer = null;
  if (recognitionTabs.size > 0 || activeFrames.size > 0 || queuedFrames.size > 0) return;
  const url = chrome.runtime.getURL("offscreen.html");
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url]
  });
  if (contexts.length === 0) return;
  await chrome.runtime.sendMessage({ type: "RELEASE_PIPELINE_OFFSCREEN" }).catch(() => {});
  if (recognitionTabs.size > 0 || activeFrames.size > 0 || queuedFrames.size > 0) return;
  await chrome.offscreen.closeDocument().catch(() => {});
  appendTrace({ event: "OFFSCREEN_RELEASED" });
}

function scheduleOffscreenRelease(): void {
  if (recognitionTabs.size > 0 || activeFrames.size > 0 || queuedFrames.size > 0) return;
  cancelOffscreenRelease();
  offscreenReleaseTimer = setTimeout(() => void releaseOffscreenIfIdle(), OFFSCREEN_RELEASE_DELAY_MS);
}

function stopRecognitionTab(tabId: number, reason: string): void {
  const wasActive = recognitionTabs.delete(tabId);
  const hadQueuedFrame = queuedFrames.delete(tabId);
  latestSeekSequences.delete(tabId);
  if (wasActive || hadQueuedFrame || activeFrames.has(tabId)) {
    appendTrace({ tabId, event: "TAB_RECOGNITION_STOPPED", details: { reason } });
  }
  scheduleOffscreenRelease();
}

async function forwardToTab(tabId: number, message: unknown): Promise<void> {
  await chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

function finishFrame(tabId: number, frameId: number): boolean {
  const active = activeFrames.get(tabId);
  if (!active || active.frameId !== frameId) return false;
  clearTimeout(active.timeoutId);
  activeFrames.delete(tabId);
  const queued = queuedFrames.get(tabId);
  if (queued) {
    queuedFrames.delete(tabId);
    void dispatchFrame(queued);
  } else {
    scheduleOffscreenRelease();
  }
  return true;
}

async function dispatchFrame(frame: FrameRequest): Promise<void> {
  if (activeFrames.has(frame.tabId)) {
    queuedFrames.set(frame.tabId, frame);
    appendTrace({
      tabId: frame.tabId,
      event: "QUEUED_LATEST",
      seekSequence: frame.seekSequence,
      details: { videoTime: frame.videoTime }
    });
    return;
  }

  const frameId = nextFrameId;
  nextFrameId += 1;
  const timeoutId = setTimeout(() => {
    const active = activeFrames.get(frame.tabId);
    if (!active || active.frameId !== frameId) return;
    console.warn(`[Pipeline watchdog] frame ${frameId} timed out for tab ${frame.tabId}`);
    appendTrace({ tabId: frame.tabId, event: "FRAME_TIMEOUT", seekSequence: frame.seekSequence, frameId });
    finishFrame(frame.tabId, frameId);
  }, FRAME_TIMEOUT_MS);
  activeFrames.set(frame.tabId, { frameId, timeoutId });
  appendTrace({
    tabId: frame.tabId,
    event: "DISPATCHED",
    seekSequence: frame.seekSequence,
    frameId,
    details: { videoTime: frame.videoTime }
  });

  try {
    await ensureOffscreenDocument();
    const translationPrompt = await getTranslationPrompt();
    await chrome.runtime.sendMessage({
      type: "PROCESS_CROP_FRAME_OFFSCREEN",
      ...frame,
      translationPrompt,
      frameId
    });
  } catch (error) {
    if (!finishFrame(frame.tabId, frameId)) return;
    await forwardToTab(frame.tabId, {
      type: "PIPELINE_STATUS",
      stage: "FRAME_ENCODE",
      status: "error",
      message: error instanceof Error ? error.message : String(error)
    });
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type === "OPEN_SETTINGS") {
    void chrome.runtime.openOptionsPage();
  } else if (message.type === "PREPARE_PIPELINE" && sender.tab?.id !== undefined) {
    const tabId = sender.tab.id;
    recognitionTabs.add(tabId);
    cancelOffscreenRelease();
    void ensureOffscreenDocument()
      .then(() => chrome.storage.local.get({ translateGemmaModel: null }))
      .then((stored) => chrome.runtime.sendMessage({
        type: "PREPARE_PIPELINE_OFFSCREEN",
        tabId,
        // The catalog entry saved when the model was prepared; re-validated because storage is outside this code.
        model: validateCatalog([stored.translateGemmaModel]).models[0],
        sourceLanguage: typeof message.sourceLanguage === "string" ? message.sourceLanguage : "ja",
        targetLanguage: message.targetLanguage === "en" ? "en" : "ko",
        translationEngine: "gemma",
        seekSequence: Number.isInteger(message.seekSequence) ? message.seekSequence : 0
      }))
      .catch((error) => forwardToTab(tabId, {
        type: "PIPELINE_STATUS",
        stage: "OCR_INITIALIZE",
        status: "error",
        message: error instanceof Error ? error.message : String(error)
      }));
  } else if (message.type === "VIDEO_CROP_FRAME" && sender.tab?.id !== undefined) {
    const tabId = sender.tab.id;
    recognitionTabs.add(tabId);
    cancelOffscreenRelease();
    const seekSequence = Number.isInteger(message.seekSequence) ? message.seekSequence : 0;
    latestSeekSequences.set(tabId, seekSequence);
    void dispatchFrame({
      tabId,
      dataUrl: String(message.dataUrl),
      sourceUrl: String(message.sourceUrl),
      sourceLanguage: typeof message.sourceLanguage === "string" ? message.sourceLanguage : "ja",
      targetLanguage: message.targetLanguage === "en" ? "en" : "ko",
      translationEngine: "gemma",
      seekSequence,
      videoTime: typeof message.videoTime === "number" ? message.videoTime : -1
    });
  } else if (message.type === "STOP_VIDEO_OCR" && sender.tab?.id !== undefined) {
    stopRecognitionTab(sender.tab.id, typeof message.reason === "string" ? message.reason : "user-stop");
  } else if (message.type === "RESET_VIDEO_OCR_STATE" && sender.tab?.id !== undefined) {
    const tabId = sender.tab.id;
    const seekSequence = Number.isInteger(message.seekSequence) ? message.seekSequence : 0;
    if (seekSequence < (latestSeekSequences.get(tabId) ?? 0)) return;
    latestSeekSequences.set(tabId, seekSequence);
    queuedFrames.delete(tabId);
    appendTrace({ tabId, event: "RESET_RECEIVED", seekSequence });
    return ensureOffscreenDocument().then(() => chrome.runtime.sendMessage({
      type: "RESET_VIDEO_OCR_STATE_OFFSCREEN",
      tabId,
      seekSequence
    })).then(() => undefined).catch(() => undefined);
  } else if (message.type === "PIPELINE_STATUS" && typeof message.tabId === "number") {
    if (message.status === "error") {
      const active = activeFrames.get(message.tabId);
      if (active) finishFrame(message.tabId, active.frameId);
      recognitionTabs.delete(message.tabId);
      queuedFrames.delete(message.tabId);
      scheduleOffscreenRelease();
      console.error(`[Pipeline ${String(message.stage)}]`, message.message, message.details ?? "");
      void chrome.storage.local.set({
        lastPipelineError: {
          stage: message.stage,
          message: message.message,
          details: message.details,
          occurredAt: Date.now()
        }
      });
    }
    void forwardToTab(message.tabId, message);
  } else if (message.type === "OCR_RESULT" && typeof message.tabId === "number") {
    if (!finishFrame(message.tabId, Number(message.frameId))) return;
    if (!recognitionTabs.has(message.tabId)) return;
    if (message.seekSequence !== latestSeekSequences.get(message.tabId)) {
      appendTrace({ tabId: message.tabId, event: "STALE_RESULT", seekSequence: message.seekSequence, frameId: message.frameId });
      return;
    }
    appendTrace({ tabId: message.tabId, event: "OCR_RESULT", seekSequence: message.seekSequence, frameId: message.frameId });
    void forwardToTab(message.tabId, {
      type: "SHOW_SUBTITLE",
      japanese: message.japanese,
      korean: message.korean,
      duplicate: message.duplicate,
      seekSequence: message.seekSequence
    });
  } else if (message.type === "OCR_EMPTY" && typeof message.tabId === "number") {
    if (!finishFrame(message.tabId, Number(message.frameId))) return;
    if (!recognitionTabs.has(message.tabId)) return;
    if (message.seekSequence !== latestSeekSequences.get(message.tabId)) return;
    appendTrace({ tabId: message.tabId, event: "OCR_EMPTY", seekSequence: message.seekSequence, frameId: message.frameId });
    void forwardToTab(message.tabId, { type: "OCR_EMPTY", seekSequence: message.seekSequence });
  } else if (message.type === "OCR_PENDING" && typeof message.tabId === "number") {
    finishFrame(message.tabId, Number(message.frameId));
    appendTrace({
      tabId: message.tabId,
      event: "OCR_PENDING",
      seekSequence: message.seekSequence,
      frameId: message.frameId,
      details: message.details
    });
  } else if (message.type === "OCR_ERROR" && typeof message.tabId === "number") {
    if (!finishFrame(message.tabId, Number(message.frameId))) return;
    if (message.seekSequence !== latestSeekSequences.get(message.tabId)) return;
    console.error(`[Pipeline ${String(message.stage)}]`, message.message, message.details ?? "");
    void chrome.storage.local.set({
      lastPipelineError: {
        stage: message.stage,
        message: message.message,
        details: message.details,
        occurredAt: Date.now()
      }
    });
    void forwardToTab(message.tabId, {
      type: "PIPELINE_STATUS",
      stage: message.stage,
      status: "error",
      message: message.message,
      details: message.details
    });
  } else if (message.type === "POPUP_OPEN_CROP" && typeof message.tabId === "number") {
    void forwardToTab(message.tabId, { type: "OPEN_CROP_SELECTOR" });
  } else if (message.type === "PIPELINE_TRACE") {
    appendTrace({
      tabId: sender.tab?.id ?? (typeof message.tabId === "number" ? message.tabId : undefined),
      event: String(message.event),
      seekSequence: Number.isInteger(message.seekSequence) ? message.seekSequence : undefined,
      frameId: Number.isInteger(message.frameId) ? message.frameId : undefined,
      details: message.details && typeof message.details === "object" ? message.details : undefined
    });
  } else if (message.type === "GET_PIPELINE_TRACE") {
    return chrome.storage.session.get(TRACE_STORAGE_KEY).then((stored) => ({
      entries: Array.isArray(stored[TRACE_STORAGE_KEY]) ? stored[TRACE_STORAGE_KEY] : []
    }));
  } else if (message.type === "CLEAR_PIPELINE_TRACE") {
    return chrome.storage.session.remove(TRACE_STORAGE_KEY).then(() => ({ ok: true }));
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  stopRecognitionTab(tabId, "tab-removed");
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading" && recognitionTabs.has(tabId)) {
    stopRecognitionTab(tabId, "navigation-or-reload");
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && TRANSLATEGEMMA_PROMPT_STORAGE_KEY in changes) {
    translationPromptPromise = null;
  }
});
