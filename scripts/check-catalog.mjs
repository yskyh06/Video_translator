import assert from "node:assert/strict";
import { validateCatalog } from "../src/catalog.ts";

// Rule 4: a malformed catalog entry is discarded on its own, with its index and reason recorded.
const valid = {
  id: "translategemma-4b-q4",
  label: "TranslateGemma 4B",
  repo: "onnx-community/translategemma-text-4b-it-ONNX",
  revision: "0123456789abcdef0123456789abcdef01234567",
  dtype: "q4",
  sizeBytes: 3_111_894_696
};
const entry = (changes) => ({ ...valid, ...changes });
const only = (changes, reason) =>
  assert.deepEqual(validateCatalog([entry(changes)]), { models: [], discarded: [{ index: 0, reason }] });

// A
assert.deepEqual(validateCatalog([valid]), { models: [valid], discarded: [] });
assert.deepEqual(validateCatalog([entry({ dtype: "q4f16" })]).discarded, []);
assert.deepEqual(validateCatalog([entry({ dtype: "fp16" })]).discarded, []);

// B
only({ repo: "https://evil.com/x" }, "bad_repo");
only({ repo: "../x" }, "bad_repo");
only({ repo: "a/b/c" }, "bad_repo");
only({ repo: undefined }, "bad_repo");

// C
only({ revision: undefined }, "unpinned");
only({ revision: "main" }, "unpinned");

// D
only({ sizeBytes: undefined }, "bad_size");
only({ sizeBytes: 0 }, "bad_size");
only({ sizeBytes: -1 }, "bad_size");
only({ sizeBytes: "3111894696" }, "bad_size");

// E
only({ dtype: "q8" }, "bad_dtype");

// F
const second = entry({ label: "duplicate id" });
assert.deepEqual(validateCatalog([valid, second]), { models: [valid], discarded: [{ index: 1, reason: "duplicate" }] });

// G
const other = entry({ id: "plamo-3-translate-2b", repo: "example/plamo-3-translate-2b", dtype: "q4f16", sizeBytes: 1_510_000_000 });
assert.deepEqual(validateCatalog([valid, entry({ id: "broken", sizeBytes: 0 }), other]), {
  models: [valid, other],
  discarded: [{ index: 1, reason: "bad_size" }]
});

console.log("catalog checks: 16 cases passed");
