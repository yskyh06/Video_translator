import assert from "node:assert/strict";
import { createHandler } from "../server/app.ts";
import { BUNDLED_CATALOG } from "../src/bundled-catalog.ts";

const [model] = BUNDLED_CATALOG;
const handle = createHandler([model, { ...model, id: "broken", sizeBytes: 0 }], "v1", "abc123");
const body = (reply) => JSON.parse(reply.body);

const catalog = handle("GET", "/catalog");
assert.equal(catalog.status, 200);
assert.deepEqual(body(catalog), { version: "v1", models: [model] }); // invalid entry is not served
assert.equal(catalog.headers["Access-Control-Allow-Origin"], "*");
assert.equal(catalog.headers["Content-Type"], "application/json");

assert.deepEqual(body(handle("GET", "/health")), { status: "ok", commit: "abc123", catalogVersion: "v1", models: 1, discarded: 1 });
assert.equal(handle("GET", "/nope").status, 404);
assert.equal(handle("POST", "/catalog").status, 405);
assert.throws(() => createHandler([{ ...model, revision: "main" }], "v1", "abc123"), /no valid models/);

// Rule 7 (review finding A): the handler takes the raw request URL; an unparsable one is a 400, never a crash.
const bad = handle("GET", "//");
assert.equal(bad.status, 400);
assert.deepEqual(body(bad), { error: "bad_request" });
assert.equal(handle("GET", "/health?probe=1").status, 200); // query is ignored, as before

console.log("server checks passed (11 assertions)");
