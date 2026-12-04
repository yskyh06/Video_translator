import { PaddleOCR } from "@paddleocr/paddleocr-js";
import { installProperNounProbe } from "./proper-noun-probe";
import { installTranslateGemmaProbe } from "./translategemma-probe";
import "./probe.css";

type ModelChoice = "small" | "medium";
type OcrInstance = Awaited<ReturnType<typeof PaddleOCR.create>>;

type StoredYouTubeCapture = {
  dataUrl?: string;
  error?: string;
  sourceUrl?: string;
  capturedAt: number;
  viewport?: {
    left: number;
    top: number;
    width: number;
    height: number;
    viewportWidth: number;
    viewportHeight: number;
    currentTime: number;
  };
};

type SubtitleDuplicateState = {
  sourceUrl: string;
  normalizedText: string;
  lastSeenAt: number;
};

const MEDIUM_MODEL_BASE =
  "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0";

const elements = {
  chromeVersion: required("chrome-version"),
  securityStatus: required("security-status"),
  isolationStatus: required("isolation-status"),
  webgpuStatus: required("webgpu-status"),
  gpuStatus: required("gpu-status"),
  modelSelect: required<HTMLSelectElement>("model-select"),
  initializeButton: required<HTMLButtonElement>("initialize-button"),
  modelProgress: required("model-progress"),
  sampleCanvas: required<HTMLCanvasElement>("sample-canvas"),
  runSampleButton: required<HTMLButtonElement>("run-sample-button"),
  imageInput: required<HTMLInputElement>("image-input"),
  verdict: required("verdict"),
  requestedBackend: required("requested-backend"),
  detProvider: required("det-provider"),
  recProvider: required("rec-provider"),
  initializationTime: required("initialization-time"),
  inferenceTime: required("inference-time"),
  recognizedText: required("recognized-text"),
  logOutput: required("log-output"),
  statusMessage: required("status-message")
};

let ocr: OcrInstance | null = null;
let initializedChoice: ModelChoice | null = null;
let currentSourceUrl = "probe://sample";
let memoryDuplicateState: SubtitleDuplicateState | null = null;
let translator: TranslatorInstance | null = null;
let translateGemmaProbe: ReturnType<typeof installTranslateGemmaProbe> | null = null;
let properNounProbe: ReturnType<typeof installProperNounProbe> | null = null;

const DUPLICATE_STATE_KEY = "subtitleDuplicateState";
const DUPLICATE_EXPIRY_MS = 10 * 60 * 1000;

const translationUi = createTranslationUi();

function required<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`필수 화면 요소를 찾을 수 없습니다: ${id}`);
  }
  return element as T;
}

function createTranslationUi() {
  const section = document.createElement("fieldset");
  const legend = document.createElement("legend");
  const controls = document.createElement("div");
  const button = document.createElement("button");
  const status = document.createElement("span");
  const output = document.createElement("p");

  legend.textContent = "일본어 → 한국어 로컬 번역";
  controls.className = "field-row";
  button.type = "button";
  button.textContent = "번역기 준비";
  status.textContent = "지원 여부 확인 전";
  output.id = "translated-text";
  output.textContent = "번역 결과가 여기에 표시됩니다.";
  controls.append(button, status);
  section.append(legend, controls, output);

  document.getElementById("translategemma-probe")?.before(section);
  return { section, button, status, output };
}

