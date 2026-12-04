export type SubtitlePoint = readonly [number, number];

export interface SubtitleOcrLine {
  text: string;
  poly: readonly SubtitlePoint[];
  score?: number;
}

export type SubtitleUnitKind = "sentence" | "list" | "schedule";

export interface SubtitleUnit {
  kind: SubtitleUnitKind;
  text: string;
  sourceLines: string[];
}

export interface SubtitleAnchor {
  centerX: number;
  centerY: number;
  height: number;
}

export interface SubtitleBlockSelection {
  lines: SubtitleOcrLine[];
  anchor: SubtitleAnchor;
  score: number;
  anchorMatched: boolean;
  candidateCount: number;
}

interface LineGeometry {
  line: SubtitleOcrLine;
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

const TERMINAL_PUNCTUATION = /[。！？!?]$/u;
const COMPLETE_ENDING = /(?:です|ます|でした|ました|ません|でしょう|ください|いただけます|できます|あります|います|なります|します|しました|している|される|となる|になる|である|だった|いない|ではない|なかった)$/u;
const CONTINUATION_ENDING = /(?:は|が|を|に|へ|と|で|も|の|や|から|まで|より|または|および|及び)$/u;
const CONTINUATION_START = /^(?:または|又は|および|及び|そして|しかし|ただし|なお|そのため|ので|から|が|を|に|へ|と|で|も)/u;
const LIST_START = /^(?:[・●○■□◆◇▶▷►→←※]|[-–—]\s|\d+[.)、])/u;
const SCHEDULE_MARKER = /(?:\d{1,2}[:：]\d{2}|\d{1,2}時\d{1,2}分|\d{1,2}時(?:発|着)|\d{1,2}分(?:発|着))/u;

function geometry(line: SubtitleOcrLine): LineGeometry {
  const points = line.poly.length > 0 ? line.poly : [[0, 0] as const];
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  return {
    line,
    left,
    right,
    top,
    bottom,
    width,
    height,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2
  };
}

function isSchedule(text: string): boolean {
  return SCHEDULE_MARKER.test(text);
}

function isList(text: string): boolean {
  return LIST_START.test(text);
}

function horizontalGap(a: LineGeometry, b: LineGeometry): number {
  if (a.right < b.left) return b.left - a.right;
  if (b.right < a.left) return a.left - b.right;
  return 0;
}

function belongsToSameBlock(a: LineGeometry, b: LineGeometry): boolean {
  const averageHeight = (a.height + b.height) / 2;
  const heightRatio = Math.min(a.height, b.height) / Math.max(a.height, b.height);
  if (heightRatio < 0.45) return false;

  const sameRow = Math.abs(a.centerY - b.centerY) <= averageHeight * 0.7;
  if (sameRow) return horizontalGap(a, b) <= averageHeight * 1.5;

  const upper = a.centerY < b.centerY ? a : b;
  const lower = upper === a ? b : a;
  const verticalGap = lower.top - upper.bottom;
  const overlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const overlapRatio = overlap / Math.min(a.width, b.width);
  const centerDifference = Math.abs(a.centerX - b.centerX);
  return verticalGap <= averageHeight * 2
    && (overlapRatio >= 0.2 || centerDifference <= Math.max(a.width, b.width) * 0.25);
}

function blockBounds(block: readonly LineGeometry[]): {
  left: number;
  right: number;
  top: number;
  bottom: number;
} {
  return {
    left: Math.min(...block.map((item) => item.left)),
    right: Math.max(...block.map((item) => item.right)),
    top: Math.min(...block.map((item) => item.top)),
    bottom: Math.max(...block.map((item) => item.bottom))
  };
}

function scoreBlock(
  block: readonly LineGeometry[],
  imageWidth: number,
  imageHeight: number,
  preferredAnchor?: SubtitleAnchor
): { score: number; anchor: SubtitleAnchor } {
  const bounds = blockBounds(block);
  const centerX = ((bounds.left + bounds.right) / 2) / imageWidth;
  const centerY = ((bounds.top + bounds.bottom) / 2) / imageHeight;
  const height = (bounds.bottom - bounds.top) / imageHeight;
  const widthRatio = (bounds.right - bounds.left) / imageWidth;
  const characterCount = block.reduce((sum, item) => sum + [...item.line.text].length, 0);
  const averageConfidence = block.reduce((sum, item) => sum + (item.line.score ?? 0.75), 0) / block.length;
  const hasKana = block.some((item) => /[\u3040-\u30ff]/u.test(item.line.text));
  const centerScore = Math.max(0, 1 - Math.abs(centerX - 0.5) * 2);
  const widthScore = Math.min(1, widthRatio / 0.65);
  const lengthScore = Math.min(1, characterCount / 32);
  const lineCountScore = block.length <= 3 ? 1 : Math.max(0, 1 - (block.length - 3) * 0.3);

  let score = centerScore * 2.5
    + widthScore * 2
    + centerY * 1.5
    + lengthScore * 1.5
    + lineCountScore
    + averageConfidence
    + (hasKana ? 0.5 : 0);

  if (preferredAnchor) {
    const distance = Math.hypot(centerX - preferredAnchor.centerX, centerY - preferredAnchor.centerY);
    const heightDifference = Math.abs(height - preferredAnchor.height);
    score += Math.max(0, 1 - distance * 3) * 2.5;
    score += Math.max(0, 1 - heightDifference * 8);
  }

  return { score, anchor: { centerX, centerY, height } };
}

