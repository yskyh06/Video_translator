const API_BASE = "http://127.0.0.1:8765";
const FRAME_FETCH_TIMEOUT_MS = 12000;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "local-translation-request") {
    return false;
  }

  const options = message.options || {};
  const controller = new AbortController();
  const timeoutId = message.path === "/frame"
    ? setTimeout(() => controller.abort(), FRAME_FETCH_TIMEOUT_MS)
    : null;
  fetch(`${API_BASE}${message.path}`, { ...options, signal: controller.signal })
    .then(async (response) => {
      try {
        const data = await response.json();
        sendResponse({
          ok: response.ok,
          status: response.status,
          errorType: response.ok ? null : "api",
          data,
        });
      } catch (error) {
        sendResponse({
          ok: false,
          status: response.status,
          errorType: "response",
          error: String(error),
        });
      }
    })
    .catch((error) => {
      sendResponse({
        ok: false,
        status: 0,
        errorType: error?.name === "AbortError" ? "timeout" : "network",
        error: String(error),
      });
    })
    .finally(() => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    });
  return true;
});
