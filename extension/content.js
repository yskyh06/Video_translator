const POLL_INTERVAL_MS = 500;
const PLAYBACK_REFRESH_SECONDS = 2;
const DEFAULT_CHUNK_SECONDS = 30;
const CAPTURE_INTERVAL_SECONDS = 0.5;
const JPEG_QUALITY = 0.85;
const MAX_CAPTURE_PIXELS = 1920 * 1080;
const OVERLAY_GRACE_SECONDS = 1.2;
const OVERLAY_LATE_RESULT_WINDOW_SECONDS = 4.2;
const OVERLAY_LATE_MIN_DISPLAY_MS = 1800;
const OVERLAY_EARLY_TOLERANCE_SECONDS = 0.25;
const FRAME_REQUEST_TIMEOUT_MS = 13000;
const CAPTURE_WATCHDOG_INTERVAL_MS = 1000;
const CAPTURE_STALE_SECONDS = 14;
const CAPTURE_SKIP_NOTICE_THRESHOLD = 3;
const CAPTURE_SKIP_STATUS = "복잡한 프레임을 건너뛰는 중입니다.";
const TRANSLATION_BUTTON_LABEL = "영상 번역";
const DEFAULT_LOWER_ROI = Object.freeze([0.0, 0.68, 1.0, 1.0]);
const OVERLAY_LONG_PRESS_MS = 800;
const SUBTITLE_STYLE_VERSION = 2;
const LANGUAGE_LABELS = Object.freeze({ ko: "한국어", en: "영어", ja: "일본어" });
const SUPPORTED_TRANSLATION_LANGUAGES = Object.freeze(["ko", "en", "ja"]);
const DEFAULT_SUBTITLE_STYLE = Object.freeze({
  position: "bottom",
  customPosition: null,
  fontFamily: "sans",
  fontSize: 20,
  textColor: "#ffffff",
  backgroundMode: "semi",
  backgroundOpacity: 0.5,
  outline: "none",
});
const SUBTITLE_POSITIONS = new Set(["top", "center", "bottom"]);
const SUBTITLE_FONT_FAMILIES = new Set(["sans", "serif", "rounded"]);
const SUBTITLE_TEXT_COLORS = new Set(["#ffffff", "#ffeb3b", "#000000"]);
const SUBTITLE_BACKGROUND_MODES = new Set(["none", "semi", "dark"]);
const SUBTITLE_OUTLINES = new Set(["none", "light", "medium"]);
const MIN_SUBTITLE_FONT_SIZE = 18;
const MAX_SUBTITLE_FONT_SIZE = 48;
const SUBTITLE_FONT_SIZE_STEP = 2;

let enabled = false;
let currentVideo = null;
let pollTimer = null;
let captureWatchdogTimer = null;
let pollInProgress = false;
let lastPlaybackTime = null;
let lastPlaybackChunk = null;
let lastErrorLogTime = 0;
let lastCaptureTimestamp = null;
let captureInProgress = false;
let captureAttemptId = 0;
let captureStartedAt = 0;
let captureEnabledAt = 0;
let lastSuccessfulFrameTimestamp = null;
let consecutiveCaptureSkips = 0;
let seekCapturePending = false;
let captureRoi = null;
let roiSuggestions = [];
let roiPanelOpen = false;
let manualSelectionActive = false;
let dragStart = null;
let manualSelectionPlayback = null;
let roiClickBlockUntil = 0;
let currentOverlayGroupKey = null;
let currentOverlayText = "";
let lastReadyGroup = null;
let suppressedLateOverlayKey = null;
let playbackGeneration = 0;
let subtitleStyle = { ...DEFAULT_SUBTITLE_STYLE };
let stylePanelOpen = false;
let sourceLanguage = "";
let targetLanguage = "ko";
let translationModel = "";
let translationModels = [];
let keepTranslationOnNavigation = false;
let activeVideoKey = null;
let captureRoiNormalized = null;
let hasShownTranslation = false;
let overlayPositionEditing = false;
let overlayDragActive = false;
let overlayLongPressTimer = null;
let overlayPressStart = null;
let overlayEditRestore = null;
let suppressNextOverlayClick = false;

const controlsHost = document.createElement("div");
controlsHost.id = "local-translation-controls";
controlsHost.className = "fallback";

const button = document.createElement("button");
button.id = "local-translation-toggle";
button.type = "button";
button.textContent = TRANSLATION_BUTTON_LABEL;
button.setAttribute("aria-label", "영상 번역 시작");

const styleSettingsButton = document.createElement("button");
styleSettingsButton.id = "local-translation-style-toggle";
styleSettingsButton.type = "button";
styleSettingsButton.textContent = "번역 설정";
styleSettingsButton.hidden = true;

const statusLabel = document.createElement("div");
statusLabel.id = "local-translation-status";
statusLabel.hidden = true;

let overlay = document.createElement("div");
overlay.id = "local-translation-overlay";
overlay.className = "lvt-subtitle-overlay lvt-position-bottom";

const stylePanel = document.createElement("div");
stylePanel.id = "local-translation-style-panel";
stylePanel.setAttribute("role", "dialog");
stylePanel.setAttribute("aria-label", "자막 설정");
stylePanel.hidden = true;

const styleTitle = document.createElement("div");
styleTitle.className = "local-translation-style-title";
styleTitle.textContent = "번역 설정";

const positionControl = document.createElement("div");
positionControl.className = "local-translation-style-control";
const positionLabel = document.createElement("div");
positionLabel.textContent = "위치";
const positionButtons = document.createElement("div");
positionButtons.className = "local-translation-style-options";

const positionActions = document.createElement("div");
positionActions.className = "local-translation-style-actions";
const positionAdjustButton = document.createElement("button");
positionAdjustButton.type = "button";
positionAdjustButton.textContent = "위치 조정";
const positionResetButton = document.createElement("button");
positionResetButton.type = "button";
positionResetButton.textContent = "위치 초기화";
positionActions.append(positionAdjustButton, positionResetButton);
const positionHint = document.createElement("div");
positionHint.className = "local-translation-style-hint";
positionHint.textContent = "또는 표시된 자막을 0.8초 길게 누르세요.";

const fontFamilyControl = document.createElement("div");
fontFamilyControl.className = "local-translation-style-control local-translation-advanced";
const fontFamilyLabel = document.createElement("div");
fontFamilyLabel.textContent = "폰트";
const fontFamilyButtons = document.createElement("div");
fontFamilyButtons.className = "local-translation-style-options";
fontFamilyControl.append(fontFamilyLabel, fontFamilyButtons);

const fontSizeControl = document.createElement("div");
fontSizeControl.className = "local-translation-style-control";
const fontSizeLabel = document.createElement("div");
fontSizeLabel.textContent = "글꼴 크기";
const fontSizeOptions = document.createElement("div");
fontSizeOptions.className = "local-translation-font-size";
const fontSizeDecrease = document.createElement("button");
fontSizeDecrease.type = "button";
fontSizeDecrease.textContent = "−";
fontSizeDecrease.setAttribute("aria-label", "글꼴 크기 줄이기");
const fontSizeValue = document.createElement("span");
const fontSizeIncrease = document.createElement("button");
fontSizeIncrease.type = "button";
fontSizeIncrease.textContent = "+";
fontSizeIncrease.setAttribute("aria-label", "글꼴 크기 늘리기");
fontSizeOptions.append(fontSizeDecrease, fontSizeValue, fontSizeIncrease);

const textColorControl = document.createElement("div");
textColorControl.className = "local-translation-style-control";
const textColorLabel = document.createElement("div");
textColorLabel.textContent = "글자 색";
const textColorButtons = document.createElement("div");
textColorButtons.className = "local-translation-style-options";

const backgroundControl = document.createElement("div");
backgroundControl.className = "local-translation-style-control";
const backgroundLabel = document.createElement("div");
backgroundLabel.textContent = "배경";
const backgroundButtons = document.createElement("div");
backgroundButtons.className = "local-translation-style-options";

const opacityControl = document.createElement("div");
opacityControl.className = "local-translation-style-control";
const opacityHeader = document.createElement("div");
opacityHeader.className = "local-translation-style-range-label";
const opacityLabel = document.createElement("span");
opacityLabel.textContent = "배경 투명도";
const opacityValue = document.createElement("span");
const opacitySlider = document.createElement("input");
opacitySlider.type = "range";
opacitySlider.min = "0";
opacitySlider.max = "1";
opacitySlider.step = "0.05";
opacitySlider.setAttribute("aria-label", "배경 투명도");
opacityHeader.append(opacityLabel, opacityValue);
opacityControl.append(opacityHeader, opacitySlider);

const outlineControl = document.createElement("div");
outlineControl.className = "local-translation-style-control";
const outlineLabel = document.createElement("div");
outlineLabel.textContent = "외곽선";
const outlineButtons = document.createElement("div");
outlineButtons.className = "local-translation-style-options";

const styleActions = document.createElement("div");
styleActions.className = "local-translation-style-actions";
const styleResetButton = document.createElement("button");
styleResetButton.type = "button";
styleResetButton.textContent = "기본값";
const styleCloseButton = document.createElement("button");
styleCloseButton.type = "button";
styleCloseButton.textContent = "닫기";
styleActions.append(styleResetButton, styleCloseButton);

