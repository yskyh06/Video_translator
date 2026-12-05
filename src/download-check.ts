export type DownloadCheck =
  | { ok: true; expectedBytes: number; actualBytes: number }
  | { ok: false; reason: "size_mismatch"; expectedBytes: number; actualBytes: number; cacheDeleted: boolean }
  | { ok: false; reason: "not_downloaded"; expectedBytes: number; actualBytes: 0 }
  | { ok: false; reason: "size_unknown"; expectedBytes: number };

// measureCachedBytes sums this model's cached files; deleteCache removes only this model's cache.
export async function verifyDownload(
  expectedBytes: number,
  measureCachedBytes: () => Promise<number>,
  deleteCache: () => Promise<unknown>
): Promise<DownloadCheck> {
  let actualBytes: number;
  try {
    actualBytes = await measureCachedBytes();
  } catch {
    // Never delete what could not be measured.
    return { ok: false, reason: "size_unknown", expectedBytes };
  }
  if (actualBytes === expectedBytes) return { ok: true, expectedBytes, actualBytes };
  if (actualBytes === 0) return { ok: false, reason: "not_downloaded", expectedBytes, actualBytes: 0 };
  const cacheDeleted = await deleteCache().then(() => true, () => false);
  return { ok: false, reason: "size_mismatch", expectedBytes, actualBytes, cacheDeleted };
}

// Minimal shape of the browser Cache Storage, so tests can pass a fake.
interface CacheLike<R extends { url: string }> {
  keys(): Promise<readonly R[]>;
  match(request: R): Promise<{ headers: { get(name: string): string | null }; blob(): Promise<{ size: number }> } | undefined>;
  delete(request: R): Promise<boolean>;
}
export interface CacheStorageLike<R extends { url: string }> {
  keys(): Promise<string[]>;
  open(name: string): Promise<CacheLike<R>>;
}

// Transformers.js keys browser-cache entries by https://huggingface.co/<repo>/resolve/<revision>/<file>.
function isModelFile(url: string, repo: string, revision: string): boolean {
  return decodeURIComponent(url).includes(`/${repo}/resolve/${revision}/`);
}

export async function cachedModelBytes<R extends { url: string }>(storage: CacheStorageLike<R>, repo: string, revision: string): Promise<number> {
  let total = 0;
  for (const name of await storage.keys()) {
    const cache = await storage.open(name);
    for (const request of await cache.keys()) {
      if (!isModelFile(request.url, repo, revision)) continue;
      const response = await cache.match(request);
      if (!response) continue;
      const length = Number(response.headers.get("content-length"));
      total += Number.isFinite(length) && length > 0 ? length : (await response.blob()).size;
    }
  }
  return total;
}

export async function deleteModelCache<R extends { url: string }>(storage: CacheStorageLike<R>, repo: string, revision: string): Promise<number> {
  let deleted = 0;
  for (const name of await storage.keys()) {
    const cache = await storage.open(name);
    for (const request of await cache.keys()) {
      if (isModelFile(request.url, repo, revision) && await cache.delete(request)) deleted += 1;
    }
  }
  return deleted;
}
