import assert from "node:assert/strict";
import { cachedModelBytes, deleteModelCache } from "../src/download-check.ts";

// Only this repo's pinned revision is measured or deleted; other revisions and models stay.
const repo = "onnx-community/translategemma-text-4b-it-ONNX";
const rev = "f7874a1ac60758872a4f78aac0df95b17b776994";
const url = (r, file, owner = repo) => `https://huggingface.co/${owner}/resolve/${r}/${file}`;

function fakeStorage(entries) {
  const live = new Map(entries.map((e) => [e.url, e]));
  const cache = {
    keys: async () => [...live.keys()].map((u) => ({ url: u })),
    match: async ({ url: u }) => {
      const e = live.get(u);
      return e && { headers: { get: () => e.length ?? null }, blob: async () => ({ size: e.blobSize ?? 0 }) };
    },
    delete: async ({ url: u }) => live.delete(u)
  };
  return { live, storage: { keys: async () => ["transformers-cache"], open: async () => cache } };
}

const { live, storage } = fakeStorage([
  { url: url(rev, "onnx/model_q4.onnx_data"), length: "1000" },
  { url: url(rev, "tokenizer.json"), blobSize: 20 },               // no content-length: blob size is used
  { url: url("main", "onnx/model_q4.onnx_data"), length: "999" },   // older unpinned download
  { url: url(rev, "config.json", "other/model"), length: "5" }      // another model
]);

assert.equal(await cachedModelBytes(storage, repo, rev), 1020);
assert.equal(await deleteModelCache(storage, repo, rev), 2);
assert.deepEqual([...live.keys()], [url("main", "onnx/model_q4.onnx_data"), url(rev, "config.json", "other/model")]);
assert.equal(await cachedModelBytes(storage, repo, rev), 0);
console.log("model cache: 4 assertions passed");
