const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...values) { values.forEach((value) => this.values.add(value)); }
  remove(...values) { values.forEach((value) => this.values.delete(value)); }
  toggle(value, force) {
    if (force === true || (force === undefined && !this.values.has(value))) {
      this.values.add(value);
      return true;
    }
    this.values.delete(value);
    return false;
  }
  contains(value) { return this.values.has(value); }
}

class FakeElement {
  constructor() {
    this.id = "";
    this.hidden = true;
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.classList = new FakeClassList();
    this.children = [];
    this.listeners = new Map();
    this.textContent = "";
    this.isConnected = false;
    this.parentElement = null;
    this.value = "";
    this.disabled = false;
  }

  append(...items) {
    for (const item of items) {
      if (item.parentElement) {
        item.parentElement.children = item.parentElement.children.filter((child) => child !== item);
      }
      item.parentElement = this;
      item.isConnected = true;
      this.children.push(item);
    }
  }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  removeEventListener() {}
  dispatch(type) { this.listeners.get(type)?.({ currentTarget: this }); }
  click() { this.dispatch("click"); }
  setAttribute(name, value) { this[name] = value; }
  querySelectorAll() { return []; }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  getContext() { return { drawImage() {} }; }
  toDataURL() { return "data:image/jpeg;base64,AA=="; }
}

const root = new FakeElement();
root.isConnected = true;
const actionHost = new FakeElement();
actionHost.isConnected = true;
const fullscreenHost = new FakeElement();
fullscreenHost.isConnected = true;
const documentListeners = new Map();
const stored = {
  subtitleStyleVersion: 2,
  subtitleStyle: {
    position: "top",
    customPosition: null,
    fontFamily: "sans",
    fontSize: 36,
    textColor: "#ffeb3b",
    backgroundMode: "dark",
    backgroundOpacity: 0.9,
    outline: "light",
  },
  translationBehavior: { keepOnNavigation: false },
};
let saveCount = 0;

const video = {
  currentTime: 5,
  duration: 120,
  videoWidth: 1920,
  videoHeight: 1080,
  readyState: 4,
  paused: false,
  isConnected: true,
  pause() { this.paused = true; },
  play() { this.paused = false; return Promise.resolve(); },
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 960, height: 540, bottom: 540 };
  },
  addEventListener() {},
  removeEventListener() {},
};

const documentObject = {
  createElement() { return new FakeElement(); },
  documentElement: root,
  fullscreenElement: null,
  addEventListener(type, listener) { documentListeners.set(type, listener); },
  getElementById(id) { return root.children.find((item) => item.id === id) || null; },
  querySelector(selector) {
    if (selector.includes("top-level-buttons-computed")) {
      return actionHost;
    }
    return selector.includes("video") ? video : null;
  },
};

const context = {
  console,
  JSON,
  Math,
  Number,
  Date,
  Promise,
  performance,
  setTimeout,
  clearTimeout,
  document: documentObject,
  window: {
    innerHeight: 540,
    innerWidth: 960,
    addEventListener() {},
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout,
    clearTimeout,
  },
  chrome: {
    runtime: {
      lastError: null,
      sendMessage(_message, callback) { callback({ ok: true, data: {} }); },
    },
    storage: {
      local: {
        get(_key, callback) { callback(stored); },
        set(value, callback) {
          if (value.subtitleStyle) {
            stored.subtitleStyle = { ...value.subtitleStyle };
          }
          if (value.subtitleStyleVersion) {
            stored.subtitleStyleVersion = value.subtitleStyleVersion;
          }
          if (value.translationBehavior) {
            stored.translationBehavior = { ...value.translationBehavior };
          }
          saveCount += 1;
          callback?.();
        },
      },
    },
  },
};
context.globalThis = context;

const source = fs.readFileSync("extension/content.js", "utf8");
const exportsForTest = `
globalThis.styleTest = {
  button,
  controlsHost,
  sourceLanguageSelect,
  targetLanguageSelect,
  languageHelp,
  overlay,
  stylePanel,
  statusLabel,
  styleSettingsButton,
  fontSizeIncrease,
  positionResetButton,
  keepOnNavigationButton,
  stopOnNavigationButton,
  styleResetButton,
  opacitySlider,
  showGroups,
  primaryRoiSuggestion,
  preserveManualSelectionPlayback,
  restoreManualSelectionPlayback,
  validLanguagePair,
  setLanguages(source, target) {
    sourceLanguage = source;
    targetLanguage = target;
    syncLanguageControls();
  },
  setCustomPosition(position) {
    updateSubtitleStyle({ customPosition: position });
  },
  option(setting, value) { return subtitleStyleButtons[setting].get(value); },
  state() { return { ...subtitleStyle }; },
};`;
vm.runInNewContext(source + exportsForTest, context);