const navigationControl = document.createElement("div");
navigationControl.className = "local-translation-style-control";
const navigationLabel = document.createElement("div");
navigationLabel.textContent = "영상이 바뀌면";
const navigationButtons = document.createElement("div");
navigationButtons.className = "local-translation-style-options";
const stopOnNavigationButton = document.createElement("button");
stopOnNavigationButton.type = "button";
stopOnNavigationButton.textContent = "번역 끄기";
const keepOnNavigationButton = document.createElement("button");
keepOnNavigationButton.type = "button";
keepOnNavigationButton.textContent = "계속 번역";
navigationButtons.append(stopOnNavigationButton, keepOnNavigationButton);
navigationControl.append(navigationLabel, navigationButtons);

const advancedStyle = document.createElement("details");
advancedStyle.className = "local-translation-advanced-settings";
const advancedStyleSummary = document.createElement("summary");
advancedStyleSummary.textContent = "고급 자막 스타일";
advancedStyle.append(
  advancedStyleSummary,
  fontFamilyControl,
  fontSizeControl,
  textColorControl,
  backgroundControl,
  opacityControl,
  outlineControl,
);

positionControl.append(positionLabel, positionButtons, positionActions, positionHint);
fontSizeControl.append(fontSizeLabel, fontSizeOptions);
textColorControl.append(textColorLabel, textColorButtons);
backgroundControl.append(backgroundLabel, backgroundButtons);
outlineControl.append(outlineLabel, outlineButtons);
stylePanel.append(
  styleTitle,
  positionControl,
  navigationControl,
  advancedStyle,
  styleActions,
);

const roiPanel = document.createElement("div");
roiPanel.id = "local-translation-roi-panel";
roiPanel.setAttribute("role", "dialog");
roiPanel.setAttribute("aria-label", "자막 영역 선택");
roiPanel.hidden = true;

const roiTitle = document.createElement("div");
roiTitle.className = "local-translation-roi-title";
roiTitle.textContent = "영상 번역 시작";

const roiHelp = document.createElement("div");
roiHelp.className = "local-translation-roi-help";
roiHelp.textContent = "긴 자막도 담도록 하단 영역을 넉넉하게 선택했습니다.";

const roiSuggestionList = document.createElement("div");
roiSuggestionList.className = "local-translation-roi-suggestions";

const languageControl = document.createElement("div");
languageControl.className = "local-translation-language-control";
const sourceLanguageSelect = document.createElement("select");
sourceLanguageSelect.setAttribute("aria-label", "원문 언어");
const languageArrow = document.createElement("span");
languageArrow.textContent = "→";
languageArrow.setAttribute("aria-hidden", "true");
const targetLanguageSelect = document.createElement("select");
targetLanguageSelect.setAttribute("aria-label", "번역 언어");

const sourcePlaceholder = document.createElement("option");
sourcePlaceholder.value = "";
sourcePlaceholder.textContent = "원문 언어";
sourceLanguageSelect.append(sourcePlaceholder);
SUPPORTED_TRANSLATION_LANGUAGES.forEach((language) => {
  const sourceOption = document.createElement("option");
  sourceOption.value = language;
  sourceOption.textContent = LANGUAGE_LABELS[language];
  sourceLanguageSelect.append(sourceOption);

  const targetOption = document.createElement("option");
  targetOption.value = language;
  targetOption.textContent = LANGUAGE_LABELS[language];
  targetLanguageSelect.append(targetOption);
});
targetLanguageSelect.value = targetLanguage;
languageControl.append(sourceLanguageSelect, languageArrow, targetLanguageSelect);

const languageHelp = document.createElement("div");
languageHelp.className = "local-translation-language-help";
languageHelp.textContent = "원문 언어를 선택하세요.";

const modelControl = document.createElement("label");
modelControl.className = "local-translation-model-control";
const modelLabel = document.createElement("span");
modelLabel.textContent = "번역 모델";
const modelSelect = document.createElement("select");
modelSelect.setAttribute("aria-label", "번역 모델");
const modelHelp = document.createElement("span");
modelHelp.className = "local-translation-model-help";
modelControl.append(modelLabel, modelSelect, modelHelp);

const ccWarning = document.createElement("div");
ccWarning.className = "local-translation-cc-warning";
ccWarning.textContent = "YouTube 기본 자막이 켜져 있어 번역 자막과 겹칠 수 있습니다.";
ccWarning.hidden = true;

const roiManualButton = document.createElement("button");
roiManualButton.type = "button";
roiManualButton.textContent = "영역 직접 조정";

const roiStartButton = document.createElement("button");
roiStartButton.type = "button";
roiStartButton.className = "primary";
roiStartButton.textContent = "이 영역으로 번역 시작";
roiStartButton.disabled = true;

const roiCancelButton = document.createElement("button");
roiCancelButton.type = "button";
roiCancelButton.textContent = "취소";

const roiActions = document.createElement("div");
roiActions.className = "local-translation-roi-actions";
roiActions.append(roiManualButton, roiCancelButton, roiStartButton);
roiPanel.append(
  roiTitle,
  languageControl,
  languageHelp,
  modelControl,
  ccWarning,
  roiHelp,
  roiSuggestionList,
  roiActions,
);

const roiLayer = document.createElement("div");
roiLayer.id = "local-translation-roi-layer";
roiLayer.hidden = true;

const roiSelection = document.createElement("div");
roiSelection.id = "local-translation-roi-selection";
roiLayer.append(roiSelection);

controlsHost.append(button, styleSettingsButton);
document.documentElement.append(
  controlsHost,
  statusLabel,
  overlay,
  roiLayer,
  roiPanel,
  stylePanel,
);

const subtitleStyleButtons = {
  position: new Map(),
  fontFamily: new Map(),
  textColor: new Map(),
  backgroundMode: new Map(),
  outline: new Map(),
};

function addSubtitleStyleOption(container, setting, value, label) {
  const option = document.createElement("button");
  option.type = "button";
  option.textContent = label;
  option.addEventListener("click", () => updateSubtitleStyle({ [setting]: value }));
  container.append(option);
  subtitleStyleButtons[setting].set(value, option);
}

addSubtitleStyleOption(positionButtons, "position", "top", "위");
addSubtitleStyleOption(positionButtons, "position", "center", "가운데");
addSubtitleStyleOption(positionButtons, "position", "bottom", "아래");
addSubtitleStyleOption(fontFamilyButtons, "fontFamily", "sans", "고딕");
addSubtitleStyleOption(fontFamilyButtons, "fontFamily", "serif", "명조");
addSubtitleStyleOption(fontFamilyButtons, "fontFamily", "rounded", "둥근 글꼴");
addSubtitleStyleOption(textColorButtons, "textColor", "#ffffff", "흰색");
addSubtitleStyleOption(textColorButtons, "textColor", "#ffeb3b", "노랑");
addSubtitleStyleOption(textColorButtons, "textColor", "#000000", "검정");
addSubtitleStyleOption(backgroundButtons, "backgroundMode", "none", "없음");
addSubtitleStyleOption(backgroundButtons, "backgroundMode", "semi", "반투명");
addSubtitleStyleOption(backgroundButtons, "backgroundMode", "dark", "진하게");
addSubtitleStyleOption(outlineButtons, "outline", "none", "없음");
addSubtitleStyleOption(outlineButtons, "outline", "light", "약함");
addSubtitleStyleOption(outlineButtons, "outline", "medium", "강함");

function normalizeSubtitleStyle(value) {
  const candidate = value && typeof value === "object" ? value : {};
  const fontSizeValueNumber = Number(candidate.fontSize);
  const opacityValueNumber = Number(candidate.backgroundOpacity);
  const customPosition = (
    Array.isArray(candidate.customPosition) && candidate.customPosition.length === 2 &&
    candidate.customPosition.map(Number).every(Number.isFinite)
  ) ? [
      Math.min(1, Math.max(0, Number(candidate.customPosition[0]))),
      Math.min(1, Math.max(0, Number(candidate.customPosition[1]))),
    ] : null;
  const fontSize = Number.isFinite(fontSizeValueNumber)
    ? Math.min(
      MAX_SUBTITLE_FONT_SIZE,
      Math.max(
        MIN_SUBTITLE_FONT_SIZE,
        Math.round(fontSizeValueNumber / SUBTITLE_FONT_SIZE_STEP) * SUBTITLE_FONT_SIZE_STEP,
      ),
    )
    : DEFAULT_SUBTITLE_STYLE.fontSize;
  return {
    position: SUBTITLE_POSITIONS.has(candidate.position)
      ? candidate.position : DEFAULT_SUBTITLE_STYLE.position,
    customPosition,
    fontFamily: SUBTITLE_FONT_FAMILIES.has(candidate.fontFamily)
      ? candidate.fontFamily : DEFAULT_SUBTITLE_STYLE.fontFamily,
    fontSize,
    textColor: SUBTITLE_TEXT_COLORS.has(candidate.textColor)
      ? candidate.textColor : DEFAULT_SUBTITLE_STYLE.textColor,
    backgroundMode: SUBTITLE_BACKGROUND_MODES.has(candidate.backgroundMode)
      ? candidate.backgroundMode : DEFAULT_SUBTITLE_STYLE.backgroundMode,
    backgroundOpacity: Number.isFinite(opacityValueNumber)
      ? Math.min(1, Math.max(0, opacityValueNumber))
      : DEFAULT_SUBTITLE_STYLE.backgroundOpacity,
    outline: SUBTITLE_OUTLINES.has(candidate.outline)
      ? candidate.outline : DEFAULT_SUBTITLE_STYLE.outline,
  };
}

function subtitleBackground(style) {
  if (style.backgroundMode === "none") {
    return "transparent";
  }
  const opacity = style.backgroundMode === "dark"
    ? Math.max(style.backgroundOpacity, 0.85)
    : style.backgroundOpacity;
  return `rgba(0, 0, 0, ${opacity.toFixed(2)})`;
}