async function initializeTranslator(): Promise<void> {
  translationUi.button.disabled = true;
  translationUi.status.textContent = "지원 여부 확인 중";

  try {
    if (!("Translator" in globalThis)) {
      throw new Error("이 Chrome에서는 Translator API를 사용할 수 없습니다.");
    }

    const options = { sourceLanguage: "ja", targetLanguage: "ko" };
    const availability = await Translator.availability(options);
    log("Translator API 지원 상태", { languagePair: "ja → ko", availability });
    if (availability === "unavailable") {
      throw new Error("이 기기에서는 일본어→한국어 번역 언어 팩을 사용할 수 없습니다.");
    }

    translationUi.status.textContent =
      availability === "available" ? "번역기 생성 중" : "언어 팩 다운로드 준비 중";
    translator = await Translator.create({
      ...options,
      monitor(monitor) {
        monitor.addEventListener("downloadprogress", (event) => {
          const loaded = "loaded" in event && typeof event.loaded === "number" ? event.loaded : 0;
          translationUi.status.textContent = `언어 팩 다운로드 ${Math.round(loaded * 100)}%`;
        });
      }
    });

    translationUi.status.textContent = "번역 준비 완료";
    translateGemmaProbe?.setChromeTranslatorReady(true);
    properNounProbe?.setTranslatorReady(true);
    translationUi.button.textContent = "번역기 준비 완료";
    setStatus("일본어→한국어 로컬 번역 준비 완료");
    log("Translator API 초기화 성공", { sourceLanguage: "ja", targetLanguage: "ko" });
  } catch (error) {
    translator = null;
    translateGemmaProbe?.setChromeTranslatorReady(false);
    properNounProbe?.setTranslatorReady(false);
    translationUi.status.textContent = errorMessage(error);
    translationUi.button.disabled = false;
    log("Translator API 초기화 실패", errorDetails(error));
  }
}

async function translateRecognizedText(text: string): Promise<void> {
  if (!translator) {
    translationUi.output.textContent = "번역기가 준비되지 않아 OCR 원문만 표시합니다.";
    return;
  }

  translationUi.status.textContent = "번역 중";
  const startedAt = performance.now();
  try {
    const sourceLines = text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);
    const translatedLines: string[] = [];
    for (const line of sourceLines) {
      const sentence = /[。！？!?]$/u.test(line) ? line : `${line}。`;
      translatedLines.push((await translator.translate(sentence)).trim());
    }
    const translated = translatedLines.join("\n");
    const elapsedMs = performance.now() - startedAt;
    translationUi.output.textContent = translated;
    translationUi.status.textContent = `번역 완료 (${formatMs(elapsedMs)})`;
    log("일본어→한국어 번역 완료", {
      source: text,
      translated,
      sourceLineCount: sourceLines.length,
      translationMode: "line-by-line",
      elapsedMs
    });
  } catch (error) {
    translationUi.status.textContent = "번역 실패";
    translationUi.output.textContent = errorMessage(error);
    log("일본어→한국어 번역 실패", errorDetails(error));
  }
}

function log(message: string, data?: unknown): void {
  const timestamp = new Date().toLocaleTimeString("ko-KR", { hour12: false });
  const details = data === undefined ? "" : `\n${JSON.stringify(data, null, 2)}`;
  elements.logOutput.textContent += `[${timestamp}] ${message}${details}\n`;
  elements.logOutput.scrollTop = elements.logOutput.scrollHeight;
}

function errorDetails(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) {
    return { value: String(error) };
  }

  return {
    name: error.name,
    message: error.message,
    stack: error.stack ?? "(stack unavailable)",
    cause:
      "cause" in error && error.cause !== undefined
        ? error.cause instanceof Error
          ? errorDetails(error.cause)
          : String(error.cause)
        : undefined
  };
}

function setStatus(message: string): void {
  elements.statusMessage.textContent = message;
}

function setVerdict(kind: "neutral" | "success" | "failure", message: string): void {
  elements.verdict.className = `verdict ${kind}`;
  elements.verdict.textContent = message;
}

function formatMs(value: number): string {
  return `${Math.round(value).toLocaleString("ko-KR")} ms`;
}

function normalizeSubtitleText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, "").trim();
}

async function checkAndRememberSubtitle(text: string): Promise<boolean> {
  const normalizedText = normalizeSubtitleText(text);
  if (!normalizedText) return false;

  const now = Date.now();
  let previous = memoryDuplicateState;
  if (typeof chrome !== "undefined" && chrome.storage?.session) {
    const stored = await chrome.storage.session.get(DUPLICATE_STATE_KEY);
    previous = (stored[DUPLICATE_STATE_KEY] as SubtitleDuplicateState | undefined) ?? null;
  }

  const isDuplicate = Boolean(
    previous &&
      now - previous.lastSeenAt <= DUPLICATE_EXPIRY_MS &&
      previous.sourceUrl === currentSourceUrl &&
      previous.normalizedText === normalizedText
  );
  const next = { sourceUrl: currentSourceUrl, normalizedText, lastSeenAt: now };
  memoryDuplicateState = next;

  if (typeof chrome !== "undefined" && chrome.storage?.session) {
    await chrome.storage.session.set({ [DUPLICATE_STATE_KEY]: next });
  }

  return isDuplicate;
}

