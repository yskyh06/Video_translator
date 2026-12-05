import { validateCatalog } from "../src/catalog.ts";

export interface Reply {
  status: number;
  headers: Record<string, string>;
  body: string;
}

// Throws at startup when no model is usable, so a broken catalog fails the deploy health check.
export function createHandler(entries: readonly unknown[], version: string, commit: string) {
  const { models, discarded } = validateCatalog(entries);
  if (models.length === 0) throw new Error("Catalog has no valid models.");
  const json = (status: number, body: unknown): Reply => ({
    status,
    // The catalog is public data, so any origin (including the extension) may read it.
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    body: JSON.stringify(body)
  });
  // url is the raw request target; parsing it here keeps a malformed one (such as "//") from crashing the process.
  return (method: string, url: string): Reply => {
    let path: string;
    try {
      path = new URL(url, "http://localhost").pathname;
    } catch {
      return json(400, { error: "bad_request" });
    }
    if (path !== "/catalog" && path !== "/health") return json(404, { error: "not_found" });
    if (method !== "GET") return json(405, { error: "method_not_allowed" });
    if (path === "/catalog") return json(200, { version, models });
    return json(200, { status: "ok", commit, catalogVersion: version, models: models.length, discarded: discarded.length });
  };
}