function subtitleOutline(style) {
  if (style.outline === "none") {
    return "none";
  }
  const color = style.textColor === "#000000" ? "#ffffff" : "#000000";
  const width = style.outline === "light" ? 1 : 2;
  return [
    `${-width}px ${-width}px 0 ${color}`,
    `${width}px ${-width}px 0 ${color}`,
    `${-width}px ${width}px 0 ${color}`,
    `${width}px ${width}px 0 ${color}`,
  ].join(", ");
}

function syncSubtitleStyleControls() {
  Object.entries(subtitleStyleButtons).forEach(([setting, options]) => {
    options.forEach((option, value) => {
      const selected = subtitleStyle[setting] === value;
      option.classList.toggle("selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
  });
  fontSizeValue.textContent = `${subtitleStyle.fontSize}px`;
  fontSizeDecrease.disabled = subtitleStyle.fontSize <= MIN_SUBTITLE_FONT_SIZE;
  fontSizeIncrease.disabled = subtitleStyle.fontSize >= MAX_SUBTITLE_FONT_SIZE;
  opacitySlider.value = String(subtitleStyle.backgroundOpacity);
  opacitySlider.disabled = subtitleStyle.backgroundMode === "none";
  opacityValue.textContent = `${Math.round(subtitleStyle.backgroundOpacity * 100)}%`;
}

function applySubtitleStyle(element = attachedOverlayElement()) {
  if (element) {
    element.classList.add("lvt-subtitle-overlay");
    element.classList.remove(
      "lvt-position-top",
      "lvt-position-center",
      "lvt-position-bottom",
    );
    element.classList.add(`lvt-position-${subtitleStyle.position}`);
    element.classList.toggle("lvt-position-custom", Boolean(subtitleStyle.customPosition));
    element.style.setProperty(
      "--lvt-font-family",
      {
        sans: 'Arial, "Noto Sans KR", sans-serif',
        serif: 'Georgia, "Noto Serif KR", serif',
        rounded: '"Arial Rounded MT Bold", "Noto Sans KR", sans-serif',
      }[subtitleStyle.fontFamily],
    );
    element.style.setProperty("--lvt-font-size", `${subtitleStyle.fontSize}px`);
    element.style.setProperty("--lvt-text-color", subtitleStyle.textColor);
    element.style.setProperty("--lvt-background", subtitleBackground(subtitleStyle));
    element.style.setProperty("--lvt-outline", subtitleOutline(subtitleStyle));
  }
  syncSubtitleStyleControls();
  updateOverlayPosition();
}

function saveSubtitleStyle() {
  if (!chrome.storage?.local) {
    return;
  }
  chrome.storage.local.set({ subtitleStyle, subtitleStyleVersion: SUBTITLE_STYLE_VERSION }, () => {
    if (chrome.runtime.lastError) {
      console.warn("Subtitle style could not be saved:", chrome.runtime.lastError.message);
    }
  });
}

function updateSubtitleStyle(patch, persist = true) {
  if (Object.hasOwn(patch, "position") && !Object.hasOwn(patch, "customPosition")) {
    patch = { ...patch, customPosition: null };
  }
  subtitleStyle = normalizeSubtitleStyle({ ...subtitleStyle, ...patch });
  applySubtitleStyle();
  if (persist) {
    saveSubtitleStyle();
  }
}

function loadSubtitleStyle() {
  applySubtitleStyle();
  if (!chrome.storage?.local) {
    return;
  }
  chrome.storage.local.get(["subtitleStyle", "subtitleStyleVersion"], (result) => {
    if (chrome.runtime.lastError) {
      console.warn("Subtitle style could not be loaded:", chrome.runtime.lastError.message);
      return;
    }
    subtitleStyle = result?.subtitleStyleVersion === SUBTITLE_STYLE_VERSION
      ? normalizeSubtitleStyle(result?.subtitleStyle)
      : { ...DEFAULT_SUBTITLE_STYLE };
    applySubtitleStyle();
    if (result?.subtitleStyleVersion !== SUBTITLE_STYLE_VERSION) {
      saveSubtitleStyle();
    }
  });
}

function syncNavigationControls() {
  stopOnNavigationButton.classList.toggle("selected", !keepTranslationOnNavigation);
  keepOnNavigationButton.classList.toggle("selected", keepTranslationOnNavigation);
  stopOnNavigationButton.setAttribute(
    "aria-pressed", String(!keepTranslationOnNavigation),
  );
  keepOnNavigationButton.setAttribute(
    "aria-pressed", String(keepTranslationOnNavigation),
  );
}

function saveTranslationBehavior() {
  if (!chrome.storage?.local) {
    return;
  }
  chrome.storage.local.set({
    translationBehavior: { keepOnNavigation: keepTranslationOnNavigation },
  });
}

function loadTranslationBehavior() {
  syncNavigationControls();
  if (!chrome.storage?.local) {
    return;
  }
  chrome.storage.local.get("translationBehavior", (result) => {
    if (chrome.runtime.lastError) {
      console.warn("Translation behavior could not be loaded:", chrome.runtime.lastError.message);
      return;
    }
    keepTranslationOnNavigation = result?.translationBehavior?.keepOnNavigation === true;
    syncNavigationControls();
  });
}

function closeStylePanel() {
  stylePanelOpen = false;
  stylePanel.hidden = true;
  styleSettingsButton.classList.remove("open");
}

function openStylePanel() {
  if (roiPanelOpen) {
    closeRoiPanel();
  }
  stylePanelOpen = true;
  ensureUiParent(stylePanel);
  stylePanel.hidden = false;
  styleSettingsButton.classList.add("open");
  syncSubtitleStyleControls();
  syncNavigationControls();
}

class LocalRequestError extends Error {
  constructor(message, type, status = 0) {
    super(message);
    this.name = "LocalRequestError";
    this.type = type;
    this.status = status;
  }
}

function requestLocal(path, options = {}, timeoutMs = 0) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;
    const finish = (callback, value) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      callback(value);
    };
    if (timeoutMs > 0) {
      timeoutId = window.setTimeout(() => {
        finish(
          reject,
          new LocalRequestError(`Request timed out after ${timeoutMs}ms`, "timeout"),
        );
      }, timeoutMs);
    }
    chrome.runtime.sendMessage(
      { type: "local-translation-request", path, options },
      (response) => {
        if (chrome.runtime.lastError) {
          finish(
            reject,
            new LocalRequestError(chrome.runtime.lastError.message, "network"),
          );
        } else if (!response?.ok) {
          finish(
            reject,
            new LocalRequestError(
              response?.data?.message || response?.error || "Local server error",
              response?.errorType || (response?.status ? "api" : "network"),
              response?.status || 0,
            ),
          );
        } else {
          finish(resolve, response.data);
        }
      },
    );
  });
}

function ensureOverlayParent(element) {
  const parent = document.fullscreenElement || document.documentElement;
  if (element && element.parentElement !== parent) {
    parent.append(element);
  }
}

function ensureUiParent(element) {
  const parent = document.fullscreenElement || document.documentElement;
  if (element && element.parentElement !== parent) {
    parent.append(element);
  }
}

function alignFloatingUi() {
  if (
    typeof controlsHost.getBoundingClientRect !== "function" ||
    !Number.isFinite(window.innerWidth) || !Number.isFinite(window.innerHeight)
  ) {
    return;
  }
  const rect = controlsHost.getBoundingClientRect();
  const right = Math.max(12, window.innerWidth - rect.right);
  const bottom = Math.max(12, window.innerHeight - rect.top + 8);
  const fullscreen = Boolean(document.fullscreenElement);
  statusLabel.style.left = "";
  statusLabel.style.right = `${right}px`;
  statusLabel.style.top = fullscreen ? `${rect.bottom + 8}px` : "";
  statusLabel.style.bottom = fullscreen ? "auto" : `${bottom}px`;

  const sidebar = !fullscreen
    ? document.querySelector("#secondary")
    : null;
  const sidebarRect = typeof sidebar?.getBoundingClientRect === "function"
    ? sidebar.getBoundingClientRect()
    : null;
  const usableSidebar = sidebarRect
    && sidebarRect.width >= 320
    && sidebarRect.right > 0
    && sidebarRect.left < window.innerWidth
    && sidebarRect.top < window.innerHeight - 160;
  [roiPanel, stylePanel].forEach((element) => {
    if (usableSidebar) {
      element.style.left = `${Math.max(12, sidebarRect.left + 12)}px`;
      element.style.top = `${Math.max(12, sidebarRect.top)}px`;
      element.style.right = "auto";
      element.style.bottom = "auto";
      element.style.width = `${Math.min(420, sidebarRect.width - 24)}px`;
      element.style.maxHeight = "";
    } else if (fullscreen) {
      element.style.left = "";
      element.style.top = `${rect.bottom + 8}px`;
      element.style.right = `${right}px`;
      element.style.bottom = "auto";
      element.style.width = "";
      element.style.maxHeight = `${Math.max(160, window.innerHeight - rect.bottom - 20)}px`;
    } else {
      element.style.left = "";
      element.style.top = "";
      element.style.right = `${right}px`;
      element.style.bottom = `${bottom}px`;
      element.style.width = "";
      element.style.maxHeight = "";
    }
  });
}

