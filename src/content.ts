export {};

type Stage =
  | "MODEL_ASSETS"
  | "FRAME_CAPTURE"
  | "OCR_INITIALIZE"
  | "TRANSLATEGEMMA_INITIALIZE"
  | "PIPELINE_READY"
  | "CROP_SELECTION"
  | "FRAME_ENCODE"
  | "FRAME_DECODE"
  | "OCR_PREDICT"
  | "TRANSLATE"
  | "OVERLAY";

type CropRect = { x: number; y: number; width: number; height: number };

type ContentMessage =
  | { type: "PIPELINE_STATUS"; stage: Stage; status: "loading" | "ready" | "error"; message: string; details?: unknown }
  | { type: "SHOW_SUBTITLE"; japanese: string; korean?: string; duplicate?: boolean; seekSequence?: number }
  | { type: "OCR_EMPTY"; seekSequence?: number }
  | { type: "OPEN_CROP_SELECTOR" };

class StageError extends Error {
  constructor(readonly stage: Stage, message: string, readonly cause?: unknown) {
    super(message);
    this.name = "StageError";
  }
}

const OVERLAY_ID = "local-japanese-subtitle-translator-overlay";
const STATUS_ID = "local-japanese-subtitle-translator-status";
const CONTROL_ID = "local-japanese-subtitle-translator-controls";
const CROP_UI_ID = "local-japanese-subtitle-crop-ui";
let cropTimer: number | null = null;
let activeCrop: CropRect | null = null;
let activeTargetLanguage: "ko" | "en" = "ko";
let activeIntervalMs = 1000;
let cropFlowActive = false;
const rememberedCrops = new Map<string, { crop: CropRect; lastUsedAt: number }>();
const CROP_MEMORY_TTL_MS = 10 * 60 * 1000;
let pipelineResolve: (() => void) | null = null;
let pipelineReject: ((error: Error) => void) | null = null;
let lastVideoTime = -1;
let emptyFrameCount = 0;
let statusHideTimer: number | null = null;
let seekSequence = 0;
let observedVideo: HTMLVideoElement | null = null;
let seekResetPromise: Promise<void> = Promise.resolve();
let recognitionVideoKey: string | null = null;

function tracePipeline(event: string, details: Record<string, unknown> = {}): void {
  void chrome.runtime.sendMessage({
    type: "PIPELINE_TRACE",
    event,
    seekSequence,
    details
  }).catch(() => {});
}

function largestVideo(): HTMLVideoElement | null {
  return [...document.querySelectorAll("video")]
    .filter((video) => video.videoWidth > 0 && video.videoHeight > 0)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? null;
}

function currentVideoKey(): string {
  try {
    const url = new URL(location.href);
    const videoId = url.searchParams.get("v");
    return videoId ? `${url.origin}${url.pathname}?v=${videoId}` : `${url.origin}${url.pathname}`;
  } catch {
    return location.href;
  }
}

function copyCrop(crop: CropRect): CropRect {
  return { x: crop.x, y: crop.y, width: crop.width, height: crop.height };
}

function rememberCrop(crop: CropRect): void {
  const now = Date.now();
  for (const [key, value] of rememberedCrops) {
    if (now - value.lastUsedAt > CROP_MEMORY_TTL_MS) rememberedCrops.delete(key);
  }
  rememberedCrops.set(currentVideoKey(), { crop: copyCrop(crop), lastUsedAt: now });
}

function rememberedCrop(): CropRect | null {
  const remembered = rememberedCrops.get(currentVideoKey());
  if (!remembered || Date.now() - remembered.lastUsedAt > CROP_MEMORY_TTL_MS) {
    rememberedCrops.delete(currentVideoKey());
    return null;
  }
  remembered.lastUsedAt = Date.now();
  return copyCrop(remembered.crop);
}