function drawSample(): void {
  const context = elements.sampleCanvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D 컨텍스트를 만들 수 없습니다.");
  }

  const gradient = context.createLinearGradient(0, 0, 960, 240);
  gradient.addColorStop(0, "#182848");
  gradient.addColorStop(1, "#4b6cb7");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 960, 240);

  context.font = '700 48px "Yu Gothic UI", "Meiryo", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineWidth = 8;
  context.strokeStyle = "rgba(0, 0, 0, 0.95)";
  context.fillStyle = "#ffffff";

  const lines = ["これは日本語の字幕です", "複数行も認識します"];
  lines.forEach((line, index) => {
    const y = 82 + index * 76;
    context.strokeText(line, 480, y);
    context.fillText(line, 480, y);
  });
}

async function loadYouTubeCapture(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const hasCaptureRequest = params.has("youtubeCapture") || params.has("youtubeCaptureError");
  if (
    !hasCaptureRequest ||
    typeof chrome === "undefined" ||
    !chrome.storage?.session
  ) {
    return;
  }

  const stored = await chrome.storage.session.get("youtubeFrameCapture");
  const capture = stored.youtubeFrameCapture as StoredYouTubeCapture | undefined;
  if (!capture) {
    log("YouTube 캡처 불러오기 실패", { message: "저장된 캡처가 없습니다." });
    return;
  }
  if (capture.error || !capture.dataUrl || !capture.viewport) {
    log("YouTube 캡처 실패", { message: capture.error ?? "캡처 데이터가 불완전합니다." });
    return;
  }

  const image = new Image();
  image.src = capture.dataUrl;
  await image.decode();

  const { viewport } = capture;
  currentSourceUrl = capture.sourceUrl ?? "youtube://unknown";
  const scaleX = image.naturalWidth / viewport.viewportWidth;
  const scaleY = image.naturalHeight / viewport.viewportHeight;
  const subtitleStartRatio = 0.65;
  const sourceX = viewport.left * scaleX;
  const sourceY = (viewport.top + viewport.height * subtitleStartRatio) * scaleY;
  const sourceWidth = viewport.width * scaleX;
  const sourceHeight = viewport.height * (1 - subtitleStartRatio) * scaleY;
  const canvas = elements.sampleCanvas;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("YouTube 캡처를 그릴 Canvas 2D 컨텍스트가 없습니다.");

  canvas.width = Math.max(1, Math.round(sourceWidth));
  canvas.height = Math.max(1, Math.round(sourceHeight));
  context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    canvas.width,
    canvas.height
  );

  setStatus("YouTube 자막 영역 캡처 준비 완료");
  setVerdict("neutral", "YouTube 영상 하단 35%를 가져왔습니다. 모델 초기화 후 기본 이미지 인식을 실행하세요.");
  log("YouTube 자막 영역 캡처 완료", {
    sourceUrl: capture.sourceUrl,
    videoTimeSeconds: viewport.currentTime,
    cropSize: `${canvas.width}x${canvas.height}`,
    subtitleRegion: "영상 하단 35%",
    capturedAt: new Date(capture.capturedAt).toISOString()
  });
}