const api = context.styleTest;
assert.strictEqual(api.button.textContent, "영상 번역");
assert.strictEqual(api.controlsHost.parentElement, actionHost);
api.setLanguages("ko", "en");
assert.strictEqual(api.validLanguagePair(), true);
assert.strictEqual(api.languageHelp.textContent, "한국어 → 영어");
api.setLanguages("ja", "ja");
assert.strictEqual(api.validLanguagePair(), false);
assert.strictEqual(api.languageHelp.textContent, "원문과 번역 언어를 다르게 선택하세요.");
assert.deepStrictEqual(JSON.parse(JSON.stringify(api.state())), stored.subtitleStyle);
assert.strictEqual(api.overlay.style["--lvt-font-size"], "36px");
assert.strictEqual(api.overlay.style["--lvt-text-color"], "#ffeb3b");
assert.match(api.overlay.style["--lvt-font-family"], /Arial/);
assert.strictEqual(api.overlay.classList.contains("lvt-position-top"), true);

api.styleSettingsButton.click();
assert.strictEqual(api.stylePanel.hidden, false);
api.showGroups([{ group_id: 1, start: 4, end: 6, translated_text: "preview" }], 5);
assert.strictEqual(api.overlay.style.top, "43.2px");
const originalOverlay = api.overlay;

api.option("position", "center").click();
assert.strictEqual(api.overlay.style.top, "270px");
assert.strictEqual(api.overlay.style.transform, "translateY(-50%)");

api.option("fontFamily", "serif").click();
assert.match(api.overlay.style["--lvt-font-family"], /Georgia/);
api.setCustomPosition([0.25, 0.4]);
assert.strictEqual(api.overlay.style.left, "240px");
assert.strictEqual(api.overlay.style.top, "216px");
api.positionResetButton.click();
assert.strictEqual(api.state().customPosition, null);
assert.strictEqual(api.state().position, "bottom");

api.fontSizeIncrease.click();
assert.strictEqual(api.overlay.style["--lvt-font-size"], "38px");
api.option("textColor", "#000000").click();
assert.strictEqual(api.overlay.style["--lvt-text-color"], "#000000");
api.option("backgroundMode", "none").click();
assert.strictEqual(api.overlay.style["--lvt-background"], "transparent");
assert.strictEqual(api.opacitySlider.disabled, true);
api.option("backgroundMode", "semi").click();
api.opacitySlider.value = "0.4";
api.opacitySlider.dispatch("input");
assert.strictEqual(api.overlay.style["--lvt-background"], "rgba(0, 0, 0, 0.40)");
api.option("outline", "medium").click();
assert.match(api.overlay.style["--lvt-outline"], /2px/);
assert.strictEqual(api.overlay, originalOverlay, "style changes must reuse the overlay DOM");

documentObject.fullscreenElement = fullscreenHost;
api.controlsHost.getBoundingClientRect = () => ({
  left: 820, top: 18, right: 940, bottom: 58, width: 120, height: 40,
});
documentListeners.get("fullscreenchange")();
assert.strictEqual(api.overlay.parentElement, fullscreenHost);
assert.strictEqual(api.statusLabel.style.top, "66px");
assert.strictEqual(api.statusLabel.style.bottom, "auto");
assert.strictEqual(api.stylePanel.style.top, "66px");
assert.strictEqual(api.stylePanel.style.bottom, "auto");

api.styleResetButton.click();
assert.deepStrictEqual(JSON.parse(JSON.stringify(api.state())), {
  position: "bottom",
  customPosition: null,
  fontFamily: "sans",
  fontSize: 20,
  textColor: "#ffffff",
  backgroundMode: "semi",
  backgroundOpacity: 0.5,
  outline: "none",
});
api.keepOnNavigationButton.click();
assert.strictEqual(stored.translationBehavior.keepOnNavigation, true);
api.stopOnNavigationButton.click();
assert.strictEqual(stored.translationBehavior.keepOnNavigation, false);
assert.ok(saveCount >= 7, "each UI change and reset must persist");

const primaryRoi = api.primaryRoiSuggestion([
  { id: 1, score: 0.99, normalized_bbox: [0.2, 0.08, 0.8, 0.25] },
  { id: 2, score: 0.7, normalized_bbox: [0.3, 0.72, 0.7, 0.9] },
], null, video);
assert.strictEqual(primaryRoi.id, 2, "the lower subtitle region should be preferred");
assert.strictEqual(primaryRoi.normalized_bbox[0], 0);
assert.strictEqual(primaryRoi.normalized_bbox[2], 1, "the recommended ROI must span full width");
assert.strictEqual(primaryRoi.normalized_bbox[3], 1, "the recommended ROI must include the bottom edge");

const selectionTime = video.currentTime;
api.preserveManualSelectionPlayback(video);
assert.strictEqual(video.paused, true, "manual ROI selection must pause playback");
video.currentTime = selectionTime + 30;
api.restoreManualSelectionPlayback();
assert.strictEqual(video.currentTime, selectionTime, "manual ROI selection must preserve time");
assert.strictEqual(video.paused, false, "playback state must be restored after selection");

const configuredRoi = [100, 700, 1800, 1000];
const savedRoi = api.primaryRoiSuggestion([], configuredRoi, video);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(savedRoi.bbox)),
  configuredRoi,
  "a user-configured ROI should take priority",
);

console.log("subtitle style tests passed");