function subtitleOverlay() {
  let root = document.getElementById(OVERLAY_ID);
  const player = largestVideo()?.closest<HTMLElement>(".html5-video-player")
    ?? document.querySelector<HTMLElement>(".html5-video-player");
  if (!root) {
    root = document.createElement("section");
    root.id = OVERLAY_ID;
    root.style.cssText = [
      "position:absolute", "left:50%", "bottom:clamp(64px,12%,120px)", "transform:translateX(-50%)",
      "z-index:59", "max-width:min(900px,86%)", "padding:6px 12px",
      "border-radius:4px", "background:rgba(0,0,0,.76)", "color:white",
      "font:600 clamp(18px,2vw,30px)/1.35 system-ui,'Malgun Gothic',sans-serif", "text-align:center",
      "text-shadow:0 1px 2px black", "pointer-events:none", "white-space:pre-wrap", "display:none"
    ].join(";");
    root.innerHTML = '<div data-role="text"></div>';
  }
  if (player && root.parentElement !== player) player.append(root);
  else if (!root.parentElement) document.documentElement.append(root);
  return {
    root,
    text: root.querySelector<HTMLElement>('[data-role="text"]')!
  };
}

function statusToast(): HTMLElement {
  let root = document.getElementById(STATUS_ID);
  if (!root) {
    root = document.createElement("aside");
    root.id = STATUS_ID;
    root.style.cssText = [
      "position:fixed", "left:50%", "bottom:20px", "transform:translateX(-50%)",
      "z-index:2147483647", "max-width:min(720px,90vw)", "padding:7px 11px",
      "border-radius:5px", "background:rgba(20,20,20,.88)", "color:#eee",
      "font:500 12px/1.35 system-ui,'Malgun Gothic',sans-serif", "text-align:center",
      "pointer-events:none", "display:none"
    ].join(";");
    document.documentElement.append(root);
  }
  return root;
}

function showStatus(stage: Stage, message: string, hideAfterMs = 0): void {
  const root = statusToast();
  if (statusHideTimer !== null) clearTimeout(statusHideTimer);
  root.style.display = "block";
  root.textContent = `[${stage}] ${message}`;
  if (hideAfterMs > 0) statusHideTimer = window.setTimeout(() => {
    if (root.textContent === `[${stage}] ${message}`) root.style.display = "none";
    statusHideTimer = null;
  }, hideAfterMs);
}

function hideStatus(): void {
  if (statusHideTimer !== null) clearTimeout(statusHideTimer);
  statusHideTimer = null;
  const root = document.getElementById(STATUS_ID);
  if (root) root.style.display = "none";
}

function hideSubtitle(): void {
  const root = document.getElementById(OVERLAY_ID);
  if (root) root.style.display = "none";
}

function errorDetails(error: unknown): { stage: Stage; message: string } {
  if (error instanceof StageError) return { stage: error.stage, message: error.message };
  return { stage: "OVERLAY", message: error instanceof Error ? error.message : String(error) };
}