function placeControls() {
  const fullscreen = document.fullscreenElement;
  const actionTarget = !fullscreen && (
    document.querySelector("#above-the-fold #top-level-buttons-computed")
    || document.querySelector("#actions-inner #top-level-buttons-computed")
  );
  if (fullscreen) {
    if (controlsHost.parentElement !== fullscreen) {
      fullscreen.append(controlsHost);
    }
    controlsHost.classList.add("fallback", "fullscreen");
    controlsHost.style.left = "";
    controlsHost.style.top = "";
    alignFloatingUi();
    return;
  }
  controlsHost.classList.remove("fullscreen");
  if (actionTarget) {
    if (controlsHost.parentElement !== actionTarget) {
      actionTarget.append(controlsHost);
    }
    controlsHost.classList.remove("fallback");
    controlsHost.style.left = "";
    controlsHost.style.top = "";
    alignFloatingUi();
    return;
  }
  if (controlsHost.parentElement !== document.documentElement) {
    document.documentElement.append(controlsHost);
  }
  controlsHost.classList.add("fallback");
  const video = currentVideo;
  if (video) {
    const rect = video.getBoundingClientRect();
    controlsHost.style.left = `${Math.max(12, rect.left)}px`;
    controlsHost.style.top = `${Math.max(12, rect.bottom + 10)}px`;
  }
  alignFloatingUi();
}

function attachedOverlayElement() {
  const attached = document.getElementById?.("local-translation-overlay");
  if (attached) {
    overlay = attached;
  } else if (overlay?.isConnected === false) {
    overlay = null;
    currentOverlayGroupKey = null;
    currentOverlayText = "";
    lastReadyGroup = null;
  }
  return overlay;
}

function ensureOverlayElement() {
  let element = attachedOverlayElement();
  if (!element) {
    element = document.createElement("div");
    element.id = "local-translation-overlay";
    element.className = "lvt-subtitle-overlay";
    document.documentElement.append(element);
    overlay = element;
    applySubtitleStyle(element);
    console.debug("[LVT] overlay create");
  }
  ensureOverlayParent(element);
  return element;
}

function hideOverlay(reason) {
  if (overlayPositionEditing) {
    finishOverlayPositionEditing(true);
  }
  const element = attachedOverlayElement();
  if ((reason === "expired" || reason === "empty-grace") && currentOverlayGroupKey) {
    suppressedLateOverlayKey = currentOverlayGroupKey;
  } else if (reason !== "expired" && reason !== "empty-grace") {
    suppressedLateOverlayKey = null;
  }
  if (element) {
    element.hidden = true;
    element.style.display = "none";
    element.textContent = "";
  }
  currentOverlayGroupKey = null;
  currentOverlayText = "";
  lastReadyGroup = null;
  console.debug(`[LVT] overlay hide reason=${reason}`);
}

function videoContentRect(video) {
  const rect = video.getBoundingClientRect();
  const intrinsicRatio = video.videoWidth / video.videoHeight;
  const elementRatio = rect.width / rect.height;
  let width = rect.width;
  let height = rect.height;
  if (elementRatio > intrinsicRatio) {
    width = height * intrinsicRatio;
  } else {
    height = width / intrinsicRatio;
  }
  return {
    left: rect.left + (rect.width - width) / 2,
    top: rect.top + (rect.height - height) / 2,
    width,
    height,
  };
}

function normalizeRoi(roi, video) {
  if (!Array.isArray(roi) || roi.length !== 4) {
    return null;
  }
  const values = roi.map(Number);
  if (
    !values.every(Number.isFinite) || values[0] < 0 || values[1] < 0 ||
    values[0] >= values[2] || values[1] >= values[3] ||
    values[2] > video.videoWidth || values[3] > video.videoHeight
  ) {
    return null;
  }
  return values.map(Math.round);
}

function normalizedToIntrinsic(normalized, video) {
  if (!Array.isArray(normalized) || normalized.length !== 4) {
    return null;
  }
  return normalizeRoi([
    Number(normalized[0]) * video.videoWidth,
    Number(normalized[1]) * video.videoHeight,
    Number(normalized[2]) * video.videoWidth,
    Number(normalized[3]) * video.videoHeight,
  ], video);
}

function intrinsicToDisplay(roi, video) {
  const content = videoContentRect(video);
  return {
    left: content.left + (roi[0] / video.videoWidth) * content.width,
    top: content.top + (roi[1] / video.videoHeight) * content.height,
    width: ((roi[2] - roi[0]) / video.videoWidth) * content.width,
    height: ((roi[3] - roi[1]) / video.videoHeight) * content.height,
  };
}

function displayToIntrinsic(clientX, clientY, video) {
  const content = videoContentRect(video);
  const x = Math.min(content.left + content.width, Math.max(content.left, clientX));
  const y = Math.min(content.top + content.height, Math.max(content.top, clientY));
  return [
    Math.round(((x - content.left) / content.width) * video.videoWidth),
    Math.round(((y - content.top) / content.height) * video.videoHeight),
  ];
}

function updateRoiSelection() {
  const video = findVideo();
  if (!roiPanelOpen || !video || !captureRoi) {
    roiSelection.hidden = true;
    return;
  }
  const display = intrinsicToDisplay(captureRoi, video);
  roiSelection.style.left = `${display.left}px`;
  roiSelection.style.top = `${display.top}px`;
  roiSelection.style.width = `${display.width}px`;
  roiSelection.style.height = `${display.height}px`;
  roiSelection.hidden = false;
}

function defaultRoiSuggestions() {
  return [
    { id: 1, label: "하단 자막 영역 (추천)", normalized_bbox: [...DEFAULT_LOWER_ROI] },
  ];
}

function validLanguagePair() {
  return SUPPORTED_TRANSLATION_LANGUAGES.includes(sourceLanguage)
    && SUPPORTED_TRANSLATION_LANGUAGES.includes(targetLanguage)
    && sourceLanguage !== targetLanguage;
}

function selectedModelInfo() {
  return translationModels.find((model) => model.id === translationModel) || null;
}

function validTranslationModel() {
  return Boolean(selectedModelInfo()?.selectable);
}

function renderTranslationModels() {
  modelSelect.replaceChildren();
  translationModels.forEach((model) => {
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = model.label || model.id;
    option.disabled = !model.selectable;
    modelSelect.append(option);
  });
  modelSelect.value = translationModel;
  const selected = selectedModelInfo();
  if (!selected) {
    modelHelp.textContent = "사용 가능한 모델이 없습니다.";
    modelHelp.classList.add("error");
  } else if (!selected.selectable) {
    modelHelp.textContent = "데스크톱 앱에서 모델 다운로드가 필요합니다.";
    modelHelp.classList.add("error");
  } else {
    const vram = Number(selected.recommended_vram_gb);
    modelHelp.textContent = Number.isFinite(vram)
      ? `권장 VRAM ${vram}GB · 모델 변경 시 처음 한 번 로딩됩니다.`
      : "모델 변경 시 처음 한 번 로딩됩니다.";
    modelHelp.classList.remove("error");
  }
}

function syncLanguageControls() {
  sourceLanguageSelect.value = sourceLanguage;
  targetLanguageSelect.value = targetLanguage;
  if (!sourceLanguage) {
    languageHelp.textContent = "원문 언어를 선택하세요.";
    languageHelp.classList.add("error");
  } else if (sourceLanguage === targetLanguage) {
    languageHelp.textContent = "원문과 번역 언어를 다르게 선택하세요.";
    languageHelp.classList.add("error");
  } else {
    languageHelp.textContent = `${LANGUAGE_LABELS[sourceLanguage]} → ${LANGUAGE_LABELS[targetLanguage]}`;
    languageHelp.classList.remove("error");
  }
  renderTranslationModels();
  roiStartButton.disabled = !captureRoi || !validLanguagePair() || !validTranslationModel();
}

function suggestionNormalizedBbox(suggestion, video) {
  if (Array.isArray(suggestion?.normalized_bbox) && suggestion.normalized_bbox.length === 4) {
    const values = suggestion.normalized_bbox.map(Number);
    if (
      values.every(Number.isFinite) && values[0] >= 0 && values[1] >= 0 &&
      values[0] < values[2] && values[1] < values[3] &&
      values[2] <= 1 && values[3] <= 1
    ) {
      return values;
    }
  }
  const bbox = normalizeRoi(suggestion?.bbox, video);
  return bbox ? [
    bbox[0] / video.videoWidth,
    bbox[1] / video.videoHeight,
    bbox[2] / video.videoWidth,
    bbox[3] / video.videoHeight,
  ] : null;
}

function primaryRoiSuggestion(suggestions, configuredRoi, video) {
  if (configuredRoi) {
    return {
      id: "configured",
      label: "저장된 자막 영역",
      bbox: configuredRoi,
    };
  }
  const candidates = (Array.isArray(suggestions) ? suggestions : [])
    .map((suggestion) => ({
      suggestion,
      normalized: suggestionNormalizedBbox(suggestion, video),
    }))
    .filter((candidate) => candidate.normalized)
    .sort((left, right) => {
      const leftY = (left.normalized[1] + left.normalized[3]) / 2;
      const rightY = (right.normalized[1] + right.normalized[3]) / 2;
      const leftScore = Number(left.suggestion.score) || 0;
      const rightScore = Number(right.suggestion.score) || 0;
      return (rightY + rightScore * 0.15) - (leftY + leftScore * 0.15);
    });
  const normalized = candidates[0]?.normalized || [...DEFAULT_LOWER_ROI];
  return {
    id: candidates[0]?.suggestion.id ?? 1,
    label: "하단 자막 영역 (추천)",
    normalized_bbox: [
      0,
      Math.max(0, normalized[1] - 0.02),
      1,
      1,
    ],
  };
}

function preserveManualSelectionPlayback(video) {
  if (!video || manualSelectionPlayback) {
    return;
  }
  manualSelectionPlayback = {
    video,
    time: Number(video.currentTime),
    resume: video.paused === false,
  };
  if (manualSelectionPlayback.resume && typeof video.pause === "function") {
    video.pause();
  }
}