async function inspectEnvironment(): Promise<void> {
  elements.chromeVersion.textContent = navigator.userAgent;
  elements.securityStatus.textContent = globalThis.isSecureContext ? "정상 (보안 컨텍스트)" : "실패";
  elements.isolationStatus.textContent = globalThis.crossOriginIsolated ? "정상" : "비활성화";

  if (!("gpu" in navigator)) {
    elements.webgpuStatus.textContent = "지원되지 않음";
    elements.gpuStatus.textContent = "확인 불가";
    setVerdict("failure", "이 Chrome 환경에서는 WebGPU를 사용할 수 없습니다.");
    return;
  }

  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) {
      elements.webgpuStatus.textContent = "어댑터 없음";
      elements.gpuStatus.textContent = "확인 불가";
      setVerdict("failure", "WebGPU GPU 어댑터를 찾지 못했습니다.");
      return;
    }

    elements.webgpuStatus.textContent = "사용 가능";
    const info = adapter.info;
    elements.gpuStatus.textContent = [info.vendor, info.architecture, info.device, info.description]
      .filter(Boolean)
      .join(" / ") || "WebGPU 어댑터 감지됨 (상세 이름 비공개)";
    log("WebGPU 환경 확인 완료", info);
  } catch (error) {
    elements.webgpuStatus.textContent = "초기화 오류";
    elements.gpuStatus.textContent = errorMessage(error);
    setVerdict("failure", "WebGPU 초기화에 실패했습니다.");
    log("WebGPU 환경 확인 실패", errorMessage(error));
  }
}

function modelOptions(choice: ModelChoice) {
  const runningAsExtension = typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);
  const wasmPaths = runningAsExtension
    ? chrome.runtime.getURL("ort/")
    : new URL("/ort/", globalThis.location.href).toString();
  const shared = {
    initialize: false,
    unsupportedBehavior: "error" as const,
    ortOptions: {
      backend: "webgpu" as const,
      wasmPaths,
      proxy: false
    }
  };

  if (choice === "small") {
    return {
      ...shared,
      textDetectionModelName: "PP-OCRv6_small_det",
      textRecognitionModelName: "PP-OCRv6_small_rec"
    };
  }

  return {
    ...shared,
    textDetectionModelName: "PP-OCRv6_medium_det",
    textDetectionModelAsset: {
      url: `${MEDIUM_MODEL_BASE}/PP-OCRv6_medium_det_onnx_infer.tar`
    },
    textRecognitionModelName: "PP-OCRv6_medium_rec",
    textRecognitionModelAsset: {
      url: `${MEDIUM_MODEL_BASE}/PP-OCRv6_medium_rec_onnx_infer.tar`
    }
  };
}

async function initializeSelectedModel(): Promise<void> {
  const choice = elements.modelSelect.value as ModelChoice;
  elements.initializeButton.disabled = true;
  elements.runSampleButton.disabled = true;
  elements.imageInput.disabled = true;
  elements.modelProgress.hidden = false;
  setStatus(`${choice === "small" ? "Small" : "Medium"} 모델 초기화 중…`);
  setVerdict("neutral", "모델을 내려받고 WebGPU 세션을 생성하고 있습니다.");
  log(`${choice} 모델 초기화 시작`);

  try {
    if (ocr) {
      await ocr.dispose();
      ocr = null;
      initializedChoice = null;
    }

    const startedAt = performance.now();
    const instance = await PaddleOCR.create(modelOptions(choice));
    const summary = await instance.initialize();
    const elapsed = performance.now() - startedAt;

    if (summary.detProvider !== "webgpu" || summary.recProvider !== "webgpu") {
      await instance.dispose();
      throw new Error(
        `WebGPU 전용 검증 실패: det=${summary.detProvider}, rec=${summary.recProvider}`
      );
    }

    ocr = instance;
    initializedChoice = choice;
    elements.requestedBackend.textContent = summary.backend;
    elements.detProvider.textContent = summary.detProvider;
    elements.recProvider.textContent = summary.recProvider;
    elements.initializationTime.textContent = formatMs(elapsed);
    elements.runSampleButton.disabled = false;
    elements.imageInput.disabled = false;
    setVerdict("success", `PP-OCRv6 ${choice} 모델이 WebGPU에서 초기화됐습니다.`);
    setStatus("모델 준비 완료");
    log("모델 초기화 성공", summary);
  } catch (error) {
    setVerdict("failure", `모델 초기화 실패: ${errorMessage(error)}`);
    setStatus("모델 초기화 실패");
    log("모델 초기화 실패", errorMessage(error));
  } finally {
    elements.modelProgress.hidden = true;
    elements.initializeButton.disabled = false;
  }
}