function fullFrameDataUrl(video: HTMLVideoElement): string {
  try {
    const scale = Math.min(1, 1280 / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D 컨텍스트를 만들 수 없습니다.");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    canvas.width = 1;
    canvas.height = 1;
    return dataUrl;
  } catch (error) {
    throw new StageError("FRAME_CAPTURE", "YouTube 영상 프레임을 복사하지 못했습니다. DRM 또는 출처 보호 영상일 수 있습니다.", error);
  }
}

function croppedFrameDataUrl(video: HTMLVideoElement, crop: CropRect): string {
  try {
    const sx = Math.round(crop.x * video.videoWidth);
    const sy = Math.round(crop.y * video.videoHeight);
    const sw = Math.max(1, Math.round(crop.width * video.videoWidth));
    const sh = Math.max(1, Math.round(crop.height * video.videoHeight));
    const scale = Math.min(1, 960 / sw);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D 컨텍스트를 만들 수 없습니다.");
    context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    canvas.width = 1;
    canvas.height = 1;
    return dataUrl;
  } catch (error) {
    throw new StageError("FRAME_ENCODE", "선택 영역을 OCR 이미지로 만들지 못했습니다.", error);
  }
}

function selectCrop(frameUrl: string, initialCrop?: CropRect | null): Promise<CropRect | null> {
  return new Promise((resolve, reject) => {
    document.getElementById(CROP_UI_ID)?.remove();
    const root = document.createElement("section");
    root.id = CROP_UI_ID;
    root.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.82);display:flex;align-items:center;justify-content:center;font:14px system-ui,'Malgun Gothic',sans-serif;color:white";
    root.innerHTML = `
      <div style="width:min(1100px,94vw)">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
          <div>
            <strong style="display:block;font-size:18px">번역할 자막 영역을 선택하세요</strong>
            <span style="display:block;margin-top:3px;color:#ddd">파란 영역을 확인하거나 화면을 드래그해 새로 지정할 수 있습니다.</span>
          </div>
          <span data-role="crop-status">선택 영역 확인 중…</span>
        </div>
        <div data-role="crop-stage" style="position:relative;user-select:none;touch-action:none;cursor:crosshair;border:1px solid #aaa;background:#111">
          <img data-role="frame" alt="현재 YouTube 프레임" style="display:block;width:100%;max-height:72vh;object-fit:contain;pointer-events:none" />
          <div data-role="selection" style="position:absolute;border:3px solid #39a9ff;background:rgba(57,169,255,.16);box-shadow:0 0 0 9999px rgba(0,0,0,.38);box-sizing:border-box"></div>
        </div>
        <div style="display:flex;justify-content:space-between;gap:8px;margin-top:12px">
          <button data-action="reset" type="button" style="padding:8px 16px">하단 기본 영역</button>
          <div style="display:flex;gap:8px">
          <button data-action="cancel" type="button" style="padding:8px 16px">취소</button>
          <button data-action="confirm" type="button" style="padding:8px 16px;font-weight:700">이 영역 사용</button>
          </div>
        </div>
      </div>`;
    document.documentElement.append(root);

    const image = root.querySelector<HTMLImageElement>('[data-role="frame"]')!;
    const stage = root.querySelector<HTMLElement>('[data-role="crop-stage"]')!;
    const selection = root.querySelector<HTMLElement>('[data-role="selection"]')!;
    const status = root.querySelector<HTMLElement>('[data-role="crop-status"]')!;
    const defaultCrop: CropRect = { x: 0.05, y: 0.65, width: 0.9, height: 0.3 };
    let crop: CropRect = copyCrop(initialCrop ?? defaultCrop);
    let start: { x: number; y: number } | null = null;

    const render = () => {
      selection.style.left = `${crop.x * 100}%`;
      selection.style.top = `${crop.y * 100}%`;
      selection.style.width = `${crop.width * 100}%`;
      selection.style.height = `${crop.height * 100}%`;
      status.textContent = `${initialCrop ? "기존 영역" : "선택 영역"} · x ${Math.round(crop.x * 100)}% · y ${Math.round(crop.y * 100)}% · 폭 ${Math.round(crop.width * 100)}% · 높이 ${Math.round(crop.height * 100)}%`;
    };

    const point = (event: PointerEvent) => {
      const rect = stage.getBoundingClientRect();
      return {
        x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
      };
    };

    stage.addEventListener("pointerdown", (event) => {
      start = point(event);
      stage.setPointerCapture(event.pointerId);
      crop = { x: start.x, y: start.y, width: 0.01, height: 0.01 };
      render();
    });
    stage.addEventListener("pointermove", (event) => {
      if (!start) return;
      const current = point(event);
      crop = {
        x: Math.min(start.x, current.x),
        y: Math.min(start.y, current.y),
        width: Math.max(0.01, Math.abs(current.x - start.x)),
        height: Math.max(0.01, Math.abs(current.y - start.y))
      };
      render();
    });
    stage.addEventListener("pointerup", () => { start = null; });
    root.querySelector('[data-action="reset"]')!.addEventListener("click", () => {
      crop = copyCrop(defaultCrop);
      render();
    });
    root.querySelector('[data-action="cancel"]')!.addEventListener("click", () => {
      root.remove();
      resolve(null);
    });
    root.querySelector('[data-action="confirm"]')!.addEventListener("click", () => {
      if (crop.width < 0.02 || crop.height < 0.02) {
        status.textContent = "선택 영역이 너무 작습니다. 다시 드래그하세요.";
        return;
      }
      root.remove();
      resolve(crop);
    });
    image.addEventListener("load", render, { once: true });
    image.src = frameUrl;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") root.querySelector<HTMLButtonElement>('[data-action="cancel"]')?.click();
      if (event.key === "Enter") root.querySelector<HTMLButtonElement>('[data-action="confirm"]')?.click();
    };
    root.addEventListener("keydown", onKeyDown);
    root.tabIndex = -1;
    root.focus();
  });
}