export function selectSubtitleBlock(
  lines: readonly SubtitleOcrLine[],
  image: { width: number; height: number },
  preferredAnchor?: SubtitleAnchor
): SubtitleBlockSelection | null {
  const geometries = lines.map(geometry).filter(({ line }) => line.text.trim().length > 0);
  if (geometries.length === 0) return null;

  const blocks: LineGeometry[][] = [];
  const remaining = new Set(geometries);
  while (remaining.size > 0) {
    const first = remaining.values().next().value as LineGeometry;
    const block: LineGeometry[] = [];
    const queue = [first];
    remaining.delete(first);
    while (queue.length > 0) {
      const current = queue.shift()!;
      block.push(current);
      for (const candidate of [...remaining]) {
        if (!belongsToSameBlock(current, candidate)) continue;
        remaining.delete(candidate);
        queue.push(candidate);
      }
    }
    blocks.push(block);
  }

  const imageWidth = Math.max(1, image.width);
  const imageHeight = Math.max(1, image.height);
  const scored = blocks
    .map((block) => ({ block, ...scoreBlock(block, imageWidth, imageHeight, preferredAnchor) }))
    .sort((a, b) => b.score - a.score);
  const nearAnchor = preferredAnchor
    ? scored.filter(({ anchor }) => {
        const horizontalDistance = Math.abs(anchor.centerX - preferredAnchor.centerX);
        const verticalDistance = Math.abs(anchor.centerY - preferredAnchor.centerY);
        const maximumVerticalDistance = Math.max(0.16, preferredAnchor.height * 2.5);
        const maximumHeightDifference = Math.max(0.16, preferredAnchor.height * 2);
        return horizontalDistance <= 0.3
          && verticalDistance <= maximumVerticalDistance
          && Math.abs(anchor.height - preferredAnchor.height) <= maximumHeightDifference;
      })
    : [];
  const candidates = nearAnchor.length > 0 ? nearAnchor : scored;
  const anchorMatched = Boolean(preferredAnchor && nearAnchor.length > 0);

  return candidates
    .map(({ block, score, anchor }) => ({
      lines: block.map((item) => item.line),
      score,
      anchor,
      anchorMatched,
      candidateCount: scored.length
    }))[0] ?? null;
}

function geometryAllowsJoin(previous: LineGeometry, next: LineGeometry): boolean {
  const averageHeight = (previous.height + next.height) / 2;
  const heightRatio = Math.min(previous.height, next.height) / Math.max(previous.height, next.height);
  const verticalCenterGap = next.centerY - previous.centerY;
  const verticalGap = next.top - previous.bottom;
  const overlap = Math.max(0, Math.min(previous.right, next.right) - Math.max(previous.left, next.left));
  const overlapRatio = overlap / Math.min(previous.width, next.width);
  const centerDifference = Math.abs(previous.centerX - next.centerX);

  if (verticalCenterGap < averageHeight * 0.65) return false;
  if (verticalGap > averageHeight * 1.6) return false;
  if (heightRatio < 0.55) return false;
  return overlapRatio >= 0.4 || centerDifference <= Math.max(previous.width, next.width) * 0.2;
}

function shouldJoin(previous: LineGeometry, next: LineGeometry): boolean {
  const previousText = previous.line.text.trim();
  const nextText = next.line.text.trim();
  if (!previousText || !nextText || !geometryAllowsJoin(previous, next)) return false;
  if (isList(previousText) || isList(nextText) || isSchedule(previousText) || isSchedule(nextText)) return false;
  if (TERMINAL_PUNCTUATION.test(previousText)) return false;
  if (CONTINUATION_START.test(nextText)) return true;
  if (COMPLETE_ENDING.test(previousText)) return false;
  if (CONTINUATION_ENDING.test(previousText)) return true;
  return true;
}

function joinText(previous: string, next: string): string {
  const needsSpace = /[A-Za-z0-9]$/u.test(previous) && /^[A-Za-z0-9]/u.test(next);
  return `${previous}${needsSpace ? " " : ""}${next}`;
}

function unitKind(lines: string[]): SubtitleUnitKind {
  if (lines.some(isSchedule)) return "schedule";
  if (lines.some(isList)) return "list";
  return "sentence";
}

export function isNumericOnlyOcrNoise(text: string): boolean {
  const compact = text.normalize("NFKC").replace(/\s+/gu, "").trim();
  return /^\p{N}{2,}$/u.test(compact);
}

export function reconstructSubtitleUnits(lines: readonly SubtitleOcrLine[]): SubtitleUnit[] {
  const ordered = lines
    .map(geometry)
    .filter(({ line }) => line.text.trim().length > 0 && !isNumericOnlyOcrNoise(line.text))
    .sort((a, b) => a.centerY - b.centerY || a.left - b.left);
  const units: SubtitleUnit[] = [];

  for (let index = 0; index < ordered.length; index += 1) {
    const current = ordered[index]!;
    const previousGeometry = ordered[index - 1];
    const active = units.at(-1);
    if (active && previousGeometry && shouldJoin(previousGeometry, current)) {
      const nextText = current.line.text.trim();
      active.text = joinText(active.text, nextText);
      active.sourceLines.push(nextText);
      continue;
    }

    const sourceLine = current.line.text.trim();
    units.push({ kind: unitKind([sourceLine]), text: sourceLine, sourceLines: [sourceLine] });
  }

  return units;
}

export function reconstructedSubtitleText(lines: readonly SubtitleOcrLine[]): string {
  return reconstructSubtitleUnits(lines).map((unit) => unit.text).join("\n");
}
