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