function restoreManualSelectionPlayback() {
  const playback = manualSelectionPlayback;
  manualSelectionPlayback = null;
  if (!playback?.video || playback.video.isConnected === false) {
    return;
  }
  if (
    Number.isFinite(playback.time)
    && Number.isFinite(playback.video.currentTime)
    && Math.abs(playback.video.currentTime - playback.time) > 0.05
  ) {
    playback.video.currentTime = playback.time;
  }
  if (playback.resume && typeof playback.video.play === "function") {
    const playResult = playback.video.play();
    playResult?.catch?.(() => {});
  }
}

function consumeRoiPointerEvent(event) {
  event.preventDefault?.();
  event.stopPropagation?.();
}

function selectRoi(roi, selectedButton = null) {
  const video = findVideo();
  const validRoi = video ? normalizeRoi(roi, video) : null;
  if (!validRoi) {
    return false;
  }
  captureRoi = validRoi;
  captureRoiNormalized = [
    validRoi[0] / video.videoWidth,
    validRoi[1] / video.videoHeight,
    validRoi[2] / video.videoWidth,
    validRoi[3] / video.videoHeight,
  ];
  syncLanguageControls();
  roiSuggestionList.querySelectorAll("button").forEach((item) => {
    item.classList.toggle("selected", item === selectedButton);
  });
  updateRoiSelection();
  return true;
}

function renderRoiSuggestions(autoSelect = false) {
  const video = findVideo();
  roiSuggestionList.replaceChildren();
  if (!video) {
    return;
  }
  roiSuggestions.slice(0, 1).forEach((suggestion, index) => {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = suggestion.label || `추천 자막 영역 ${index + 1}`;
    const chooseSuggestion = () => {
      manualSelectionActive = false;
      roiLayer.classList.remove("drawing");
      const roi = normalizedToIntrinsic(suggestion.normalized_bbox, video)
        || normalizeRoi(suggestion.bbox, video);
      if (selectRoi(roi, item)) {
        roiHelp.textContent = "긴 자막도 담도록 하단 영역을 넉넉하게 선택했습니다.";
      }
    };
    item.addEventListener("click", chooseSuggestion);
    roiSuggestionList.append(item);
    if (autoSelect && index === 0) {
      chooseSuggestion();
    }
  });
}

function closeRoiPanel() {
  restoreManualSelectionPlayback();
  roiPanelOpen = false;
  manualSelectionActive = false;
  dragStart = null;
  roiPanel.hidden = true;
  roiLayer.hidden = true;
  roiLayer.classList.remove("drawing");
  hideStatus();
  button.classList.remove("configuring");
  if (!enabled) {
    button.textContent = TRANSLATION_BUTTON_LABEL;
    button.setAttribute("aria-label", "영상 번역 시작");
  }
}

async function openRoiPanel() {
  closeStylePanel();
  const video = findVideo();
  if (!video || !video.videoWidth || !video.videoHeight) {
    showStatus("재생 가능한 YouTube 영상을 찾을 수 없습니다.");
    return;
  }
  try {
    await requestLocal("/health");
    const [config, modelConfig] = await Promise.all([
      requestLocal("/live/config"),
      requestLocal("/models"),
    ]);
    const configuredSource = SUPPORTED_TRANSLATION_LANGUAGES.includes(config.source_lang)
      ? config.source_lang
      : (SUPPORTED_TRANSLATION_LANGUAGES.includes(config.ocr_lang) ? config.ocr_lang : "");
    const configuredTarget = SUPPORTED_TRANSLATION_LANGUAGES.includes(config.target_lang)
      ? config.target_lang
      : "ko";
    sourceLanguage = configuredSource;
    targetLanguage = configuredTarget;
    translationModels = Array.isArray(modelConfig.models) ? modelConfig.models : [];
    translationModel = typeof modelConfig.current_model === "string"
      ? modelConfig.current_model
      : (typeof config.model === "string" ? config.model : "");
    const configuredRoi = normalizeRoi(config.roi, video);
    roiSuggestions = [primaryRoiSuggestion(
      Array.isArray(config.suggestions) ? config.suggestions : defaultRoiSuggestions(),
      configuredRoi,
      video,
    )];
    captureRoi = null;
  } catch (error) {
    handleRequestError(error);
    return;
  }
  roiPanelOpen = true;
  ensureUiParent(roiPanel);
  roiPanel.hidden = false;
  roiLayer.hidden = false;
  roiSelection.hidden = true;
  button.classList.add("configuring");
  button.textContent = "영역 선택 중";
  button.setAttribute("aria-label", "자막 영역 선택 취소");
  roiHelp.textContent = "긴 자막도 담도록 하단 영역을 넉넉하게 선택했습니다.";
  hideStatus();
  const youtubeCcButton = document.querySelector('.ytp-subtitles-button[aria-pressed="true"]');
  ccWarning.hidden = !youtubeCcButton;
  renderRoiSuggestions(true);
  syncLanguageControls();
  updateRoiSelection();
}

function updateOverlayPosition() {
  if (!currentVideo) {
    return;
  }
  const element = attachedOverlayElement();
  if (!element) {
    return;
  }
  ensureOverlayParent(element);
  const rect = currentVideo.getBoundingClientRect();
  const content = videoContentRect(currentVideo);
  element.style.maxWidth = `${content.width * 0.8}px`;
  element.style.left = `${rect.left + rect.width * 0.1}px`;
  element.style.width = `${rect.width * 0.8}px`;
  element.style.top = "";
  element.style.bottom = "";
  element.style.transform = "none";
  if (subtitleStyle.customPosition) {
    element.style.left = `${content.left + content.width * subtitleStyle.customPosition[0]}px`;
    element.style.top = `${content.top + content.height * subtitleStyle.customPosition[1]}px`;
    element.style.width = "max-content";
    element.style.transform = "translate(-50%, -50%)";
  } else if (subtitleStyle.position === "top") {
    element.style.top = `${rect.top + rect.height * 0.08}px`;
  } else if (subtitleStyle.position === "center") {
    element.style.top = `${rect.top + rect.height * 0.5}px`;
    element.style.transform = "translateY(-50%)";
  } else {
    element.style.bottom = `${window.innerHeight - rect.bottom + rect.height * 0.12}px`;
  }
}

function showStatus(message, tone = "error") {
  statusLabel.textContent = message;
  statusLabel.classList.toggle("info", tone === "info");
  statusLabel.classList.toggle("warning", tone === "warning");
  statusLabel.hidden = false;
}

function hideStatus() {
  statusLabel.hidden = true;
  statusLabel.classList.remove("info", "warning");
}

function clearOverlayLongPress() {
  if (overlayLongPressTimer !== null) {
    window.clearTimeout(overlayLongPressTimer);
    overlayLongPressTimer = null;
  }
  overlayPressStart = null;
}

function enterOverlayPositionEditing() {
  if (overlayPositionEditing) {
    return;
  }
  const element = ensureOverlayElement();
  overlayEditRestore = {
    hidden: element.hidden,
    display: element.style.display,
    text: element.textContent,
    style: { ...subtitleStyle },
  };
  if (element.hidden || !element.textContent.trim()) {
    element.textContent = "번역 자막 위치";
  }
  element.hidden = false;
  element.style.display = "block";
  element.style.visibility = "visible";
  element.style.opacity = "1";
  element.classList.add("position-editing");
  overlayPositionEditing = true;
  closeStylePanel();
  showStatus("자막을 원하는 위치로 드래그하세요. Esc를 누르면 취소됩니다.", "info");
  updateOverlayPosition();
}

function finishOverlayPositionEditing(cancel = false) {
  if (!overlayPositionEditing) {
    return;
  }
  clearOverlayLongPress();
  overlayDragActive = false;
  const element = attachedOverlayElement();
  if (cancel && overlayEditRestore?.style) {
    subtitleStyle = normalizeSubtitleStyle(overlayEditRestore.style);
    applySubtitleStyle(element);
  } else {
    saveSubtitleStyle();
  }
  if (element) {
    element.classList.remove("position-editing");
    if (overlayEditRestore?.hidden) {
      element.hidden = true;
      element.style.display = overlayEditRestore.display || "none";
      element.textContent = overlayEditRestore.text;
    }
  }
  overlayEditRestore = null;
  overlayPositionEditing = false;
  hideStatus();
}

function updateDraggedOverlayPosition(clientX, clientY) {
  const video = findVideo();
  if (!video) {
    return;
  }
  const content = videoContentRect(video);
  const normalizedX = (clientX - content.left) / content.width;
  const normalizedY = (clientY - content.top) / content.height;
  updateSubtitleStyle({
    customPosition: [
      Math.min(0.9, Math.max(0.1, normalizedX)),
      Math.min(0.95, Math.max(0.05, normalizedY)),
    ],
  }, false);
}