function pipelineReadyPromise(): Promise<void> {
  return new Promise((resolve, reject) => {
    pipelineResolve = resolve;
    pipelineReject = reject;
  });
}

async function sendCroppedFrame(): Promise<void> {
  if (!activeCrop || document.visibilityState !== "visible") return;
  if (recognitionVideoKey && currentVideoKey() !== recognitionVideoKey) {
    stopRecognition("youtube-video-navigation");
    showStatus("OVERLAY", "다른 영상으로 이동하여 로컬 자막 인식을 중지했습니다.", 1600);
    return;
  }
  const video = largestVideo();
  if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
  if (video !== observedVideo) observeVideoSeek();
  if (video.seeking) return;
  if (video.currentTime === lastVideoTime) return;
  if (lastVideoTime >= 0 && Math.abs(video.currentTime - lastVideoTime) >= 4) {
    await resetAfterSeek("time-discontinuity");
  }
  await seekResetPromise;
  lastVideoTime = video.currentTime;
  try {
    const dataUrl = croppedFrameDataUrl(video, activeCrop);
    tracePipeline("CAPTURED", {
      videoTime: Number(video.currentTime.toFixed(3)),
      readyState: video.readyState,
      dataUrlBytes: dataUrl.length
    });
    await chrome.runtime.sendMessage({
      type: "VIDEO_CROP_FRAME",
      dataUrl,
      sourceUrl: location.href,
      sourceLanguage: "ja",
      targetLanguage: activeTargetLanguage,
      translationEngine: "gemma",
      seekSequence,
      videoTime: video.currentTime
    });
  } catch (error) {
    const detail = errorDetails(error);
    showStatus(detail.stage, detail.message);
    stopRecognition();
  }
}

function resetAfterSeek(reasonOrEvent: string | Event = "seeking-event"): Promise<void> {
  if (cropTimer === null) return Promise.resolve();
  const reason = typeof reasonOrEvent === "string" ? reasonOrEvent : "seeking-event";
  seekSequence += 1;
  lastVideoTime = -1;
  emptyFrameCount = 0;
  hideSubtitle();
  tracePipeline("SEEK_RESET", { reason, videoTime: observedVideo?.currentTime ?? null });
  const resetSequence = seekSequence;
  seekResetPromise = seekResetPromise.then(() => chrome.runtime.sendMessage({
    type: "RESET_VIDEO_OCR_STATE",
    seekSequence: resetSequence
  })).then(() => undefined).catch(() => undefined);
  return seekResetPromise;
}

function observeVideoSeek(): void {
  const video = largestVideo();
  if (observedVideo === video) return;
  observedVideo?.removeEventListener("seeking", resetAfterSeek);
  observedVideo?.removeEventListener("seeked", captureAfterSeek);
  observedVideo = video;
  observedVideo?.addEventListener("seeking", resetAfterSeek);
  observedVideo?.addEventListener("seeked", captureAfterSeek);
}

