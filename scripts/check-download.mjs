import assert from "node:assert/strict";
import { verifyDownload } from "../src/download-check.ts";

// Rule 6: a cached model whose total size differs from the catalog is deleted and reported as size_mismatch.
const expected = 3_111_894_696;

function fakeCache(measured, { deleteFails = false } = {}) {
  const cache = { deletions: 0 };
  cache.measure = async () => {
    if (measured instanceof Error) throw measured;
    return measured;
  };
  cache.delete = async () => {
    cache.deletions += 1;
    if (deleteFails) throw new Error("cache locked");
  };
  return cache;
}

async function verify(measured, options) {
  const cache = fakeCache(measured, options);
  return { result: await verifyDownload(expected, cache.measure, cache.delete), deletions: cache.deletions };
}

// A
assert.deepEqual(await verify(expected), { result: { ok: true, expectedBytes: expected, actualBytes: expected }, deletions: 0 });

// B
assert.deepEqual(await verify(2_400_000_000), {
  result: { ok: false, reason: "size_mismatch", expectedBytes: expected, actualBytes: 2_400_000_000, cacheDeleted: true },
  deletions: 1
});

// C
assert.deepEqual(await verify(expected + 1), {
  result: { ok: false, reason: "size_mismatch", expectedBytes: expected, actualBytes: expected + 1, cacheDeleted: true },
  deletions: 1
});

// D
assert.deepEqual(await verify(0), {
  result: { ok: false, reason: "not_downloaded", expectedBytes: expected, actualBytes: 0 },
  deletions: 0
});

// E
assert.deepEqual(await verify(1_000, { deleteFails: true }), {
  result: { ok: false, reason: "size_mismatch", expectedBytes: expected, actualBytes: 1_000, cacheDeleted: false },
  deletions: 1
});

// F
assert.deepEqual(await verify(new Error("Cache Storage unavailable")), {
  result: { ok: false, reason: "size_unknown", expectedBytes: expected },
  deletions: 0
});

console.log("download checks: 6 cases passed");
