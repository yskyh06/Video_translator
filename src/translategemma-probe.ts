import {
  deleteTranslateGemmaCache,
  TranslateGemma,
  TRANSLATEGEMMA_EXPECTED_DOWNLOAD_BYTES,
  TRANSLATEGEMMA_MODEL_ID
} from "./translategemma";

let generator: TranslateGemma | null = null;
let initializationStartedAt = 0;

const BENCHMARK_CASES = [
  { category: "철도 승차권", source: "この列車には乗車券の他に特急券が必要です", check: "승차권 / 특급권" },
  { category: "승차 위치", source: "乗車口はあずさと書かれた紫色の札のところでお待ちください", check: "아즈사 / 보라색 표지" },
  { category: "서비스 고유명사", source: "列車の到着時刻や運行情報はJRおでかけネットまたはJR西日本アプリWESTERからご確認いただけます", check: "JR 오데카케넷 / WESTER" },
  { category: "열차명", source: "今回乗車する瀬戸・出雲の単独運転の寝台特急は列車発車案内に表示がない", check: "세토·이즈모 / 침대특급" },
  { category: "설명문", source: "普段なら瀬戸と出雲が交互表示だが単独運転なので瀬戸のみ表示", check: "세토와 이즈모 / 단독 운행" },
  { category: "수량·시간", source: "2004年までは、1時間に1本ほど沼津ゆきが走っていたらしい", check: "2004년 / 시간당 1편 / 누마즈" },
  { category: "임시열차", source: "臨時列車扱いだからか駅案内放送で列車名は対応していない", check: "임시열차 / 역 안내방송" },
  { category: "짧은 문장", source: "この列車は2両です", check: "2량" },
  { category: "시간표", source: "07:47発 各駅停車 新宿三丁目ゆき", check: "07:47 / 각역정차 / 신주쿠산초메" },
  { category: "역 수", source: "二俣川まで「5駅」", check: "후타마타가와 / 5개 역" }
] as const;

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`TranslateGemma 검증 요소를 찾을 수 없습니다: ${id}`);
  return element as T;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

async function translateWithGemma(text: string): Promise<{ text: string; elapsedMs: number }> {
  if (!generator) throw new Error("TranslateGemma 모델을 먼저 초기화해 주세요.");
  return generator.translate(text, "ko");
}

