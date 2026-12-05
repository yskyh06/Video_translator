import type { CatalogModel } from "./catalog";

// Used when the catalog server is unreachable or returns nothing usable.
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
