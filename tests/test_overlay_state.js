const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

class FakeClassList {
  add() {}
  remove() {}
  toggle() {}
}

class FakeElement {
  constructor() {
    this.hidden = true;
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.classList = new FakeClassList();
    this.children = [];
    this._textContent = "";
    this.textWrites = 0;
  }

  get textContent() {
    return this._textContent;
  }

  set textContent(value) {
    this._textContent = value;
    this.textWrites += 1;
  }

  append(...items) {
    items.forEach((item) => { item.parentElement = this; item.isConnected = true; });
    this.children.push(...items);
  }
  addEventListener() {}
  removeEventListener() {}
  setAttribute() {}
  getContext() { return { drawImage() {} }; }
  toDataURL() { return "data:image/jpeg;base64,AA=="; }
  querySelectorAll() { return []; }
  replaceChildren(...items) { this.children = items; }
}

const video = {
  currentTime: 5,
  duration: 120,
  videoWidth: 1920,
  videoHeight: 1080,
  readyState: 4,
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 960, height: 540, bottom: 540 };
  },
  addEventListener() {},
  removeEventListener() {},
};

let fakeNow = 1000;
const context = {
  console,
  JSON,
  Math,
  Number,
  Date,
  Promise,
  performance: { now: () => fakeNow },
  setTimeout,
  clearTimeout,
  document: {
    createElement() { return new FakeElement(); },
    documentElement: new FakeElement(),
    fullscreenElement: null,
    addEventListener() {},
    querySelector(selector) { return selector === "video" ? video : null; },
  },
  window: {
    innerHeight: 540,
    addEventListener() {},
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout,
    clearTimeout,
  },
  chrome: {
    runtime: {
      lastError: null,
      sendMessage(_message, callback) {
        callback({ ok: true, data: { status: "live_mode" } });
      },
    },
  },
};
context.globalThis = context;

const source = fs.readFileSync("extension/content.js", "utf8");
const exportsForTest = `
globalThis.overlayTest = {
  overlay,
  showGroups,
  retainOrExpireOverlay,
  handleSeek,
  enableForTest() { enabled = true; },
};`;
vm.runInNewContext(source + exportsForTest, context);

const api = context.overlayTest;
const group = {
  generation: 1,
  group_id: 7,
  track_ids: [8],
  start: 4,
  end: 6,
  translated_text: "번역",
};

assert.strictEqual(api.showGroups([{ ...group, start: 0, end: 0.5 }], 5), false);
assert.strictEqual(api.overlay.hidden, true, "stale groups must not be shown");
assert.strictEqual(api.showGroups([{ ...group, start: 8, end: 9 }], 5), false);
assert.strictEqual(api.overlay.hidden, true, "future groups must not be shown");

const delayedGroup = {
  ...group,
  group_id: 6,
  track_ids: [6],
  start: 1,
  end: 2,
  translated_text: "늦게 도착한 번역",
};
assert.strictEqual(api.showGroups([delayedGroup], 5), true);
assert.strictEqual(api.overlay.hidden, false, "a delayed result must be shown once");
fakeNow += 1900;
assert.strictEqual(api.showGroups([delayedGroup], 5), false);
api.retainOrExpireOverlay(5);
assert.strictEqual(api.overlay.hidden, true, "a delayed result must not linger");
assert.strictEqual(api.showGroups([delayedGroup], 5), false, "an expired delayed result must not reappear");

assert.strictEqual(api.showGroups([group], 5), true);
assert.strictEqual(api.overlay.hidden, false);
const writesAfterReady = api.overlay.textWrites;
for (let index = 0; index < 10; index += 1) {
  api.showGroups([group], 5);
}
assert.strictEqual(api.overlay.textWrites, writesAfterReady);

api.retainOrExpireOverlay(6.5);
assert.strictEqual(api.overlay.hidden, false);
api.retainOrExpireOverlay(8);
assert.strictEqual(api.overlay.hidden, true);

const newerGroup = {
  ...group,
  group_id: 8,
  track_ids: [9],
  start: 5,
  end: 7,
  translated_text: "새 번역",
};
assert.strictEqual(api.showGroups([group, newerGroup], 5.5), true);
assert.strictEqual(api.overlay.textContent, "새 번역", "the newest active group must win");

api.showGroups([group], 5);
api.enableForTest();
api.handleSeek();
assert.strictEqual(api.overlay.hidden, true);

console.log("overlay state tests passed");
