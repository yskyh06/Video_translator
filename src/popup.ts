import "7.css/dist/7.css";
import "./popup.css";

export {};

const permissionMessage = document.querySelector<HTMLElement>("#permission-message")!;
const popupStatus = document.querySelector<HTMLElement>("#popup-status")!;
const toggleCapture = document.querySelector<HTMLButtonElement>("#toggle-capture")!;
const targetLanguage = document.querySelector<HTMLSelectElement>("#target-language")!;
const captureInterval = document.querySelector<HTMLSelectElement>("#capture-interval")!;
const qualityStatus = document.querySelector<HTMLElement>("#quality-status")!;
const modelStatus = document.querySelector<HTMLElement>("#model-status")!;
let activeTabId: number | undefined;

async function currentYouTubeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.url?.startsWith("https://www.youtube.com/watch") ? tab : undefined;
}

function installTabs(): void {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      for (const candidate of tabs) {
        const selected = candidate === tab;
        candidate.setAttribute("aria-selected", String(selected));
        const panel = document.getElementById(candidate.dataset.tab!);
        if (panel) panel.hidden = !selected;
      }
    });
  }
}

async function loadState(): Promise<void> {
  const [tab, local] = await Promise.all([
    currentYouTubeTab(),
    chrome.storage.local.get({
      targetLanguage: "ko",
      intervalMs: 1000,
      ocrAssetsStatus: "not-ready",
      ocrAssetsMessage: "모델을 다운로드하지 않음",
      ocrRuntimeStatus: "not-ready",
      translateGemmaPreparedStatus: "not-ready"
    })
  ]);
  await chrome.storage.local.set({ translationEngine: "gemma", translationEngineVersion: 3 });
  activeTabId = tab?.id;
  targetLanguage.value = local.targetLanguage === "en" ? "en" : "ko";
  captureInterval.value = String([1000, 2000, 3000].includes(Number(local.intervalMs)) ? Number(local.intervalMs) : 1000);
  qualityStatus.textContent = local.translateGemmaPreparedStatus === "ready"
    ? "TranslateGemma 준비 완료"
    : "전체 설정에서 TranslateGemma 4B 모델을 먼저 준비해 주세요.";
  const legacyReady = local.ocrAssetsStatus === "not-ready" && local.ocrRuntimeStatus === "ready";
  modelStatus.textContent = local.ocrAssetsStatus === "ready" || legacyReady
    ? "Small 모델 다운로드 완료"
    : String(local.ocrAssetsMessage);

  if (!tab?.id) {
    permissionMessage.textContent = "YouTube 영상 탭에서 열어 주세요.";
    popupStatus.textContent = "실행할 YouTube 영상이 없습니다.";
    toggleCapture.disabled = true;
    return;
  }
  permissionMessage.textContent = "현재 영상에서 번역할 자막 영역을 직접 선택합니다.";
  popupStatus.textContent = "영상 프레임은 브라우저 안에서만 처리합니다.";
  toggleCapture.textContent = "자막 영역 선택";
  toggleCapture.disabled = false;
}

chrome.runtime.onMessage.addListener((runtimeMessage) => {
  if (runtimeMessage.type === "PIPELINE_STATUS") {
    popupStatus.textContent = `[${String(runtimeMessage.stage)}] ${String(runtimeMessage.message)}`;
  }
});

toggleCapture.addEventListener("click", async () => {
  if (activeTabId === undefined) return;
  await chrome.runtime.sendMessage({ type: "POPUP_OPEN_CROP", tabId: activeTabId });
  window.close();
});
targetLanguage.addEventListener("change", () => void chrome.storage.local.set({ targetLanguage: targetLanguage.value }));
captureInterval.addEventListener("change", () => void chrome.storage.local.set({ intervalMs: Number(captureInterval.value) }));
document.querySelector<HTMLButtonElement>("#open-model-settings")!.addEventListener("click", () => void chrome.runtime.openOptionsPage());
document.querySelector<HTMLButtonElement>("#open-settings")!.addEventListener("click", () => void chrome.runtime.openOptionsPage());

installTabs();
void loadState();
