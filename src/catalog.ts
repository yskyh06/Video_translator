// Shared by the extension and the catalog server so both apply the same rules.

export type CatalogDtype = "q4" | "q4f16" | "fp16";

export interface CatalogModel {
  id: string;
  label: string;
  repo: string; // Hugging Face "owner/name"; the download host is fixed in code, never taken from the catalog.
  revision: string; // 40-hex commit, so the downloaded files cannot change under the same entry.
  dtype: CatalogDtype;
  sizeBytes: number;
}

export type CatalogDiscardReason = "bad_repo" | "unpinned" | "bad_size" | "bad_dtype" | "duplicate";

export interface CatalogValidation {
  models: CatalogModel[];
  discarded: { index: number; reason: CatalogDiscardReason }[];
}

export type CatalogFallbackReason = "unreachable" | "timeout" | "invalid" | "empty";

export interface CatalogLoad {
  models: CatalogModel[];
  source: "server" | "bundled";
  reason?: CatalogFallbackReason;
  discarded: CatalogValidation["discarded"];
}

const TIMED_OUT = Symbol("timed out");

// fetchCatalogText returns the response body and throws on network or HTTP errors.
export async function loadCatalog(
  fetchCatalogText: () => Promise<string>,
  bundled: readonly CatalogModel[],
  timeoutMs = 3000
): Promise<CatalogLoad> {
  const fallback = (reason: CatalogFallbackReason, discarded: CatalogLoad["discarded"] = []): CatalogLoad =>
    ({ models: [...bundled], source: "bundled", reason, discarded });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let text: string | typeof TIMED_OUT;
  try {
    text = await Promise.race([
      fetchCatalogText(),
      new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs); })
    ]);
  } catch {
    return fallback("unreachable");
  } finally {
    clearTimeout(timer);
  }
  if (text === TIMED_OUT) return fallback("timeout");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fallback("invalid");
  }
  const entries = (data as { models?: unknown } | null)?.models;
  if (!Array.isArray(entries)) return fallback("invalid");
  const { models, discarded } = validateCatalog(entries);
  return models.length ? { models, source: "server", discarded } : fallback("empty", discarded);
}


const DTYPES: readonly string[] = ["q4", "q4f16", "fp16"];
// Each segment must start with a letter or digit, so "..", "." and URL schemes cannot pass.
const REPO_PATTERN = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/u;
const REVISION_PATTERN = /^[0-9a-f]{40}$/u;

function discardReason(entry: Partial<CatalogModel>): CatalogDiscardReason | undefined {
  if (typeof entry.repo !== "string" || !REPO_PATTERN.test(entry.repo)) return "bad_repo";
  if (typeof entry.revision !== "string" || !REVISION_PATTERN.test(entry.revision)) return "unpinned";
  if (typeof entry.sizeBytes !== "number" || !Number.isFinite(entry.sizeBytes) || entry.sizeBytes <= 0) return "bad_size";
  if (typeof entry.dtype !== "string" || !DTYPES.includes(entry.dtype)) return "bad_dtype";
  return undefined;
}

export function validateCatalog(entries: readonly unknown[]): CatalogValidation {
  const result: CatalogValidation = { models: [], discarded: [] };
  const seen = new Set<string>();
  entries.forEach((raw, index) => {
    const entry = (raw ?? {}) as Partial<CatalogModel>;
    const reason = discardReason(entry) ?? (seen.has(String(entry.id)) ? "duplicate" : undefined);
    if (reason) return void result.discarded.push({ index, reason });
    seen.add(String(entry.id));
    result.models.push(entry as CatalogModel);
  });
  return result;
}