export function installTranslateGemmaProbe(
  log: (message: string, data?: unknown) => void,
  translateWithChrome: (text: string) => Promise<{ text: string; elapsedMs: number }>
): { setChromeTranslatorReady: (ready: boolean) => void } {
  const initializeButton = required<HTMLButtonElement>("tg-initialize");
  const translateButton = required<HTMLButtonElement>("tg-translate");
  const unloadButton = required<HTMLButtonElement>("tg-unload");
  const clearButton = required<HTMLButtonElement>("tg-clear-cache");
  const input = required<HTMLTextAreaElement>("tg-input");
  const output = required("tg-output");
  const status = required("tg-status");
  const progress = required<HTMLProgressElement>("tg-progress");
  const initializationTime = required("tg-initialization-time");
  const translationTime = required("tg-translation-time");
  const benchmarkButton = required<HTMLButtonElement>("tg-run-benchmark");
  const benchmarkStatus = required("tg-benchmark-status");
  const benchmarkBody = required<HTMLTableSectionElement>("tg-benchmark-body");
  const benchmarkSummary = required("tg-benchmark-summary");
  let chromeTranslatorReady = false;
  let busy = false;

  const setBusy = (nextBusy: boolean) => {
    busy = nextBusy;
    initializeButton.disabled = busy || Boolean(generator);
    translateButton.disabled = busy || !generator;
    unloadButton.disabled = busy || !generator;
    clearButton.disabled = busy || Boolean(generator);
    benchmarkButton.disabled = busy || !generator || !chromeTranslatorReady;
    input.disabled = busy;
  };

  initializeButton.addEventListener("click", () => void (async () => {
    setBusy(true);
    progress.hidden = false;
    progress.removeAttribute("value");
    status.textContent = `Transformers.js 준비 중… (예상 다운로드 ${formatBytes(TRANSLATEGEMMA_EXPECTED_DOWNLOAD_BYTES)})`;
    initializationStartedAt = performance.now();
    try {
      generator = await TranslateGemma.create(({ percent }) => {
        progress.value = percent;
        status.textContent = `모델 다운로드 및 초기화 ${percent.toFixed(1)}%`;
      });
      const elapsedMs = performance.now() - initializationStartedAt;
      initializationTime.textContent = `${Math.round(elapsedMs).toLocaleString("ko-KR")} ms`;
      status.textContent = "TranslateGemma 4B q4 WebGPU 준비 완료";
      progress.value = 100;
      await chrome.storage.local.set({
        translateGemmaPreparedStatus: "ready",
        translateGemmaPreparedAt: Date.now()
      });
      log("TranslateGemma 초기화 성공", {
        model: TRANSLATEGEMMA_MODEL_ID,
        dtype: "q4",
        device: "webgpu",
        elapsedMs
      });
    } catch (error) {
      generator = null;
      status.textContent = `초기화 실패: ${errorText(error)}`;
      log("TranslateGemma 초기화 실패", { message: errorText(error) });
    } finally {
      progress.hidden = true;
      setBusy(false);
    }
  })());

  translateButton.addEventListener("click", () => void (async () => {
    const text = input.value.trim();
    if (!generator || !text) return;
    setBusy(true);
    status.textContent = "TranslateGemma 번역 중…";
    try {
      const result = await translateWithGemma(text);
      output.textContent = result.text;
      translationTime.textContent = `${Math.round(result.elapsedMs).toLocaleString("ko-KR")} ms`;
      status.textContent = "TranslateGemma 번역 완료";
      log("TranslateGemma 번역 성공", { elapsedMs: result.elapsedMs, sourceLength: [...text].length });
    } catch (error) {
      status.textContent = `번역 실패: ${errorText(error)}`;
      output.textContent = errorText(error);
      log("TranslateGemma 번역 실패", { message: errorText(error) });
    } finally {
      setBusy(false);
    }
  })());

  benchmarkButton.addEventListener("click", () => void (async () => {
    if (!generator || !chromeTranslatorReady) return;
    setBusy(true);
    benchmarkBody.replaceChildren();
    benchmarkSummary.textContent = "측정 중…";
    const chromeTimes: number[] = [];
    const gemmaTimes: number[] = [];
    let completed = 0;
    try {
      for (const [index, testCase] of BENCHMARK_CASES.entries()) {
        benchmarkStatus.textContent = `${index + 1}/${BENCHMARK_CASES.length} 번역 중 — ${testCase.category}`;
        const row = document.createElement("tr");
        const cells = Array.from({ length: 7 }, () => document.createElement("td"));
        cells[0]!.textContent = String(index + 1);
        cells[1]!.textContent = testCase.category;
        cells[2]!.textContent = testCase.source;
        cells[3]!.textContent = testCase.check;
        row.append(...cells);
        benchmarkBody.append(row);

        try {
          const chromeResult = await translateWithChrome(testCase.source);
          cells[4]!.textContent = chromeResult.text;
          cells[5]!.textContent = `${Math.round(chromeResult.elapsedMs).toLocaleString("ko-KR")} ms`;
          chromeTimes.push(chromeResult.elapsedMs);
        } catch (error) {
          cells[4]!.textContent = `실패: ${errorText(error)}`;
          cells[5]!.textContent = "-";
        }

        try {
          const gemmaResult = await translateWithGemma(testCase.source);
          cells[6]!.textContent = `${gemmaResult.text}\n(${Math.round(gemmaResult.elapsedMs).toLocaleString("ko-KR")} ms)`;
          gemmaTimes.push(gemmaResult.elapsedMs);
        } catch (error) {
          cells[6]!.textContent = `실패: ${errorText(error)}`;
        }
        completed += 1;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const average = (values: number[]) => values.length > 0
        ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
        : 0;
      benchmarkSummary.textContent = `완료 ${completed}/${BENCHMARK_CASES.length} · Translation API 평균 ${average(chromeTimes).toLocaleString("ko-KR")} ms · TranslateGemma 평균 ${average(gemmaTimes).toLocaleString("ko-KR")} ms`;
      benchmarkStatus.textContent = "비교 시험 완료 — 결과의 용어와 문맥을 직접 비교해 주세요.";
      log("번역 엔진 비교 시험 완료", {
        caseCount: completed,
        chromeAverageMs: average(chromeTimes),
        translateGemmaAverageMs: average(gemmaTimes)
      });
    } finally {
      setBusy(false);
    }
  })());

  unloadButton.addEventListener("click", () => void (async () => {
    setBusy(true);
    try {
      await generator?.dispose();
      generator = null;
      status.textContent = "모델을 GPU 메모리에서 해제했습니다. 다운로드 캐시는 유지됩니다.";
      log("TranslateGemma GPU 메모리 해제");
    } finally {
      setBusy(false);
    }
  })());

  clearButton.addEventListener("click", () => void (async () => {
    if (!confirm("TranslateGemma 다운로드 캐시만 삭제합니다. 다시 사용하려면 약 3.1GB를 재다운로드해야 합니다. 계속할까요?")) return;
    setBusy(true);
    try {
      const deleted = await deleteTranslateGemmaCache();
      await chrome.storage.local.set({
        translateGemmaPreparedStatus: "not-ready",
        translationEngine: "translator"
      });
      status.textContent = deleted > 0
        ? `TranslateGemma 캐시 ${deleted}개 항목을 삭제했습니다.`
        : "삭제할 TranslateGemma 캐시를 찾지 못했습니다.";
      log("TranslateGemma 캐시 삭제", { deletedEntries: deleted });
    } catch (error) {
      status.textContent = `캐시 삭제 실패: ${errorText(error)}`;
      log("TranslateGemma 캐시 삭제 실패", { message: errorText(error) });
    } finally {
      setBusy(false);
    }
  })());

  return {
    setChromeTranslatorReady(ready: boolean) {
      chromeTranslatorReady = ready;
      benchmarkStatus.textContent = ready
        ? "두 번역기를 준비하면 10개 문장 비교 시험을 실행할 수 있습니다."
        : "먼저 위의 Translation API 번역기를 준비해 주세요.";
      setBusy(busy);
    }
  };
}
