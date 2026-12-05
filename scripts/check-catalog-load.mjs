import assert from "node:assert/strict";
import { loadCatalog, validateCatalog } from "../src/catalog.ts";
import { BUNDLED_CATALOG } from "../src/bundled-catalog.ts";

// Rule 5: when the server catalog is unusable, the bundled catalog is used and the reason is recorded.
const serverModel = {
  id: "plamo-3-translate-2b",
  label: "PLaMo 3 Translate 2B",
  repo: "example/plamo-3-translate-2b",
  revision: "0123456789abcdef0123456789abcdef01234567",
  dtype: "q4f16",
  sizeBytes: 1_510_000_000
};
const other = { ...serverModel, id: "other-model" };
const reply = (body) => async () => (typeof body === "string" ? body : JSON.stringify(body));
const bundled = (reason, discarded = []) => ({ models: [...BUNDLED_CATALOG], source: "bundled", reason, discarded });

// A
assert.deepEqual(await loadCatalog(reply({ version: "2026-12-05", models: [serverModel] }), BUNDLED_CATALOG), {
  models: [serverModel], source: "server", discarded: []
});

// F
assert.deepEqual(
  await loadCatalog(reply({ version: "2026-12-05", models: [serverModel, { ...serverModel, id: "x", sizeBytes: 0 }, other] }), BUNDLED_CATALOG),
  { models: [serverModel, other], source: "server", discarded: [{ index: 1, reason: "bad_size" }] }
);

// E
assert.deepEqual(
  await loadCatalog(reply({ version: "2026-12-05", models: [{ ...serverModel, revision: "main" }] }), BUNDLED_CATALOG),
  bundled("empty", [{ index: 0, reason: "unpinned" }])
);
assert.deepEqual(await loadCatalog(reply({ version: "2026-12-05", models: [] }), BUNDLED_CATALOG), bundled("empty"));

// D
assert.deepEqual(await loadCatalog(reply("<html>502 Bad Gateway</html>"), BUNDLED_CATALOG), bundled("invalid"));
assert.deepEqual(await loadCatalog(reply({ version: "2026-12-05", models: "none" }), BUNDLED_CATALOG), bundled("invalid"));
assert.deepEqual(await loadCatalog(reply("null"), BUNDLED_CATALOG), bundled("invalid"));

// B
const unreachable = async () => { throw new Error("HTTP 500"); };
assert.deepEqual(await loadCatalog(unreachable, BUNDLED_CATALOG), bundled("unreachable"));

// C: a reply that never arrives falls back after the timeout (10 ms here, 3 s by default).
const never = () => new Promise(() => {});
assert.deepEqual(await loadCatalog(never, BUNDLED_CATALOG, 10), bundled("timeout"));

// G
assert.deepEqual(validateCatalog(BUNDLED_CATALOG).discarded, []);
assert.ok(BUNDLED_CATALOG.length > 0);

console.log("catalog load checks: 11 cases passed");
