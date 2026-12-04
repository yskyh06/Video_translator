import {
  extractProperNouns,
  PROPER_NOUN_NANO_OPTIONS,
  translateWithProtectedProperNouns,
  type ProperNounEntity
} from "./proper-noun-protection";

const CASES: Array<{
  category: string;
  source: string;
  check: string;
  expectedEntities: ProperNounEntity[];
}> = [
  {
    category: "노선·차량",
    source: "西九州新幹線N700S指定席車両には各座席にコンセントがある",
    check: "서큐슈 신칸센 / N700S",
    expectedEntities: [
      { text: "西九州新幹線", kind: "route" },
      { text: "N700S", kind: "vehicle" }
    ]
  },
  {
    category: "열차·노선·지명",
    source: "ラッピングトレイン使用の臨時快速「くまモンアドベンチャー号」を豊肥本線（熊本～宮地）で平日に1往復運転している",
    check: "쿠마몬 어드벤처호 / 호히 본선 / 구마모토 / 미야지",
    expectedEntities: [
      { text: "くまモンアドベンチャー号", kind: "service" },
      { text: "豊肥本線", kind: "route" },
      { text: "熊本", kind: "place" },
      { text: "宮地", kind: "place" }
    ]
  },
  {
    category: "열차명",
    source: "乗車口はあずさと書かれた紫色の札のところでお待ちください",
    check: "아즈사",
    expectedEntities: [{ text: "あずさ", kind: "service" }]
  },
  {
    category: "서비스명",
    source: "列車の到着時刻や運行情報はJRおでかけネットまたはJR西日本アプリWESTERからご確認いただけます",
    check: "JR 오데카케넷 / WESTER",
    expectedEntities: [
      { text: "JRおでかけネット", kind: "service" },
      { text: "JR西日本アプリWESTER", kind: "service" }
    ]
  },
  {
    category: "역명",
    source: "二俣川まで「5駅」",
    check: "후타마타가와 / 5개 역",
    expectedEntities: [{ text: "二俣川", kind: "place" }]
  }
];

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`고유명사 검증 요소를 찾을 수 없습니다: ${id}`);
  return element as T;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function installProperNounProbe(
  log: (message: string, data?: unknown) => void,
  translate: (text: string) => Promise<string>
): { setTranslatorReady: (ready: boolean) => void } {
  const prepareButton = required<HTMLButtonElement>("pn-prepare-nano");
  const releaseButton = required<HTMLButtonElement>("pn-release-nano");
  const runButton = required<HTMLButtonElement>("pn-run-benchmark");
  const status = required("pn-status");
  const summary = required("pn-summary");
  const body = required<HTMLTableSectionElement>("pn-benchmark-body");
  let session: LanguageModelSession | null = null;
  let translatorReady = false;
  let busy = false;

  const refreshButtons = () => {
    prepareButton.disabled = busy || Boolean(session);
    releaseButton.disabled = busy || !session;
    runButton.disabled = busy || !session || !translatorReady;
  };

  prepareButton.addEventListener("click", () => void (async () => {
    busy = true;
    refreshButtons();
    status.textContent = "Gemini Nano 고유명사 탐지기 지원 여부 확인 중…";
    try {
      if (!("LanguageModel" in globalThis)) throw new Error("이 Chrome에서는 Prompt API를 사용할 수 없습니다.");
      const availability = await LanguageModel.availability(PROPER_NOUN_NANO_OPTIONS);
      if (availability === "unavailable") throw new Error("이 기기에서는 일본어 Gemini Nano를 사용할 수 없습니다.");
      status.textContent = availability === "available" ? "고유명사 탐지기 생성 중…" : "Gemini Nano 다운로드 중…";
      session = await LanguageModel.create({
        ...PROPER_NOUN_NANO_OPTIONS,
        monitor(monitor) {
          monitor.addEventListener("downloadprogress", (event) => {
            const loaded = "loaded" in event && typeof event.loaded === "number" ? event.loaded : 0;
            status.textContent = `Gemini Nano 다운로드 ${Math.round(loaded * 100)}%`;
          });
        }
      });
      status.textContent = "Gemini Nano 고유명사 탐지기 준비 완료";
      log("고유명사 탐지기 초기화 성공", { availability });
    } catch (error) {
      session = null;
      status.textContent = `준비 실패: ${errorText(error)}`;
      log("고유명사 탐지기 초기화 실패", { message: errorText(error) });
    } finally {
      busy = false;
      refreshButtons();
    }
  })());

  releaseButton.addEventListener("click", () => {
    session?.destroy?.();
    session = null;
    status.textContent = "Gemini Nano 세션을 메모리에서 해제했습니다.";
    refreshButtons();
  });

  runButton.addEventListener("click", () => void (async () => {
    if (!session || !translatorReady) return;
    busy = true;
    refreshButtons();
    body.replaceChildren();
    summary.textContent = "측정 중…";
    let nanoSuccesses = 0;
    let protectionSuccesses = 0;
    const startedAt = performance.now();
    try {
      for (const [index, testCase] of CASES.entries()) {
        status.textContent = `${index + 1}/${CASES.length} 처리 중 — ${testCase.category}`;
        const row = document.createElement("tr");
        const cells = Array.from({ length: 8 }, () => document.createElement("td"));
        cells[0]!.textContent = String(index + 1);
        cells[1]!.textContent = testCase.category;
        cells[2]!.textContent = testCase.source;
        cells[3]!.textContent = testCase.check;
        row.append(...cells);
        body.append(row);

        try {
          cells[4]!.textContent = await translate(testCase.source);
        } catch (error) {
          cells[4]!.textContent = `실패: ${errorText(error)}`;
        }

        try {
          const protectedResult = await translateWithProtectedProperNouns(testCase.source, testCase.expectedEntities, translate);
          cells[5]!.textContent = `${protectedResult.text}\n\n${protectedResult.mappings.map((item) => `${item.source} → ${item.target}`).join("\n")}`;
          protectionSuccesses += 1;
        } catch (error) {
          cells[5]!.textContent = `보호 실패: ${errorText(error)}`;
        }

        try {
          const extractionStartedAt = performance.now();
          const extracted = await extractProperNouns(session, testCase.source);
          cells[6]!.textContent = extracted.length > 0
            ? `${extracted.map((item) => `${item.text} (${item.kind})`).join("\n")}\n${Math.round(performance.now() - extractionStartedAt).toLocaleString("ko-KR")} ms`
            : "추출 결과 없음";
          const protectedResult = await translateWithProtectedProperNouns(testCase.source, extracted, translate);
          cells[7]!.textContent = `${protectedResult.text}\n\n${protectedResult.mappings.map((item) => `${item.source} → ${item.target}`).join("\n")}`;
          nanoSuccesses += 1;
        } catch (error) {
          cells[7]!.textContent = `Nano 보호 실패: ${errorText(error)}`;
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const elapsedMs = performance.now() - startedAt;
      summary.textContent = `완료 ${CASES.length}개 · 기준 보호 성공 ${protectionSuccesses}/${CASES.length} · Nano 자동 보호 성공 ${nanoSuccesses}/${CASES.length} · 총 ${Math.round(elapsedMs).toLocaleString("ko-KR")} ms`;
      status.textContent = "비교 시험 완료 — 고유명사와 문장 품질을 함께 확인해 주세요.";
      log("자동 고유명사 보호 비교 완료", { caseCount: CASES.length, protectionSuccesses, nanoSuccesses, elapsedMs });
    } finally {
      busy = false;
      refreshButtons();
    }
  })());

  refreshButtons();
  return {
    setTranslatorReady(ready: boolean) {
      translatorReady = ready;
      refreshButtons();
    }
  };
}