async function captureAfterSeek(): Promise<void> {
  if (cropTimer === null) return;
  await seekResetPromise;
  lastVideoTime = -1;
  tracePipeline("SEEKED_CAPTURE", { videoTime: observedVideo?.currentTime ?? null });
  await sendCroppedFrame();
}

function startRecognition(intervalMs: number): void {
  if (cropTimer !== null) clearInterval(cropTimer);
  activeIntervalMs = Math.max(750, intervalMs);
  recognitionVideoKey = currentVideoKey();
  emptyFrameCount = 0;
  observeVideoSeek();
  void sendCroppedFrame();
  cropTimer = window.setInterval(() => void sendCroppedFrame(), activeIntervalMs);
  updatePlayerButton();
}

function pauseRecognitionTimer(): void {
  if (cropTimer !== null) clearInterval(cropTimer);
  cropTimer = null;
  lastVideoTime = -1;
  updatePlayerButton();
}

function stopRecognition(reason = "user-stop"): void {
  pauseRecognitionTimer();
  activeCrop = null;
  recognitionVideoKey = null;
  lastVideoTime = -1;
  emptyFrameCount = 0;
  observedVideo?.removeEventListener("seeking", resetAfterSeek);
  observedVideo?.removeEventListener("seeked", captureAfterSeek);
  observedVideo = null;
  hideSubtitle();
  void chrome.runtime.sendMessage({ type: "STOP_VIDEO_OCR", reason }).catch(() => {});
  updatePlayerButton();
}

function stopAfterYouTubeNavigation(): void {
  if (cropTimer === null || !recognitionVideoKey) return;
  if (currentVideoKey() === recognitionVideoKey) return;
  stopRecognition("youtube-spa-navigation");
  showStatus("OVERLAY", "다른 영상으로 이동하여 로컬 자막 인식을 중지했습니다.", 1600);
}

document.addEventListener("yt-navigate-finish", stopAfterYouTubeNavigation, { capture: true });
window.addEventListener("popstate", () => window.setTimeout(stopAfterYouTubeNavigation, 0), { capture: true });

window.addEventListener("pagehide", () => {
  if (cropTimer === null && !cropFlowActive) return;
  pauseRecognitionTimer();
  recognitionVideoKey = null;
  void chrome.runtime.sendMessage({ type: "STOP_VIDEO_OCR", reason: "pagehide" }).catch(() => {});
}, { capture: true });

