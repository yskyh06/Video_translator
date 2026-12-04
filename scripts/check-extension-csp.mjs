import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

const assetsDirectory = resolve("dist/assets");
const ortDirectory = resolve("dist/ort");
const forbiddenPatterns = [
  { label: "new Function(...) (unsafe-eval)", pattern: /\bnew\s+Function\s*\(/ },
  { label: "Function(...) (unsafe-eval)", pattern: /(?:^|[^.$\w])Function\s*\(\s*["'`]/ },
  { label: "Function constructor invoked indirectly (unsafe-eval)", pattern: /\b[A-Za-z_$][\w$]*\s*\(\s*Function\s*,/ },
  { label: "eval(...) (unsafe-eval)", pattern: /(?:^|[^.$\w])eval\s*\(/ },
  { label: "remote executable JavaScript", pattern: /https?:\/\/[^"'`\s]+\.m?js\b/ }
];

const nonExecutableDocumentationUrls = new Set([
  "https://github.com/huggingface/transformers.js",
  "https://huggingface.co/docs/transformers.js"
]);

const javascriptFiles = [
  ...(await readdir(assetsDirectory))
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({ label: name, path: resolve(assetsDirectory, name) })),
  ...(await readdir(ortDirectory))
    .filter((name) => name.endsWith(".mjs"))
    .map((name) => ({ label: `ort/${name}`, path: resolve(ortDirectory, name) }))
];
const failures = [];

for (const file of javascriptFiles) {
  const source = await readFile(file.path, "utf8");
  for (const check of forbiddenPatterns) {
    if (check.label === "remote executable JavaScript") {
      const matches = source.match(new RegExp(check.pattern.source, "g")) ?? [];
      if (matches.some((url) => !nonExecutableDocumentationUrls.has(url))) {
        failures.push(`${file.label}: ${check.label}`);
      }
    } else if (check.pattern.test(source)) {
      failures.push(`${file.label}: ${check.label}`);
    }
  }
}

if (failures.length > 0) {
  throw new Error(`Chrome MV3 CSP check failed:\n${failures.join("\n")}`);
}

console.log(`Chrome MV3 CSP check passed (${javascriptFiles.length} JavaScript files).`);