function pointInsideOverlay(clientX, clientY) {
  const element = attachedOverlayElement();
  if (!element || element.hidden || typeof element.getBoundingClientRect !== "function") {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return clientX >= rect.left && clientX <= rect.right
    && clientY >= rect.top && clientY <= rect.bottom;
}

function overlayGroupKey(groups) {
  return groups.map((group) => JSON.stringify([
    group.generation ?? null,
    group.group_id ?? null,
    group.track_ids ?? [],
    group.start ?? null,
    group.end ?? null,
  ])).join("|");
}

function preferredCurrentGroup(groups, currentTime) {
  if (!Number.isFinite(currentTime)) {
    return null;
  }
  const candidates = groups.filter((group) => {
    const start = Number(group.start);
    const end = Number(group.end);
    return typeof group.translated_text === "string"
      && group.translated_text.trim()
      && Number.isFinite(start)
      && Number.isFinite(end)
      && currentTime >= start - OVERLAY_EARLY_TOLERANCE_SECONDS
      && currentTime <= end + OVERLAY_LATE_RESULT_WINDOW_SECONDS;
  });
  if (!candidates.length) {
    return null;
  }
  const active = candidates.filter((group) => (
    currentTime >= Number(group.start) - OVERLAY_EARLY_TOLERANCE_SECONDS
    && currentTime <= Number(group.end)
  ));
  const pool = active.length ? active : candidates;
  return pool.reduce((best, group) => {
    if (!best) {
      return group;
    }
    const groupStart = Number(group.start);
    const bestStart = Number(best.start);
    if (groupStart !== bestStart) {
      return groupStart > bestStart ? group : best;
    }
    const groupConfidence = Number(group.subtitle_confidence) || 0;
    const bestConfidence = Number(best.subtitle_confidence) || 0;
    if (groupConfidence !== bestConfidence) {
      return groupConfidence > bestConfidence ? group : best;
    }
    return (Number(group.selection_score) || 0) > (Number(best.selection_score) || 0)
      ? group
      : best;
  }, null);
}

function showGroups(groups, currentTime) {
  const preferred = preferredCurrentGroup(groups, currentTime);
  const visibleGroups = preferred ? [preferred] : [];
  const translations = visibleGroups.map((group) => group.translated_text.trim());
  if (!translations.length) {
    return false;
  }
  const element = ensureOverlayElement();
  const wasHidden = element.hidden || element.style.display === "none";
  const text = translations.join("\n");
  const key = overlayGroupKey(visibleGroups);
  const start = Math.min(...visibleGroups.map((group) => Number(group.start)).filter(Number.isFinite));
  const end = Math.max(...visibleGroups.map((group) => Number(group.end)).filter(Number.isFinite));
  const lateArrival = currentTime > end + OVERLAY_GRACE_SECONDS;
  const sameReadyGroup = lastReadyGroup?.key === key;
  const now = performance.now();
  if (lateArrival) {
    if (key === suppressedLateOverlayKey) {
      return false;
    }
    if (
      sameReadyGroup
      && (!Number.isFinite(lastReadyGroup.lateVisibleUntil)
        || now > lastReadyGroup.lateVisibleUntil)
    ) {
      return false;
    }
  } else if (key === suppressedLateOverlayKey) {
    suppressedLateOverlayKey = null;
  }
  const changed = key !== currentOverlayGroupKey || text !== currentOverlayText;
  if (changed || element.textContent !== text) {
    element.textContent = text;
    currentOverlayGroupKey = key;
    currentOverlayText = text;
    console.debug(`[LVT] overlay ${changed ? "update" : "restore"}`);
  }
  lastReadyGroup = {
    key,
    start,
    end,
    lateVisibleUntil: lateArrival
      ? (sameReadyGroup
        ? lastReadyGroup.lateVisibleUntil
        : now + OVERLAY_LATE_MIN_DISPLAY_MS)
      : null,
  };
  updateOverlayPosition();
  element.hidden = false;
  element.style.display = "block";
  element.style.visibility = "visible";
  element.style.opacity = "1";
  if (changed) {
    console.debug(`[LVT] ready group ${visibleGroups[0].group_id ?? "unknown"}`);
  }
  if (changed || wasHidden) {
    console.debug("[LVT] overlay show");
  }
  hasShownTranslation = true;
  button.textContent = "번역 중 · 끄기";
  hideStatus();
  return true;
}

function retainOrExpireOverlay(currentTime, reason = "expired") {
  const element = attachedOverlayElement();
  if (!element || element.hidden || !lastReadyGroup) {
    return;
  }
  const withinTimestampGrace = Number.isFinite(lastReadyGroup.start)
    && Number.isFinite(lastReadyGroup.end)
    && currentTime >= lastReadyGroup.start - OVERLAY_EARLY_TOLERANCE_SECONDS
    && currentTime <= lastReadyGroup.end + OVERLAY_GRACE_SECONDS;
  const withinLateMinimum = Number.isFinite(lastReadyGroup.lateVisibleUntil)
    && performance.now() <= lastReadyGroup.lateVisibleUntil;
  if (!withinTimestampGrace && !withinLateMinimum) {
    hideOverlay(reason);
  }
}

function showConnectionError(error, preserveOverlay = false, currentTime = null) {
  if (preserveOverlay && Number.isFinite(currentTime)) {
    retainOrExpireOverlay(currentTime);
  } else {
    hideOverlay("navigation");
  }
  showStatus("로컬 번역 서버에 연결할 수 없습니다.");
  const now = Date.now();
  if (now - lastErrorLogTime >= 10000) {
    console.warn("Local translation server unavailable:", error);
    lastErrorLogTime = now;
  }
}

function handleRequestError(error, preserveOverlay = false, currentTime = null) {
  if (error?.type === "network") {
    showConnectionError(error, preserveOverlay, currentTime);
    return;
  }

  if (preserveOverlay && Number.isFinite(currentTime)) {
    retainOrExpireOverlay(currentTime);
  } else {
    hideOverlay("navigation");
  }
  if (
    error?.status === 400 &&
    String(error.message).includes("beyond video duration")
  ) {
    showStatus("현재 재생 위치가 로컬 테스트 영상 범위를 벗어났습니다.", "warning");
  } else {
    showStatus(`로컬 번역 요청 오류: ${error?.message || "알 수 없는 오류"}`);
  }
}

function handleFrameError(error) {
  if (error instanceof LocalRequestError) {
    if (error.type === "network") {
      const time = currentVideo?.currentTime;
      showConnectionError(error, enabled && Number.isFinite(time), time);
    } else {
      if (enabled && Number.isFinite(currentVideo?.currentTime)) {
        retainOrExpireOverlay(currentVideo.currentTime);
      }
      showStatus(`프레임 전송 오류: ${error.message}`);
    }
    return;
  }
  showStatus("현재 프레임을 캡처할 수 없습니다.");
  const now = Date.now();
  if (now - lastErrorLogTime >= 10000) {
    console.warn("Video frame capture failed:", error);
    lastErrorLogTime = now;
  }
}

function clearCaptureStatus() {
  if (
    statusLabel.textContent === CAPTURE_SKIP_STATUS ||
    statusLabel.textContent.startsWith("프레임 전송 오류:") ||
    statusLabel.textContent === "현재 프레임을 캡처할 수 없습니다."
  ) {
    hideStatus();
  }
}

function invalidateCaptureAttempt() {
  captureAttemptId += 1;
  captureInProgress = false;
  captureStartedAt = 0;
  seekCapturePending = false;
}

function captureRegion(video) {
  if (captureRoiNormalized) {
    captureRoi = normalizedToIntrinsic(captureRoiNormalized, video);
  }
  if (!captureRoi) {
    return [0, 0, video.videoWidth, video.videoHeight];
  }
  const [x1, y1, x2, y2] = captureRoi.map(Number);
  if (
    ![x1, y1, x2, y2].every(Number.isFinite) ||
    x1 < 0 || y1 < 0 || x1 >= x2 || y1 >= y2 ||
    x2 > video.videoWidth || y2 > video.videoHeight
  ) {
    throw new Error("Configured ROI is outside the intrinsic video frame");
  }
  return [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)];
}

function currentVideoKey() {
  if (!window.location) {
    return "youtube";
  }
  try {
    return new URL(window.location.href).searchParams.get("v") || window.location.pathname;
  } catch {
    return window.location.pathname || "youtube";
  }
}

function applyNormalizedRoi(video) {
  if (!captureRoiNormalized || !video?.videoWidth || !video?.videoHeight) {
    return;
  }
  captureRoi = normalizedToIntrinsic(captureRoiNormalized, video);
}

function handleVideoKeyChange() {
  const nextKey = currentVideoKey();
  if (activeVideoKey === null) {
    activeVideoKey = nextKey;
    return;
  }
  if (nextKey === activeVideoKey) {
    return;
  }
  activeVideoKey = nextKey;
  if (!enabled) {
    captureRoi = null;
    captureRoiNormalized = null;
    return;
  }
  if (!keepTranslationOnNavigation) {
    disableTranslation();
    captureRoi = null;
    captureRoiNormalized = null;
    showStatus("새 영상으로 이동하여 번역을 종료했습니다.", "info");
    return;
  }
  playbackGeneration += 1;
  hideOverlay("navigation");
  lastPlaybackTime = null;
  lastPlaybackChunk = null;
  lastCaptureTimestamp = null;
  lastSuccessfulFrameTimestamp = null;
  invalidateCaptureAttempt();
  applyNormalizedRoi(currentVideo);
  showStatus("새 영상에서 첫 자막을 찾는 중입니다…", "info");
}