async function beginCropFlow(): Promise<void> {
  const video = largestVideo();
  if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    showStatus("FRAME_CAPTURE", "재생 가능한 YouTube 영상을 찾지 못했습니다.");
    return;
  }
  if (cropFlowActive) return;
  cropFlowActive = true;

  const wasPaused = video.paused;
  const previousCrop = activeCrop ? copyCrop(activeCrop) : null;
  const wasRunning = cropTimer !== null && previousCrop !== null;
  try {
    const assets = await chrome.storage.local.get({
      ocrAssetsStatus: "not-ready",
      ocrRuntimeStatus: "not-ready",
      targetLanguage: "ko",
      intervalMs: 1000,
      translateGemmaPreparedStatus: "not-ready",
      translateGemmaModel: null
    });
    const legacyReady = assets.ocrAssetsStatus === "not-ready" && assets.ocrRuntimeStatus === "ready";
    if (assets.ocrAssetsStatus !== "ready" && !legacyReady) {
      showStatus("MODEL_ASSETS", "Small OCR 모델을 먼저 다운로드해야 합니다. 설정 페이지를 엽니다.");
      await chrome.runtime.sendMessage({ type: "OPEN_SETTINGS" });
      return;
    }
    const targetLanguage = assets.targetLanguage === "en" ? "en" : "ko";
    activeTargetLanguage = targetLanguage;
    // A model prepared before revision pinning has no stored catalog entry and must be prepared again.
    if (assets.translateGemmaPreparedStatus !== "ready" || !assets.translateGemmaModel) {
      showStatus("MODEL_ASSETS", "TranslateGemma 4B 모델을 먼저 준비해야 합니다. 설정 페이지를 엽니다.");
      await chrome.runtime.sendMessage({ type: "OPEN_SETTINGS" });
      return;
    }

    if (wasRunning && previousCrop) {
      await resetAfterSeek("crop-reselection");
      pauseRecognitionTimer();
      video.pause();
      showStatus("CROP_SELECTION", "기존 자막 영역을 불러오는 중…");
      const frameUrl = fullFrameDataUrl(video);
      const crop = await selectCrop(frameUrl, previousCrop);
      activeCrop = crop ?? previousCrop;
      if (crop) rememberCrop(crop);
      tracePipeline("CROP_RESELECTED", {
        changed: crop !== null,
        x: Number(activeCrop.x.toFixed(4)),
        y: Number(activeCrop.y.toFixed(4)),
        width: Number(activeCrop.width.toFixed(4)),
        height: Number(activeCrop.height.toFixed(4))
      });
      if (!wasPaused) await video.play().catch(() => {});
      showStatus("CROP_SELECTION", crop ? "새 자막 영역을 적용했습니다." : "기존 자막 영역을 계속 사용합니다.", 1600);
      startRecognition(Number(assets.intervalMs) || 1000);
      return;
    }

    video.pause();
    showStatus("FRAME_CAPTURE", "현재 영상 프레임을 가져오는 중…");
    const frameUrl = fullFrameDataUrl(video);
    const ready = pipelineReadyPromise();
    try {
      await chrome.runtime.sendMessage({
        type: "PREPARE_PIPELINE",
        sourceLanguage: "ja",
        targetLanguage,
        translationEngine: "gemma"
      });
    } catch (error) {
      throw new StageError("OCR_INITIALIZE", "오프스크린 모델 준비 요청을 전달하지 못했습니다.", error);
    }
    const crop = await selectCrop(frameUrl, rememberedCrop());
    if (!crop) {
      pipelineResolve = null;
      pipelineReject = null;
      await chrome.runtime.sendMessage({ type: "STOP_VIDEO_OCR" }).catch(() => {});
      if (!wasPaused) await video.play().catch(() => {});
      showStatus("CROP_SELECTION", "영역 선택을 취소했습니다.", 1600);
      return;
    }
    showStatus("CROP_SELECTION", "선택 영역을 저장했습니다. 모델 준비를 기다리는 중…");
    await ready;
    activeCrop = crop;
    rememberCrop(crop);
    tracePipeline("CROP_SELECTED", {
      remembered: rememberedCrops.has(currentVideoKey()),
      x: Number(crop.x.toFixed(4)),
      y: Number(crop.y.toFixed(4)),
      width: Number(crop.width.toFixed(4)),
      height: Number(crop.height.toFixed(4))
    });
    if (!wasPaused) await video.play().catch(() => {});
    showStatus("PIPELINE_READY", "OCR와 번역 모델 준비 완료. 선택 영역 인식을 시작합니다.");
    startRecognition(Number(assets.intervalMs) || 1000);
  } catch (error) {
    pipelineResolve = null;
    pipelineReject = null;
    if (!wasPaused) await video.play().catch(() => {});
    const detail = errorDetails(error);
    showStatus(detail.stage, detail.message);
  } finally {
    cropFlowActive = false;
  }
}