async function runOcr(input: HTMLCanvasElement | Blob, label: string): Promise<void> {
  if (!ocr || !initializedChoice) {
    setVerdict("failure", "먼저 OCR 모델을 초기화해 주세요.");
    return;
  }

  elements.runSampleButton.disabled = true;
  elements.imageInput.disabled = true;
  setStatus(`${label} 인식 중…`);
  log(`${label} OCR 시작`);

  try {
    const [result] = await ocr.predict(input, { textRecScoreThresh: 0.45 });
    if (!result) {
      throw new Error("OCR 결과가 비어 있습니다.");
    }

    const text = result.items.map((item) => item.text).join("\n") || "(인식된 텍스트 없음)";
    elements.requestedBackend.textContent = result.runtime.requestedBackend;
    elements.detProvider.textContent = result.runtime.detProvider;
    elements.recProvider.textContent = result.runtime.recProvider;
    elements.inferenceTime.textContent = formatMs(result.metrics.totalMs);
    elements.recognizedText.textContent = text;

    const strictWebGpu =
      result.runtime.detProvider === "webgpu" && result.runtime.recProvider === "webgpu";
    const duplicate = await checkAndRememberSubtitle(text);
    if (strictWebGpu && duplicate) {
      setVerdict("success", "중복 자막: 직전 결과와 같아 이후 번역 및 화면 갱신을 생략합니다.");
      setStatus("중복 자막 감지");
      log("중복 자막 감지", {
        text,
        sourceUrl: currentSourceUrl,
        duplicateExpiresAfterMinutes: 10,
        metrics: result.metrics
      });
      return;
    }
    await translateRecognizedText(text);
    setVerdict(
      strictWebGpu ? "success" : "failure",
      strictWebGpu
        ? `성공: PP-OCRv6 ${initializedChoice}이 WebGPU에서 일본어를 인식했습니다.`
        : "실패: OCR이 WebGPU 이외의 실행기로 처리됐습니다."
    );
    setStatus("OCR 검증 완료");
    log("OCR 완료", result);
  } catch (error) {
    setVerdict("failure", `OCR 실행 실패: ${errorMessage(error)}`);
    setStatus("OCR 검증 실패");
    log("OCR 실행 실패", errorMessage(error));
  } finally {
    elements.runSampleButton.disabled = false;
    elements.imageInput.disabled = false;
  }
}

function errorMessage(error: unknown): string {
  console.error("[PP-OCR probe captured error]", error);
  if (!(error instanceof Error)) return String(error);
  return `${error.message}\n${error.stack ?? "(stack unavailable)"}`;
}

globalThis.addEventListener("unhandledrejection", (event) => {
  log("처리되지 않은 Promise 오류", errorDetails(event.reason));
});

globalThis.addEventListener("error", (event) => {
  log("처리되지 않은 JavaScript 오류", errorDetails(event.error ?? event.message));
});

elements.initializeButton.addEventListener("click", () => void initializeSelectedModel());
translationUi.button.addEventListener("click", () => void initializeTranslator());
elements.runSampleButton.addEventListener("click", () => void runOcr(elements.sampleCanvas, "기본 이미지"));
elements.imageInput.addEventListener("change", () => {
  const file = elements.imageInput.files?.[0];
  if (file) {
    void runOcr(file, file.name);
  }
});

drawSample();
void loadYouTubeCapture().catch((error) => {
  log("YouTube 캡처 처리 실패", errorDetails(error));
});
void inspectEnvironment();
log("기술 검증 화면 준비 완료");
translateGemmaProbe = installTranslateGemmaProbe(log, async (text) => {
  if (!translator) throw new Error("Translation API 번역기를 먼저 준비해 주세요.");
  const sentence = /[。！？!?]$/u.test(text) ? text : `${text}。`;
  const startedAt = performance.now();
  const translated = (await translator.translate(sentence)).trim();
  return { text: translated, elapsedMs: performance.now() - startedAt };
});
properNounProbe = installProperNounProbe(log, async (text) => {
  if (!translator) throw new Error("Translation API 번역기를 먼저 준비해 주세요.");
  return (await translator.translate(text)).trim();
});
