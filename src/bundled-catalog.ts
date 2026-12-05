import type { CatalogModel } from "./catalog";

// The catalog server serves this list; the extension bundles it as the fallback when the server is unusable.
// To update the catalog, edit this file and merge a PR: CI redeploys the server.
export const CATALOG_VERSION = "2026-12-05";

export const BUNDLED_CATALOG: readonly CatalogModel[] = [
  {
    id: "translategemma-4b-q4",
    label: "TranslateGemma 4B",
    repo: "onnx-community/translategemma-text-4b-it-ONNX",
    revision: "f7874a1ac60758872a4f78aac0df95b17b776994",
    dtype: "q4",
    sizeBytes: 3_111_894_696
  }
];