chrome.runtime.onMessage.addListener((message: ContentMessage) => {
  try {
    if (message.type === "PIPELINE_STATUS") {
      showStatus(message.stage, message.message);
      if (message.status === "error") {
        console.error(`[Local subtitle translator: ${message.stage}]`, message.message, message.details ?? "");
      }
      if (message.stage === "PIPELINE_READY" && message.status === "ready") {
        pipelineResolve?.();
        pipelineResolve = null;
        pipelineReject = null;
      } else if (message.status === "error") {
        pipelineReject?.(new StageError(message.stage, message.message));
        pipelineResolve = null;
        pipelineReject = null;
      }
    } else if (message.type === "SHOW_SUBTITLE") {
      if ((message.seekSequence ?? 0) !== seekSequence) {
        tracePipeline("RESULT_DROPPED", { resultSequence: message.seekSequence ?? 0, kind: "subtitle" });
        return;
      }
      tracePipeline("RESULT_ACCEPTED", { kind: "subtitle", duplicate: message.duplicate === true });
      hideStatus();
      emptyFrameCount = 0;
      if (message.duplicate) return;
      const ui = subtitleOverlay();
      ui.root.style.display = "block";
      ui.text.textContent = message.korean?.trim() || message.japanese;
    } else if (message.type === "OCR_EMPTY") {
      if ((message.seekSequence ?? 0) !== seekSequence) {
        tracePipeline("RESULT_DROPPED", { resultSequence: message.seekSequence ?? 0, kind: "empty" });
        return;
      }
      tracePipeline("RESULT_ACCEPTED", { kind: "empty" });
      hideStatus();
      emptyFrameCount += 1;
      if (emptyFrameCount >= 2) hideSubtitle();
    } else if (message.type === "OPEN_CROP_SELECTOR") {
      void beginCropFlow();
    }
  } catch (error) {
    const detail = errorDetails(error);
    showStatus(detail.stage, detail.message);
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.targetLanguage) {
    activeTargetLanguage = changes.targetLanguage.newValue === "en" ? "en" : "ko";
  }
  if (changes.intervalMs && cropTimer !== null) {
    const nextInterval = Number(changes.intervalMs.newValue);
    if (Number.isFinite(nextInterval)) startRecognition(nextInterval);
  }
});

function controlButton(): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ytp-button";
  button.dataset.control = "ocr";
  button.title = "자막 영역 선택 또는 다시 선택";
  button.style.cssText = "width:auto;min-width:48px;padding:0 8px;font:600 12px system-ui;color:#fff;vertical-align:top";
  button.addEventListener("click", () => void beginCropFlow());
  return button;
}

function stopButton(): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ytp-button";
  button.dataset.control = "ocr-stop";
  button.title = "로컬 자막 번역 중지";
  button.setAttribute("aria-label", "로컬 자막 번역 중지");
  button.style.cssText = "display:none;width:34px;padding:0 7px;font:700 13px system-ui;color:#fff;vertical-align:top";
  button.textContent = "■";
  button.addEventListener("click", () => {
    stopRecognition();
    showStatus("OVERLAY", "로컬 자막 인식을 중지했습니다.", 1600);
  });
  return button;
}

function updatePlayerButton(): void {
  const button = document.querySelector<HTMLButtonElement>(`#${CONTROL_ID} [data-control="ocr"]`);
  const stop = document.querySelector<HTMLButtonElement>(`#${CONTROL_ID} [data-control="ocr-stop"]`);
  if (button) {
    button.textContent = cropTimer === null ? "OCR" : "영역 수정";
    button.setAttribute("aria-label", cropTimer === null ? "자막 영역 선택" : "자막 영역 다시 선택");
  }
  if (stop) stop.style.display = cropTimer === null ? "none" : "inline-block";
}

function installPlayerControl(): void {
  if (document.getElementById(CONTROL_ID)) return;
  const controls = document.querySelector<HTMLElement>(".ytp-right-controls");
  if (!controls) return;
  const root = document.createElement("span");
  root.id = CONTROL_ID;
  root.append(controlButton(), stopButton());
  controls.prepend(root);
  updatePlayerButton();
}

new MutationObserver(installPlayerControl).observe(document.documentElement, { childList: true, subtree: true });
installPlayerControl();