async function captureCurrentFrame(force = false, seek = false) {
  let attemptId = null;
  try {
    const video = findVideo();
    if (
      !enabled || !video || video.readyState < 2 ||
      !Number.isFinite(video.currentTime) || !video.videoWidth || !video.videoHeight
    ) {
      return;
    }
    if (captureInProgress) {
      if (seek) {
        seekCapturePending = true;
      }
      return;
    }
    const timestamp = video.currentTime;
    if (
      !force && lastCaptureTimestamp !== null &&
      Math.abs(timestamp - lastCaptureTimestamp) < CAPTURE_INTERVAL_SECONDS
    ) {
      return;
    }

    attemptId = ++captureAttemptId;
    captureInProgress = true;
    captureStartedAt = performance.now();
    const [x1, y1, x2, y2] = captureRegion(video);
    const sourceWidth = x2 - x1;
    const sourceHeight = y2 - y1;
    const scale = Math.min(1, Math.sqrt(MAX_CAPTURE_PIXELS / (sourceWidth * sourceHeight)));
    const imageWidth = Math.max(1, Math.round(sourceWidth * scale));
    const imageHeight = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = imageWidth;
    canvas.height = imageHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D context is unavailable");
    }
    context.drawImage(
      video, x1, y1, sourceWidth, sourceHeight, 0, 0, imageWidth, imageHeight,
    );
    const image = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    const result = await requestLocal("/frame", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        timestamp,
        duration: video.duration,
        frame_width: video.videoWidth,
        frame_height: video.videoHeight,
        image_width: imageWidth,
        image_height: imageHeight,
        roi: captureRoi,
        video_key: currentVideoKey(),
        seek,
        image,
      }),
    }, FRAME_REQUEST_TIMEOUT_MS);
    if (attemptId !== captureAttemptId || !enabled || currentVideo !== video) {
      return;
    }
    lastCaptureTimestamp = timestamp;
    if (result?.status === "skipped") {
      consecutiveCaptureSkips += 1;
      console.debug(`[LVT] capture skipped reason=${result.reason || "unknown"}`);
      if (consecutiveCaptureSkips >= CAPTURE_SKIP_NOTICE_THRESHOLD) {
        showStatus(CAPTURE_SKIP_STATUS, "warning");
      }
      return;
    }
    lastSuccessfulFrameTimestamp = timestamp;
    consecutiveCaptureSkips = 0;
    clearCaptureStatus();
  } catch (error) {
    if (attemptId === null || attemptId === captureAttemptId) {
      consecutiveCaptureSkips += 1;
      console.debug(`[LVT] capture failure ${error?.name || "Error"}: ${error?.message || error}`);
      handleFrameError(error);
    }
  } finally {
    if (attemptId !== null && attemptId === captureAttemptId) {
      captureInProgress = false;
      captureStartedAt = 0;
      if (seekCapturePending && enabled) {
        seekCapturePending = false;
        captureCurrentFrame(true, true);
      }
    }
  }
}

function attachVideo(video) {
  if (video === currentVideo) {
    return;
  }
  if (currentVideo) {
    currentVideo.removeEventListener("seeking", handleSeek);
    currentVideo.removeEventListener("seeked", handleSeek);
  }
  currentVideo = video;
  playbackGeneration += 1;
  lastPlaybackTime = null;
  lastPlaybackChunk = null;
  lastCaptureTimestamp = null;
  lastSuccessfulFrameTimestamp = null;
  invalidateCaptureAttempt();
  seekCapturePending = false;
  hideOverlay("navigation");
  if (roiPanelOpen) {
    closeRoiPanel();
    captureRoi = null;
  }
  if (currentVideo) {
    applyNormalizedRoi(currentVideo);
    currentVideo.addEventListener("seeking", handleSeek);
    currentVideo.addEventListener("seeked", handleSeek);
    if (enabled) {
      notifyPlayback(true).catch(handleRequestError);
      captureCurrentFrame(true, true);
    }
  }
}

function findVideo() {
  handleVideoKeyChange();
  const mainVideo = document.querySelector("#movie_player video.html5-main-video")
    || document.querySelector("video.html5-main-video")
    || document.querySelector("video");
  if (mainVideo) {
    attachVideo(mainVideo);
  } else if (currentVideo && !currentVideo.isConnected) {
    attachVideo(null);
  }
  placeControls();
  return currentVideo && currentVideo.isConnected !== false ? currentVideo : null;
}

async function notifyPlayback(force = false) {
  const video = findVideo();
  if (!enabled || !video || !Number.isFinite(video.currentTime)) {
    return;
  }
  const currentTime = video.currentTime;
  const chunk = Math.floor(currentTime / DEFAULT_CHUNK_SECONDS);
  if (
    !force &&
    chunk === lastPlaybackChunk &&
    lastPlaybackTime !== null &&
    Math.abs(currentTime - lastPlaybackTime) < PLAYBACK_REFRESH_SECONDS
  ) {
    return;
  }
  await requestLocal("/playback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ current_time: currentTime }),
  });
  lastPlaybackTime = currentTime;
  lastPlaybackChunk = chunk;
}

async function pollTranslation() {
  if (!enabled || pollInProgress) {
    return;
  }
  const video = findVideo();
  if (!video || !Number.isFinite(video.currentTime)) {
    hideOverlay("navigation");
    return;
  }
  const generation = playbackGeneration;
  pollInProgress = true;
  try {
    await notifyPlayback(false);
    const result = await requestLocal(`/translation?time=${encodeURIComponent(video.currentTime)}`);
    if (generation !== playbackGeneration) {
      return;
    }
    if (result.status === "ready") {
      console.debug("[LVT] translation response ready");
      console.debug(`[LVT] groups: ${Array.isArray(result.groups) ? result.groups.length : 0}`);
      if (!showGroups(result.groups || [], video.currentTime)) {
        retainOrExpireOverlay(video.currentTime);
      }
    } else {
      if (!hasShownTranslation) {
        showStatus("첫 자막을 찾고 번역하는 중입니다…", "info");
      }
      retainOrExpireOverlay(
        video.currentTime,
        result.status === "empty" ? "empty-grace" : "expired",
      );
    }
  } catch (error) {
    if (generation === playbackGeneration) {
      handleRequestError(error, true, video.currentTime);
    }
  } finally {
    pollInProgress = false;
  }
}

async function pollCycle() {
  await Promise.all([
    pollTranslation(),
    captureCurrentFrame(),
  ]);
}

function ensureCaptureTimers() {
  if (!enabled) {
    return;
  }
  if (pollTimer === null) {
    pollTimer = window.setInterval(pollCycle, POLL_INTERVAL_MS);
  }
  if (captureWatchdogTimer === null) {
    captureWatchdogTimer = window.setInterval(
      captureWatchdog,
      CAPTURE_WATCHDOG_INTERVAL_MS,
    );
  }
}

function captureWatchdog() {
  if (!enabled) {
    return;
  }
  ensureCaptureTimers();
  const video = findVideo();
  if (
    !video || video.paused || video.readyState < 2 ||
    !Number.isFinite(video.currentTime)
  ) {
    return;
  }
  const now = performance.now();
  const staleInFlight = captureInProgress
    && now - captureStartedAt >= CAPTURE_STALE_SECONDS * 1000;
  const playbackOutranCapture = lastSuccessfulFrameTimestamp === null
    ? captureEnabledAt > 0 && now - captureEnabledAt >= CAPTURE_STALE_SECONDS * 1000
    : video.currentTime - lastSuccessfulFrameTimestamp >= CAPTURE_STALE_SECONDS;
  if (!staleInFlight && !playbackOutranCapture) {
    return;
  }
  if (staleInFlight) {
    invalidateCaptureAttempt();
  }
  console.debug(`[LVT] capture watchdog recovery at ${video.currentTime.toFixed(2)}`);
  captureCurrentFrame(true, false);
}

function handleSeek() {
  if (!enabled) {
    return;
  }
  playbackGeneration += 1;
  hideOverlay("seek");
  lastPlaybackTime = null;
  lastPlaybackChunk = null;
  lastCaptureTimestamp = null;
  lastSuccessfulFrameTimestamp = null;
  invalidateCaptureAttempt();
  notifyPlayback(true).catch(handleRequestError);
  captureCurrentFrame(true, true);
}

async function enableTranslation() {
  if (!captureRoi) {
    showStatus("번역할 영역을 먼저 선택하세요.");
    return;
  }
  if (!validLanguagePair()) {
    syncLanguageControls();
    return;
  }
  if (!validTranslationModel()) {
    syncLanguageControls();
    return;
  }
  roiStartButton.disabled = true;
  button.textContent = "설정 적용 중…";
  showStatus("언어와 자막 영역을 준비하는 중입니다…", "info");
  try {
    await requestLocal("/live/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source_lang: sourceLanguage,
        target_lang: targetLanguage,
        model: translationModel,
      }),
    });
  } catch (error) {
    syncLanguageControls();
    handleRequestError(error);
    return;
  }
  enabled = true;
  hasShownTranslation = false;
  captureEnabledAt = performance.now();
  lastSuccessfulFrameTimestamp = null;
  consecutiveCaptureSkips = 0;
  playbackGeneration += 1;
  closeRoiPanel();
  button.classList.add("enabled");
  button.textContent = "첫 자막 찾는 중…";
  button.setAttribute("aria-label", "영상 번역 종료");
  styleSettingsButton.hidden = false;
  showStatus("첫 자막을 찾고 번역하는 중입니다…", "info");
  findVideo();
  ensureCaptureTimers();
  try {
    await notifyPlayback(true);
  } catch (error) {
    handleRequestError(error);
  }
  await captureCurrentFrame(true, true);
  await pollTranslation();
}

function disableTranslation() {
  enabled = false;
  playbackGeneration += 1;
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  if (captureWatchdogTimer !== null) {
    window.clearInterval(captureWatchdogTimer);
    captureWatchdogTimer = null;
  }
  button.classList.remove("enabled");
  button.textContent = TRANSLATION_BUTTON_LABEL;
  button.setAttribute("aria-label", "영상 번역 시작");
  styleSettingsButton.hidden = true;
  closeStylePanel();
  hasShownTranslation = false;
  lastCaptureTimestamp = null;
  lastSuccessfulFrameTimestamp = null;
  captureEnabledAt = 0;
  consecutiveCaptureSkips = 0;
  invalidateCaptureAttempt();
  seekCapturePending = false;
  hideStatus();
  hideOverlay("stop");
}

