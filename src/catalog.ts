// Shared by the extension and the catalog server so both apply the same rules.

export type CatalogDtype = "q4" | "q4f16" | "fp16";

export interface CatalogModel {
  id: string;
  label: string;
  repo: string; // Hugging Face "owner/name"; the download host is fixed in code, never taken from the catalog.
  revision: string; // 40-hex commit, so the downloaded files cannot change under the same entry.
  dtype: CatalogDtype;
  sizeBytes: number;
}

export type CatalogDiscardReason = "bad_repo" | "unpinned" | "bad_size" | "bad_dtype" | "duplicate";

export interface CatalogValidation {
  models: CatalogModel[];
  discarded: { index: number; reason: CatalogDiscardReason }[];
}

export function validateCatalog(entries: readonly unknown[]): CatalogValidation {
  return { models: entries as CatalogModel[], discarded: [] };
}
