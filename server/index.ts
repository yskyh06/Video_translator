import { createServer } from "node:http";
import { BUNDLED_CATALOG, CATALOG_VERSION } from "../src/bundled-catalog.ts";
import { createHandler } from "./app.ts";

const handle = createHandler(BUNDLED_CATALOG, CATALOG_VERSION, process.env.GIT_COMMIT || "unknown");
const port = Number(process.env.PORT) || 8080;

createServer((request, response) => {
  const reply = handle(request.method ?? "GET", new URL(request.url ?? "/", "http://localhost").pathname);
  response.writeHead(reply.status, reply.headers).end(reply.body);
}).listen(port, () => console.log(`catalog server on :${port}`));
