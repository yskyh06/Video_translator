export type ProperNounKind = "place" | "route" | "service" | "vehicle" | "organization" | "other";

export interface ProperNounEntity {
  text: string;
  kind: ProperNounKind;
}

export interface ProtectedTranslationResult {
  text: string;
  protectedSource: string;
  mappings: Array<{ source: string; target: string }>;
  elapsedMs: number;
}

export interface ProperNounMapping {
  source: string;
  target: string;
}

export const PROPER_NOUN_NANO_OPTIONS: LanguageModelOptions = {
  expectedInputs: [{ type: "text", languages: ["ja"] }],
  expectedOutputs: [{ type: "text", languages: ["ja"] }],
  initialPrompts: [{
    role: "system",
    content: [
      "あなたは日本語字幕から固有名詞を抽出する検査器です。翻訳や言い換えはしません。",
      "地名、路線名、列車・車両名、サービス名、組織名だけを抽出してください。",
      "textには入力文に実際に存在する連続した文字列を一字も変更せず返してください。",
      "一般名詞、時刻、数量、文全体、推測した名前は返さないでください。"
    ].join("\n")
  }]
};

const ENTITY_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    entities: {
      type: "array",
      minItems: 0,
      maxItems: 8,
      items: {
        type: "object",
        properties: {
          text: { type: "string", minLength: 2, maxLength: 80 },
          kind: { enum: ["place", "route", "service", "vehicle", "organization", "other"] }
        },
        required: ["text", "kind"],
        additionalProperties: false
      }
    }
  },
  required: ["entities"],
  additionalProperties: false
};

const ENTITY_KINDS = new Set<ProperNounKind>(["place", "route", "service", "vehicle", "organization", "other"]);

const GENERIC_ENTITY_PATTERN = /^(?:\d+(?:駅|両|号車|分|時|回|本)|駅|列車|車両|座席|指定席|新幹線|本線)$/u;

export function safeProperNouns(source: string, entities: ProperNounEntity[]): ProperNounEntity[] {
  const unique = new Map<string, ProperNounEntity>();
  for (const entity of entities) {
    const text = entity.text.trim();
    if (text.length < 2 || !source.includes(text) || GENERIC_ENTITY_PATTERN.test(text)) continue;
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    unique.set(text, { text, kind: entity.kind });
  }
  return [...unique.values()];
}

export async function extractProperNouns(session: LanguageModelSession, source: string): Promise<ProperNounEntity[]> {
  const isolated = await session.clone();
  try {
    const response = await isolated.prompt(`次の字幕から固有名詞だけを抽出してください。\n\n${source}`, {
      responseConstraint: ENTITY_SCHEMA
    });
    const parsed = JSON.parse(response) as { entities?: Array<{ text?: unknown; kind?: unknown }> };
    if (!Array.isArray(parsed.entities)) throw new Error("Gemini Nano 고유명사 결과에 entities 배열이 없습니다.");
    const unique = new Map<string, ProperNounEntity>();
    for (const candidate of parsed.entities) {
      const text = typeof candidate.text === "string" ? candidate.text.trim() : "";
      const kind = candidate.kind as ProperNounKind;
      if (!text || !ENTITY_KINDS.has(kind)) throw new Error("Gemini Nano가 유효하지 않은 고유명사 항목을 반환했습니다.");
      if (!source.includes(text)) throw new Error(`Gemini Nano가 원문에 없는 고유명사를 반환했습니다: ${text}`);
      unique.set(`${kind}:${text}`, { text, kind });
    }
    return safeProperNouns(source, [...unique.values()]);
  } finally {
    isolated.destroy?.();
  }
}

function nonOverlappingEntities(source: string, entities: ProperNounEntity[]): ProperNounEntity[] {
  const sorted = [...entities]
    .filter((entity) => source.includes(entity.text))
    .sort((left, right) => right.text.length - left.text.length);
  const accepted: ProperNounEntity[] = [];
  const occupied: Array<{ start: number; end: number }> = [];
  for (const entity of sorted) {
    const start = source.indexOf(entity.text);
    const end = start + entity.text.length;
    if (occupied.some((range) => start < range.end && end > range.start)) continue;
    occupied.push({ start, end });
    accepted.push(entity);
  }
  return accepted.sort((left, right) => source.indexOf(left.text) - source.indexOf(right.text));
}

function stripEntityPunctuation(text: string): string {
  return text.trim().replace(/[。.!！?？]+$/u, "").trim();
}

export async function translateWithProtectedProperNouns(
  source: string,
  entities: ProperNounEntity[],
  translate: (text: string) => Promise<string>
): Promise<ProtectedTranslationResult> {
  const selected = nonOverlappingEntities(source, entities);
  if (selected.length === 0) throw new Error("보호할 고유명사가 없습니다.");

  const startedAt = performance.now();
  let protectedSource = source;
  const markers: Array<{ marker: string; source: string; target: string }> = [];
  for (const [index, entity] of selected.entries()) {
    const marker = `ZXQPN${index}ZXQ`;
    const target = stripEntityPunctuation(await translate(entity.text));
    if (!target) throw new Error(`고유명사 개별 번역 결과가 비어 있습니다: ${entity.text}`);
    protectedSource = protectedSource.replace(entity.text, marker);
    markers.push({ marker, source: entity.text, target });
  }

  let text = await translate(protectedSource);
  for (const mapping of markers) {
    const matches = text.split(mapping.marker).length - 1;
    if (matches !== 1) throw new Error(`번역기가 보호 표식을 보존하지 않았습니다: ${mapping.marker}`);
    text = text.replace(mapping.marker, mapping.target);
  }
  return {
    text: text.trim(),
    protectedSource,
    mappings: markers.map(({ source: original, target }) => ({ source: original, target })),
    elapsedMs: performance.now() - startedAt
  };
}

export async function translateWithProperNounMappings(
  source: string,
  mappings: ProperNounMapping[],
  translate: (text: string) => Promise<string>
): Promise<ProtectedTranslationResult> {
  const entities = mappings.map((mapping) => ({ text: mapping.source, kind: "other" as const }));
  const selected = nonOverlappingEntities(source, entities);
  if (selected.length === 0) throw new Error("현재 문장에 적용할 고유명사가 없습니다.");
  const selectedMappings = selected.map((entity) => {
    const mapping = mappings.find((candidate) => candidate.source === entity.text);
    if (!mapping?.target.trim()) throw new Error(`고유명사 번역이 비어 있습니다: ${entity.text}`);
    return { source: entity.text, target: mapping.target.trim() };
  });

  const startedAt = performance.now();
  let protectedSource = source;
  const markers = selectedMappings.map((mapping, index) => ({ ...mapping, marker: `ZXQPN${index}ZXQ` }));
  for (const mapping of markers) protectedSource = protectedSource.replace(mapping.source, mapping.marker);
  let text = await translate(protectedSource);
  for (const mapping of markers) {
    const matches = text.split(mapping.marker).length - 1;
    if (matches !== 1) throw new Error(`번역기가 보호 표식을 보존하지 않았습니다: ${mapping.marker}`);
    text = text.replace(mapping.marker, mapping.target);
  }
  return {
    text: text.trim(),
    protectedSource,
    mappings: selectedMappings,
    elapsedMs: performance.now() - startedAt
  };
}