roiManualButton.addEventListener("click", () => {
  const video = findVideo();
  preserveManualSelectionPlayback(video);
  manualSelectionActive = true;
  dragStart = null;
  roiPanel.hidden = true;
  roiLayer.classList.add("drawing");
  roiSuggestionList.querySelectorAll("button").forEach((item) => {
    item.classList.remove("selected");
  });
  button.textContent = "영역 드래그 중";
  showStatus("영상 위에서 자막이 나타날 최대 영역을 드래그하세요. Esc를 누르면 취소됩니다.", "info");
});

roiLayer.addEventListener("pointerdown", (event) => {
  if (!manualSelectionActive) {
    return;
  }
  consumeRoiPointerEvent(event);
  if (event.button !== 0) {
    return;
  }
  const video = findVideo();
  if (!video) {
    return;
  }
  const content = videoContentRect(video);
  if (
    event.clientX < content.left || event.clientX > content.left + content.width ||
    event.clientY < content.top || event.clientY > content.top + content.height
  ) {
    return;
  }
  dragStart = displayToIntrinsic(event.clientX, event.clientY, video);
  roiLayer.setPointerCapture(event.pointerId);
});

roiLayer.addEventListener("pointermove", (event) => {
  if (!manualSelectionActive) {
    return;
  }
  consumeRoiPointerEvent(event);
  if (!dragStart) {
    return;
  }
  const video = findVideo();
  const current = displayToIntrinsic(event.clientX, event.clientY, video);
  const roi = [
    Math.min(dragStart[0], current[0]),
    Math.min(dragStart[1], current[1]),
    Math.max(dragStart[0], current[0]),
    Math.max(dragStart[1], current[1]),
  ];
  if (roi[2] > roi[0] && roi[3] > roi[1]) {
    captureRoi = roi;
    updateRoiSelection();
  }
});

roiLayer.addEventListener("pointerup", (event) => {
  if (!manualSelectionActive) {
    return;
  }
  consumeRoiPointerEvent(event);
  roiClickBlockUntil = performance.now() + 300;
  if (!dragStart) {
    return;
  }
  const video = findVideo();
  const current = displayToIntrinsic(event.clientX, event.clientY, video);
  const roi = [
    Math.min(dragStart[0], current[0]),
    Math.min(dragStart[1], current[1]),
    Math.max(dragStart[0], current[0]),
    Math.max(dragStart[1], current[1]),
  ];
  dragStart = null;
  if (roi[2] - roi[0] >= 20 && roi[3] - roi[1] >= 20) {
    selectRoi(roi);
    manualSelectionActive = false;
    roiLayer.classList.remove("drawing");
    roiPanel.hidden = false;
    restoreManualSelectionPlayback();
    button.textContent = "영역 선택 중";
    hideStatus();
    alignFloatingUi();
    roiHelp.textContent = (roi[2] - roi[0]) / video.videoWidth < 0.55
      ? "선택 영역이 좁습니다. 긴 자막까지 포함되는지 확인하세요."
      : `선택 영역: ${roi.join(", ")}`;
  } else {
    showStatus("영역이 너무 작습니다. 자막 전체를 포함하도록 다시 드래그하세요.", "warning");
  }
});

roiLayer.addEventListener("pointercancel", (event) => {
  consumeRoiPointerEvent(event);
  roiClickBlockUntil = performance.now() + 300;
  dragStart = null;
  manualSelectionActive = false;
  roiLayer.classList.remove("drawing");
  roiPanel.hidden = false;
  restoreManualSelectionPlayback();
  button.textContent = "영역 선택 중";
  hideStatus();
  alignFloatingUi();
});

roiLayer.addEventListener("click", (event) => {
  if (manualSelectionActive || performance.now() <= roiClickBlockUntil) {
    consumeRoiPointerEvent(event);
  }
});

roiStartButton.addEventListener("click", () => {
  enableTranslation().catch(handleRequestError);
});

roiCancelButton.addEventListener("click", closeRoiPanel);

sourceLanguageSelect.addEventListener("change", () => {
  sourceLanguage = sourceLanguageSelect.value;
  syncLanguageControls();
});

targetLanguageSelect.addEventListener("change", () => {
  targetLanguage = targetLanguageSelect.value;
  syncLanguageControls();
});

modelSelect.addEventListener("change", () => {
  translationModel = modelSelect.value;
  syncLanguageControls();
});

fontSizeDecrease.addEventListener("click", () => {
  updateSubtitleStyle({ fontSize: subtitleStyle.fontSize - SUBTITLE_FONT_SIZE_STEP });
});

fontSizeIncrease.addEventListener("click", () => {
  updateSubtitleStyle({ fontSize: subtitleStyle.fontSize + SUBTITLE_FONT_SIZE_STEP });
});

opacitySlider.addEventListener("input", () => {
  updateSubtitleStyle({ backgroundOpacity: Number(opacitySlider.value) });
});

styleResetButton.addEventListener("click", () => {
  subtitleStyle = { ...DEFAULT_SUBTITLE_STYLE };
  applySubtitleStyle();
  saveSubtitleStyle();
});

positionAdjustButton.addEventListener("click", enterOverlayPositionEditing);

positionResetButton.addEventListener("click", () => {
  updateSubtitleStyle({ position: "bottom", customPosition: null });
  showStatus("자막 위치를 기본 하단으로 초기화했습니다.", "info");
  window.setTimeout(() => {
    if (statusLabel.textContent === "자막 위치를 기본 하단으로 초기화했습니다.") {
      hideStatus();
    }
  }, 1600);
});

stopOnNavigationButton.addEventListener("click", () => {
  keepTranslationOnNavigation = false;
  syncNavigationControls();
  saveTranslationBehavior();
});

keepOnNavigationButton.addEventListener("click", () => {
  keepTranslationOnNavigation = true;
  syncNavigationControls();
  saveTranslationBehavior();
});

styleCloseButton.addEventListener("click", closeStylePanel);

styleSettingsButton.addEventListener("click", () => {
  if (stylePanelOpen) {
    closeStylePanel();
  } else {
    openStylePanel();
  }
});

button.addEventListener("click", () => {
  if (enabled) {
    disableTranslation();
  } else if (roiPanelOpen) {
    closeRoiPanel();
  } else {
    openRoiPanel().catch(handleRequestError);
  }
});

document.addEventListener("pointerdown", (event) => {
  if (!enabled || event.button !== 0 || !pointInsideOverlay(event.clientX, event.clientY)) {
    return;
  }
  if (overlayPositionEditing) {
    overlayDragActive = true;
    updateDraggedOverlayPosition(event.clientX, event.clientY);
    event.preventDefault?.();
    event.stopPropagation?.();
    return;
  }
  clearOverlayLongPress();
  overlayPressStart = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
  };
  overlayLongPressTimer = window.setTimeout(() => {
    overlayLongPressTimer = null;
    suppressNextOverlayClick = true;
    enterOverlayPositionEditing();
    overlayDragActive = true;
  }, OVERLAY_LONG_PRESS_MS);
}, true);

document.addEventListener("click", (event) => {
  if (!suppressNextOverlayClick) {
    return;
  }
  suppressNextOverlayClick = false;
  event.preventDefault?.();
  event.stopPropagation?.();
}, true);

document.addEventListener("pointermove", (event) => {
  if (overlayLongPressTimer !== null && overlayPressStart) {
    const distance = Math.hypot(
      event.clientX - overlayPressStart.x,
      event.clientY - overlayPressStart.y,
    );
    if (distance > 8) {
      clearOverlayLongPress();
    }
  }
  if (!overlayDragActive) {
    return;
  }
  updateDraggedOverlayPosition(event.clientX, event.clientY);
  event.preventDefault?.();
  event.stopPropagation?.();
}, true);

document.addEventListener("pointerup", (event) => {
  const wasDragging = overlayDragActive;
  clearOverlayLongPress();
  if (!wasDragging) {
    return;
  }
  updateDraggedOverlayPosition(event.clientX, event.clientY);
  finishOverlayPositionEditing(false);
  event.preventDefault?.();
  event.stopPropagation?.();
}, true);

document.addEventListener("pointercancel", () => {
  clearOverlayLongPress();
  if (overlayPositionEditing) {
    finishOverlayPositionEditing(true);
  }
}, true);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (overlayPositionEditing) {
      finishOverlayPositionEditing(true);
    } else if (roiPanelOpen) {
      closeRoiPanel();
    } else if (stylePanelOpen) {
      closeStylePanel();
    }
    return;
  }
  if (!event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  if (String(event.key).toLowerCase() === "t") {
    event.preventDefault?.();
    if (enabled) {
      disableTranslation();
    } else {
      openRoiPanel().catch(handleRequestError);
    }
  } else if (String(event.key).toLowerCase() === "r") {
    event.preventDefault?.();
    if (enabled) {
      disableTranslation();
    }
    openRoiPanel().catch(handleRequestError);
  }
});

window.addEventListener("resize", () => {
  placeControls();
  updateOverlayPosition();
  updateRoiSelection();
});
document.addEventListener?.("fullscreenchange", () => {
  placeControls();
  if (roiPanelOpen) {
    ensureUiParent(roiPanel);
  }
  if (stylePanelOpen) {
    ensureUiParent(stylePanel);
  }
  updateOverlayPosition();
  updateRoiSelection();
});
document.addEventListener?.("yt-navigate-finish", () => {
  handleVideoKeyChange();
  findVideo();
  placeControls();
});
loadSubtitleStyle();
loadTranslationBehavior();
findVideo();
placeControls();
window.setInterval(placeControls, 1500);
