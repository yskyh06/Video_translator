import { PaddleOCR } from "@paddleocr/paddleocr-js";
import { deleteTranslateGemmaCache, TranslateGemma } from "./translategemma";
import {
  loadDefaultTranslateGemmaPrompt,
  loadTranslateGemmaPrompt,
  TRANSLATEGEMMA_PROMPT_MAX_LENGTH,
  TRANSLATEGEMMA_PROMPT_STORAGE_KEY,
  validateTranslateGemmaPrompt
} from "./translation-prompt";
import { loadCatalog, type CatalogFallbackReason, type CatalogModel } from "./catalog";
import { BUNDLED_CATALOG } from "./bundled-catalog";
import { cachedModelBytes, deleteModelCache, verifyDownload, type DownloadCheck } from "./download-check";
import "7.css/dist/7.scoped.css";
import "./settings.css";

const targetLanguage = document.querySelector<HTMLSelectElement>("#target-language")!;
const captureInterval = document.querySelector<HTMLSelectElement>("#capture-interval")!;
const prepareOcr = document.querySelector<HTMLButtonElement>("#prepare-ocr")!;
const prepareGemma = document.querySelector<HTMLButtonElement>("#prepare-gemma")!;
const deleteGemma = document.querySelector<HTMLButtonElement>("#delete-gemma")!;
const ocrStatus = document.querySelector<HTMLElement>("#ocr-status")!;
const gemmaStatus = document.querySelector<HTMLElement>("#gemma-status")!;
const message = document.querySelector<HTMLElement>("#settings-message")!;
const pipelineTrace = document.querySelector<HTMLElement>("#pipeline-trace")!;
const translationPrompt = document.querySelector<HTMLTextAreaElement>("#translation-prompt")!;
const saveTranslationPrompt = document.querySelector<HTMLButtonElement>("#save-translation-prompt")!;
const resetTranslationPrompt = document.querySelector<HTMLButtonElement>("#reset-translation-prompt")!;
const translationPromptCount = document.querySelector<HTMLElement>("#translation-prompt-count")!;
const catalogStatus = document.querySelector<HTMLElement>("#catalog-status")!;

// The catalog server deployed by CI on this PC. Its list is validated; the bundled list is the fallback.
const CATALOG_URL = "http://localhost/catalog";
const FALLBACK_REASONS: Record<CatalogFallbackReason, string> = {
  unreachable: "서버 연결 안 됨",
  timeout: "서버 응답 3초 초과",
  invalid: "서버 응답 형식 오류",
  empty: "서버 목록에 쓸 수 있는 모델 없음"
};

