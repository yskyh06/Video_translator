const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

class FakeClassList {
  add() {}
  remove() {}
  toggle() {}
}

class FakeElement {
  constructor(id = "") {
    this.id = id;
    this.hidden = true;
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.classList = new FakeClassList();
    this.children = [];
    this.textContent = "";
    this.isConnected = false;
  }

  append(...items) {
    for (const item of items) {
      item.isConnected = true;
      item.parentElement = this;
      this.children.push(item);
    }
  }

  addEventListener() {}
  removeEventListener() {}
  setAttribute() {}
  querySelectorAll() { return []; }
  replaceChildren(...items) { this.children = items; }
  getContext() { return { drawImage() {} }; }
  toDataURL() {
    if (failEncodeOnce) {
      failEncodeOnce = false;
      throw new Error("synthetic encode failure");
    }
    return "data:image/jpeg;base64,AA==";
  }
}

let failEncodeOnce = false;
const responses = [];
const requests = [];
let intervalId = 0;

const mainVideo = {
  currentTime: 5,
  duration: 120,
  videoWidth: 1920,
  videoHeight: 1080,
  readyState: 4,
  paused: false,
  isConnected: true,
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 960, height: 540, bottom: 540 };
  },
  addEventListener() {},
  removeEventListener() {},
};

const previewVideo = { ...mainVideo, currentTime: 64, paused: true };
const root = new FakeElement("root");
root.isConnected = true;
const context = {
  console,
  JSON,
  Math,
  Number,
  Date,
  Promise,
  URL,
  performance,
  setTimeout,
  clearTimeout,
  document: {
    createElement() { return new FakeElement(); },
    documentElement: root,
    fullscreenElement: null,
    addEventListener() {},
    getElementById(id) {
      return root.children.find((item) => item.id === id) || null;
    },
    querySelector(selector) {
      if (selector === "#movie_player video.html5-main-video") {
        return mainVideo;
      }
      if (selector === "video.html5-main-video") {
        return previewVideo;
      }
      return selector === "video" ? previewVideo : null;
    },
  },
  window: {
    innerHeight: 540,
    innerWidth: 960,
    location: {
      href: "https://www.youtube.com/watch?v=first",
      pathname: "/watch",
    },
    addEventListener() {},
    setInterval() { intervalId += 1; return intervalId; },
    clearInterval() {},
    setTimeout,
    clearTimeout,
  },
  chrome: {
    runtime: {
      lastError: null,
      sendMessage(message, callback) {
        requests.push(message);
        callback(responses.shift() || { ok: true, data: { status: "accepted" } });
      },
    },
  },
};
context.globalThis = context;

const source = fs.readFileSync("extension/content.js", "utf8");
const exportsForTest = `
globalThis.captureTest = {
  enable() {
    enabled = true;
    captureRoi = [100, 700, 1800, 1000];
    captureRoiNormalized = [100 / 1920, 700 / 1080, 1800 / 1920, 1000 / 1080];
    captureEnabledAt = performance.now();
  },
  captureCurrentFrame,
  captureWatchdog,
  handleSeek,
  handleVideoKeyChange,
  setKeepOnNavigation(value) { keepTranslationOnNavigation = value; },
  findVideo,
  makeCaptureStale() {
    captureInProgress = true;
    captureStartedAt = performance.now() - 15000;
    lastSuccessfulFrameTimestamp = currentVideo.currentTime - 15;
  },
  state() {
    return {
      captureInProgress,
      consecutiveCaptureSkips,
      lastSuccessfulFrameTimestamp,
      statusHidden: statusLabel.hidden,
      statusText: statusLabel.textContent,
      selectedVideo: currentVideo,
      enabled,
      captureRoi,
    };
  },
};`;
vm.runInNewContext(source + exportsForTest, context);

const tick = () => new Promise((resolve) => setImmediate(resolve));

(async () => {
  const api = context.captureTest;
  api.enable();
  assert.strictEqual(api.findVideo(), mainVideo, "main player video must win over previews");

  failEncodeOnce = true;
  await api.captureCurrentFrame(true, false);
  assert.strictEqual(api.state().captureInProgress, false, "encode failure must release in-flight");

  responses.push({ ok: false, status: 500, errorType: "api", error: "synthetic POST failure" });
  mainVideo.currentTime += 1;
  await api.captureCurrentFrame(true, false);
  assert.strictEqual(api.state().captureInProgress, false, "POST failure must release in-flight");

  mainVideo.currentTime += 1;
  await api.captureCurrentFrame(true, false);
  assert.strictEqual(api.state().lastSuccessfulFrameTimestamp, mainVideo.currentTime);

  for (let index = 0; index < 3; index += 1) {
    responses.push({ ok: true, data: { status: "skipped", reason: "complex_frame" } });
    mainVideo.currentTime += 1;
    await api.captureCurrentFrame(true, false);
  }
  assert.strictEqual(api.state().statusText, "복잡한 프레임을 건너뛰는 중입니다.");
  mainVideo.currentTime += 1;
  await api.captureCurrentFrame(true, false);
  assert.strictEqual(api.state().consecutiveCaptureSkips, 0);
  assert.strictEqual(api.state().statusHidden, true, "successful frame must clear skip notice");

  api.makeCaptureStale();
  mainVideo.currentTime += 15;
  const requestsBeforeWatchdog = requests.length;
  api.captureWatchdog();
  await tick();
  assert.strictEqual(requests.length, requestsBeforeWatchdog + 1);
  assert.strictEqual(api.state().captureInProgress, false, "watchdog retry must finish cleanly");

  const requestsBeforeDuplicate = requests.length;
  await api.captureCurrentFrame(false, false);
  assert.strictEqual(requests.length, requestsBeforeDuplicate, "same timestamp must not duplicate");

  api.setKeepOnNavigation(false);
  context.window.location.href = "https://www.youtube.com/watch?v=second";
  api.handleVideoKeyChange();
  assert.strictEqual(api.state().enabled, false, "new videos must stop translation by default");
  assert.strictEqual(api.state().captureRoi, null);

  api.enable();
  api.setKeepOnNavigation(true);
  context.window.location.href = "https://www.youtube.com/watch?v=third";
  api.handleVideoKeyChange();
  assert.strictEqual(api.state().enabled, true, "the opt-in setting must preserve translation");
  assert.ok(api.state().captureRoi, "the normalized ROI must be reused on the new video");

  console.log("capture recovery tests passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
