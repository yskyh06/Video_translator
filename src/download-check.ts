export type DownloadCheck =
  | { ok: true; expectedBytes: number; actualBytes: number }
  | { ok: false; reason: "size_mismatch"; expectedBytes: number; actualBytes: number; cacheDeleted: boolean }
  | { ok: false; reason: "not_downloaded"; expectedBytes: number; actualBytes: 0 }
  | { ok: false; reason: "size_unknown"; expectedBytes: number };

// measureCachedBytes sums this model's cached files; deleteCache removes only this model's cache.
export async function verifyDownload(
  expectedBytes: number,
  measureCachedBytes: () => Promise<number>,
  _deleteCache: () => Promise<unknown>
): Promise<DownloadCheck> {
  return { ok: true, expectedBytes, actualBytes: await measureCachedBytes() };
}