async function loadModelCatalog(): Promise<CatalogModel> {
  const result = await loadCatalog(async () => {
    const response = await fetch(CATALOG_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  }, BUNDLED_CATALOG);
  const model = result.models.find((entry) => entry.id === BUNDLED_CATALOG[0]!.id) ?? result.models[0]!;
  const pinned = `${model.label}, revision ${model.revision.slice(0, 7)}`;
  catalogStatus.textContent = result.source === "server"
    ? `모델 목록: 서버 (${pinned})`
    : `모델 목록: 내장 목록 (${pinned}) — ${FALLBACK_REASONS[result.reason ?? "unreachable"]}`;
  return model;
}
const catalogModel = loadModelCatalog();

function downloadProblem(check: Exclude<DownloadCheck, { ok: true }>): string {
  if (check.reason === "size_mismatch") {
    const sizes = `${check.actualBytes.toLocaleString("ko-KR")} / ${check.expectedBytes.toLocaleString("ko-KR")} 바이트`;
    return check.cacheDeleted
      ? `다운로드 크기가 목록과 다릅니다 (${sizes}). 이 버전의 캐시를 삭제했으니 다시 준비해 주세요.`
      : `다운로드 크기가 목록과 다릅니다 (${sizes}). 캐시 삭제에도 실패했습니다. 캐시 삭제 후 다시 준비해 주세요.`;
  }
  return check.reason === "not_downloaded"
    ? "브라우저 캐시에서 모델 파일을 찾지 못했습니다."
    : "캐시 크기를 확인하지 못했습니다. 캐시는 그대로 두었습니다.";
}

function updatePromptCount(): void {
  const count = translationPrompt.value.length;
  translationPromptCount.textContent = `${count.toLocaleString("ko-KR")} / ${TRANSLATEGEMMA_PROMPT_MAX_LENGTH.toLocaleString("ko-KR")}자`;
  translationPromptCount.classList.toggle("prompt-too-long", count > TRANSLATEGEMMA_PROMPT_MAX_LENGTH);
}

interface PipelineTraceEntry {
  at: number;
  tabId?: number;
  event: string;
  seekSequence?: number;
  frameId?: number;
  details?: Record<string, unknown>;
}

async function refreshPipelineTrace(): Promise<void> {
  const response = await chrome.runtime.sendMessage({ type: "GET_PIPELINE_TRACE" }) as { entries?: PipelineTraceEntry[] };
  const entries = Array.isArray(response?.entries) ? response.entries : [];
  pipelineTrace.textContent = entries.length === 0
    ? "진단 기록이 없습니다."
    : entries.map((entry) => {
      const time = new Date(entry.at).toLocaleTimeString("ko-KR", { hour12: false });
      const identity = [
        entry.tabId === undefined ? "" : `tab=${entry.tabId}`,
        entry.seekSequence === undefined ? "" : `seq=${entry.seekSequence}`,
        entry.frameId === undefined ? "" : `frame=${entry.frameId}`
      ].filter(Boolean).join(" ");
      const details = entry.details && Object.keys(entry.details).length > 0 ? ` ${JSON.stringify(entry.details)}` : "";
      return `${time} ${entry.event}${identity ? ` [${identity}]` : ""}${details}`;
    }).join("\n");
}

async function loadSettings(): Promise<void> {
  const stored = await chrome.storage.local.get({
    targetLanguage: "ko",
    intervalMs: 1000,
    ocrAssetsStatus: "not-ready",
    ocrAssetsMessage: "모델을 다운로드하지 않음",
    ocrRuntimeStatus: "not-ready",
    translateGemmaPreparedStatus: "not-ready",
    translateGemmaModel: null
  });
  targetLanguage.value = stored.targetLanguage === "en" ? "en" : "ko";
  captureInterval.value = String([1000, 2000, 3000].includes(Number(stored.intervalMs)) ? stored.intervalMs : 1000);
  await chrome.storage.local.set({ translationEngine: "gemma", translationEngineVersion: 3 });

  const migratedFromLegacy = stored.ocrAssetsStatus === "not-ready" && stored.ocrRuntimeStatus === "ready";
  if (migratedFromLegacy) {
    await chrome.storage.local.set({ ocrAssetsStatus: "ready", ocrAssetsMessage: "Small 모델 다운로드 완료" });
  }
  ocrStatus.textContent = migratedFromLegacy ? "Small 모델 다운로드 완료" : String(stored.ocrAssetsMessage);
  gemmaStatus.textContent = stored.translateGemmaPreparedStatus === "ready" && stored.translateGemmaModel
    ? "TranslateGemma 준비 완료"
    : stored.translateGemmaPreparedStatus === "error" ? "이전 준비 실패 — 캐시 삭제 후 다시 시도해 주세요" : "모델 준비 필요";
  translationPrompt.value = await loadTranslateGemmaPrompt();
  updatePromptCount();
  message.textContent = "설정을 불러왔습니다. 현재 번역기는 TranslateGemma 4B로 고정되어 있습니다.";
}

translationPrompt.addEventListener("input", updatePromptCount);

saveTranslationPrompt.addEventListener("click", async () => {
  try {
    const prompt = validateTranslateGemmaPrompt(translationPrompt.value);
    await chrome.storage.local.set({ [TRANSLATEGEMMA_PROMPT_STORAGE_KEY]: prompt });
    translationPrompt.value = prompt;
    updatePromptCount();
    message.textContent = "자막 번역 프롬프트를 저장했습니다. 다음 번역 요청부터 적용됩니다.";
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : String(error);
  }
});

resetTranslationPrompt.addEventListener("click", async () => {
  if (!confirm("사용자 프롬프트를 지우고 확장 프로그램의 기본 프롬프트로 되돌릴까요?")) return;
  try {
    const defaultPrompt = await loadDefaultTranslateGemmaPrompt();
    await chrome.storage.local.remove(TRANSLATEGEMMA_PROMPT_STORAGE_KEY);
    translationPrompt.value = defaultPrompt;
    updatePromptCount();
    message.textContent = "기본 자막 번역 프롬프트로 초기화했습니다.";
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : String(error);
  }
});

targetLanguage.addEventListener("change", () => {
  void chrome.storage.local.set({ targetLanguage: targetLanguage.value });
  message.textContent = "번역 언어를 저장했습니다.";
});

captureInterval.addEventListener("change", () => {
  void chrome.storage.local.set({ intervalMs: Number(captureInterval.value) });
  message.textContent = "인식 간격을 저장했습니다.";
});

prepareOcr.addEventListener("click", async () => {
  prepareOcr.disabled = true;
  ocrStatus.textContent = "Small 모델 다운로드 중 (약 31MB)…";
  await chrome.storage.local.set({ ocrAssetsStatus: "loading", ocrAssetsMessage: "Small 모델 다운로드 중" });
  let instance: Awaited<ReturnType<typeof PaddleOCR.create>> | null = null;
  try {
    instance = await PaddleOCR.create({
      initialize: false,
      unsupportedBehavior: "error",
      textDetectionModelName: "PP-OCRv6_small_det",
      textRecognitionModelName: "PP-OCRv6_small_rec",
      ortOptions: { backend: "webgpu", wasmPaths: chrome.runtime.getURL("ort/"), proxy: false }
    });
    ocrStatus.textContent = "모델 압축 해제 및 WebGPU 초기화 중…";
    const summary = await instance.initialize();
    if (summary.detProvider !== "webgpu" || summary.recProvider !== "webgpu") {
      throw new Error(`WebGPU 초기화 실패: det=${summary.detProvider}, rec=${summary.recProvider}`);
    }
    ocrStatus.textContent = "Small OCR 준비 완료 (WebGPU)";
    message.textContent = "OCR 모델 다운로드와 WebGPU 검증이 완료되었습니다.";
    await chrome.storage.local.set({
      ocrAssetsStatus: "ready",
      ocrAssetsMessage: "Small 모델 다운로드 완료",
      ocrAssetsPreparedAt: Date.now()
    });
  } catch (error) {
    const errorText = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
    ocrStatus.textContent = error instanceof Error ? error.message : String(error);
    message.textContent = "OCR 준비에 실패했습니다. 아래 상태와 콘솔 오류를 확인해 주세요.";
    await chrome.storage.local.set({
      ocrAssetsStatus: "error",
      ocrAssetsMessage: error instanceof Error ? error.message : String(error),
      ocrAssetsError: errorText
    });
    console.error("[OCR model preparation failed]", error);
  } finally {
    await instance?.dispose().catch(() => {});
    prepareOcr.disabled = false;
  }
});

prepareGemma.addEventListener("click", async () => {
  prepareGemma.disabled = true;
  deleteGemma.disabled = true;
  gemmaStatus.textContent = "TranslateGemma 다운로드 및 WebGPU 초기화 중…";
  let instance: TranslateGemma | null = null;
  try {
    const model = await catalogModel;
    instance = await TranslateGemma.create(({ percent }) => {
      gemmaStatus.textContent = `다운로드 및 초기화 ${percent.toFixed(1)}%`;
    }, model);
    const download = await verifyDownload(
      model.sizeBytes,
      () => cachedModelBytes<Request>(caches, model.repo, model.revision),
      () => deleteModelCache<Request>(caches, model.repo, model.revision)
    );
    if (!download.ok) throw new Error(downloadProblem(download));
    const verification = await instance.translate("この列車には乗車券の他に特急券が必要です", "ko");
    if (verification.fallback) throw new Error(`TranslateGemma 검증 번역에 실패했습니다 (${verification.reason}).`);
    gemmaStatus.textContent = "TranslateGemma 준비 완료";
    message.textContent = "TranslateGemma 4B 준비와 검증 번역이 완료되었습니다.";
    await chrome.storage.local.set({
      translateGemmaPreparedStatus: "ready",
      translateGemmaPreparedAt: Date.now(),
      translateGemmaModel: model,
      translationEngine: "gemma",
      translationEngineVersion: 3
    });
  } catch (error) {
    gemmaStatus.textContent = error instanceof Error ? error.message : String(error);
    message.textContent = "TranslateGemma 준비에 실패했습니다. 자동 대체 번역은 사용하지 않습니다. 캐시 삭제 후 다시 준비해 보세요.";
    await chrome.storage.local.set({
      translateGemmaPreparedStatus: "error",
      translationEngine: "gemma",
      translationEngineVersion: 3
    });
    console.error("[TranslateGemma preparation failed]", error);
  } finally {
    await instance?.dispose().catch(() => {});
    prepareGemma.disabled = false;
    deleteGemma.disabled = false;
  }
});

deleteGemma.addEventListener("click", async () => {
  if (!confirm("TranslateGemma 다운로드 캐시를 삭제합니다. 다시 사용하려면 약 3.1GB를 다시 내려받아야 합니다. 계속할까요?")) return;
  prepareGemma.disabled = true;
  deleteGemma.disabled = true;
  try {
    const deleted = await deleteTranslateGemmaCache();
    gemmaStatus.textContent = deleted > 0 ? `캐시 ${deleted}개 항목 삭제 완료` : "삭제할 캐시가 없습니다.";
    message.textContent = "TranslateGemma 캐시를 삭제했습니다. YouTube 번역을 시작하려면 모델을 다시 준비해 주세요.";
    await chrome.storage.local.set({
      translateGemmaPreparedStatus: "not-ready",
      translationEngine: "gemma",
      translationEngineVersion: 3
    });
  } catch (error) {
    gemmaStatus.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    prepareGemma.disabled = false;
    deleteGemma.disabled = false;
  }
});

chrome.runtime.onMessage.addListener((runtimeMessage) => {
  if (runtimeMessage.type !== "RUNTIME_STATUS") return;
  message.textContent = runtimeMessage.status === "ready"
    ? "다운로드한 모델을 WebGPU 메모리에 로드했습니다."
    : `WebGPU 메모리 상태: ${runtimeMessage.message}`;
});

document.querySelector("#open-probe")!.addEventListener("click", () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL("probe.html") });
});
document.querySelector("#refresh-pipeline-trace")!.addEventListener("click", () => void refreshPipelineTrace());
document.querySelector("#clear-pipeline-trace")!.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "CLEAR_PIPELINE_TRACE" });
  await refreshPipelineTrace();
});

void loadSettings();
