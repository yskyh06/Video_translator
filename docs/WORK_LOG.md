# Work log

## 2026-12-04 — HW6 start: baseline commit, TDD rules, rule 1 RED

- First commits on `main`: baseline import, then the TDD order in `AGENTS.md`. Course PDF and `.env` are ignored.
- Reinstalled `node_modules` from the lockfile (`CI=true corepack pnpm install --frozen-lockfile`) because the folder moved from `Desktop/프로젝트` to `Desktop/Projects` and links pointed to the old path. `pnpm` is not on PATH here; `corepack pnpm` works.
- Rule 1 (untranslated output is rejected) on `feat/translation-check`: `scripts/check-translation-check.mjs` plus an accept-everything stub `src/translation-check.ts`. `pnpm check` fails only on the new assertion (`ok: true` instead of `untranslated`); typecheck and the existing 16 cases pass.
- Rule 1 GREEN: `checkTranslation` now holds the untranslated check that was private `looksUntranslated` in `src/translategemma.ts`; the retry path calls it, so live behavior is unchanged. `pnpm check` (23 cases) and `pnpm build` with the 13-file CSP scan pass. Locally `pnpm test` must be run as `corepack pnpm check` then `corepack pnpm build`, because the script calls `pnpm` by name and it is not on PATH.
- GitHub remote `origin` = `yskyh06/Video_translator`; `main` is pushed.
- Rule 2 (`missing_number`): cases A–I agreed with the user (leading zeros and thousands commas pass; kanji numerals and model-added numbers are out of scope). RED: the changed year `2004`→`2014` was accepted. GREEN: `checkTranslation` compares Arabic numbers after NFKC; `pnpm check` (32 cases) and build with CSP scan pass. Live effect: a missing number now also triggers the existing one-time official-format retry; showing the source after a failed retry is rule 3.
- Rule 3 (retry once, then `[원문]` source): cases A–K agreed with the user. RED: an empty first reply was accepted without retry. GREEN: `translateWithRetry` takes the model call as a parameter; `TranslateGemma.translate`, offscreen, and the settings verification use its outcome. `pnpm check` (41 cases) and build with CSP scan pass. Not yet verified in Chrome.
- PR #1 (rules 1–3) opened by the user. Added `.github/workflows/ci.yml`: one `test` job (pnpm from `packageManager`, Node 24, `pnpm install --frozen-lockfile`, `pnpm test`) on pushes to `main` and on pull requests. No secrets. Lockfile already includes Linux binaries for TypeScript 7 and rolldown.
- PR #1 merged into `main` (`ae9f4fd`); CI test job passed on the PR.
- Rule 4 on `feat/catalog-server` (catalog entry validation, shared `src/catalog.ts`): cases A–G agreed with the user, with revision pinning and a code-fixed download host replacing the planned SHA-256/domain check. RED: an entry with `repo: "https://evil.com/x"` was kept. GREEN: `validateCatalog` checks repo pattern, 40-hex revision, positive size, dtype list, and duplicate ids; `pnpm check` (57 cases) and build with CSP scan pass. `id` and `label` are not validated yet.
- Rule 5 (bundled catalog fallback): cases A–G agreed (3 s timeout; a usable server catalog replaces the bundled one, no merge). Added `src/bundled-catalog.ts` with TranslateGemma pinned to revision `f7874a1…` (looked up on Hugging Face). RED: an invalid server entry was used unvalidated. GREEN: `loadCatalog` falls back with `unreachable`, `timeout`, `invalid`, or `empty`; `pnpm check` (68 cases) and build with CSP scan pass.
- Rule 6 (cached size check, `src/download-check.ts`): cases A–F agreed (exact match, delete only this model's cache, 0 bytes = `not_downloaded`, unmeasurable = `size_unknown` and no deletion). RED: a 2.4 GB partial cache was accepted. GREEN: `verifyDownload` deletes on mismatch and reports whether deletion succeeded; `pnpm check` (74 cases) and build with CSP scan pass. Not yet wired into the extension, and the real cached byte total has not been measured in Chrome.
- Catalog server (one `feat:` commit, no RED step by user choice: the six TDD rules already exceed HW6's minimum of three). `server/app.ts` serves `GET /catalog` (validated models) and `GET /health` (status, commit, catalog version, counts); 404/405 otherwise; CORS `*`; refuses to start with zero valid models. `server/index.ts` runs it with `node:http` (Node 24 strips types; no dependencies). The catalog source is `src/bundled-catalog.ts` (`CATALOG_VERSION` added), shared with the extension fallback. `Dockerfile` (node:24-alpine, non-root) and `.dockerignore` added. `scripts/check-server.mjs` (8 assertions) and a local smoke run (`/health` ok, `/catalog` 200) pass. Docker image built and run locally: `/health` ok with the build-arg commit, `/catalog` 200 with JSON and CORS headers, process runs as `node`; image 244MB on node:24-alpine (331MB on node:24-slim). Deleting npm/yarn in a later layer did not shrink it, so that was not kept.
- PR #2 (rules 4–6 + catalog server) merged into `main` (`3c77f14`).
- Deploy pipeline on `feat/deploy`: `ci.yml` now runs `test` → `build` (push `<user>/video-translator-catalog:<sha>` and `:latest` to Docker Hub, `GIT_COMMIT=<sha>`) → `deploy` (self-hosted runner on this PC runs `scripts/deploy.sh` with Git Bash). Build/deploy run only on pushes to `main`. `deploy.sh` replaces the `vt-catalog` container on port 80, waits up to 60 s for `/health` to report the new commit, and restores the previous image otherwise. Secrets: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` only. Switched from an SSH VM target after the user confirmed HW3 used a self-hosted runner. Checked: `bash -n` and job order; not yet run.
- PR #3 (deploy pipeline) merged into `main` (`b88df28`). A first build failed at the Docker Hub login (`malformed HTTP Authorization header`, a malformed secret value); after that, test → build → deploy succeeded. The runner reported `Job result: Succeeded`; container `vt-catalog` runs image `:b88df28…` on port 80; `http://localhost/health` reports commit `b88df28…`, 1 model, 0 discarded.
- Blocked-run demo: pushed `696bcf0` to `main` with the server test expecting `models: 2`. CI #7: test failed on that assertion, build and deploy skipped; no deploy job reached the runner and `/health` still reported `b88df28`. Reverted by `48707e2`; test → build → deploy passed and `/health` now reports `48707e2`.
- Extension wiring on `feat/extension-catalog`: settings loads the catalog from `http://localhost/catalog` through `loadCatalog` (bundled fallback, reason shown) and prepares TranslateGemma with the catalog's repo, pinned revision, and dtype. After loading, `verifyDownload` compares the cached bytes of that revision (`cachedModelBytes`, Content-Length or blob size) with `sizeBytes` and deletes only that revision on mismatch (`deleteModelCache`). The prepared entry is stored as `translateGemmaModel`; background re-validates it and passes it to offscreen; the content gate requires it, so models prepared before pinning must be prepared again (one 3.1 GB download, since the cache key now contains the revision). Hugging Face file sizes at `f7874a1…` (q4 ONNX ×3, tokenizer.json, tokenizer_config.json, config.json, generation_config.json) sum exactly to 3,111,894,696. `pnpm check` (+4 model-cache assertions) and build with the 14-file CSP scan pass. Verified in Chrome after commit `4259ad8`: settings showed the server catalog, the pinned revision downloaded to 100 %, the size check passed (the YouTube gate opened), and live subtitles translated.
- PR #4 merged (`5e962cb`). Subagent review (3 reviewers, 12 findings, `evidence/review_findings.md`); finding A reproduced on the deployed server (`//` → no response, container restarted). Rule 7 on `fix/server-bad-url`: RED `cd3d8a2` (`//` returned 404, expected 400); GREEN: the handler parses the raw request URL and returns 400 when it cannot; `server/index.ts` passes `request.url`. `pnpm check` (server 11 assertions), build, and a real-process smoke test (`//` → 400, `/health` still ok) pass.

## 2026-07-23

- Strengthened the packaged TranslateGemma prompt against proper-noun hallucination after correct OCR text `東京～品川` was translated with the absent station name `신주쿠`. The rules now prohibit plausible-name substitution, prohibit carrying names from previous context unless repeated in the current source, and require a silent entity correspondence check. The essential constraints also live in the code-owned output contract so saved custom prompts receive them immediately.
- Verified the prompt change with `pnpm test`: TypeScript and all 16 behavior checks pass, the production extension builds, and the 13-file MV3 CSP scan passes.

Append concise evidence after meaningful work. Newest entries go at the top.

## 2026-07-23 — Editable TranslateGemma subtitle prompt and bounded context

- Fixed `Failed to cache ort-wasm-simd-threaded.asyncify.wasm`: disabled only Transformers.js's WASM cache so packaged extension WASM loads directly, while keeping the 3.1GB model browser cache enabled. Removed the app's redundant explicit Windows `powerPreference` hint.
- Verified the production bundle contains `useWasmCache=false`; `pnpm test` and the 13-file MV3 CSP scan pass.
- Fixed the missing YouTube-to-YouTube stop case. YouTube uses SPA navigation without a tab reload, so the earlier `tabs.onUpdated(status=loading)` guard did not run. Recognition now pins the starting video ID, handles YouTube navigation/history events, and rechecks the ID before every frame.
- Reproduced the failure mode from the user's screenshot: OCR was correct but the custom raw prompt caused TranslateGemma to return Japanese unchanged. Strengthened the wrapper with the model's official professional-translator wording and explicit current-subtitle translation request.
- Added a conditional one-time official-format retry when output equals the source or Korean output contains Japanese but no Hangul. The fallback can still use the previous subtitle as structured conversation context and emits only a reason code in diagnostics.
- Rebuilt successfully; the current bundle is `translategemma-C2mPLnYq.js`, and all checks plus the 13-file CSP scan pass.
- Diagnosed a repeated storage error as stale runtime code: the reported stack referenced the removed `translategemma-CJ0F5ZBR.js`, while current `dist` contains `translategemma-BPB86XJ-.js` and no offscreen storage call. Bumped the unpacked extension manifest to `0.1.1` so reload success is visible in `chrome://extensions`.
- Added navigation lifecycle cleanup: tab reload/navigation, tab removal, and content `pagehide` now stop recognition and clear queued work. In-flight results are rejected after the tab leaves the active set.
- Fixed the first live-run failure, `Cannot read properties of undefined (reading 'local')`. Chrome offscreen documents cannot use `chrome.storage`; prompt loading now occurs in the service worker and the prompt is passed to offscreen with the frame request.
- Confirmed the rebuilt offscreen bundle contains no `chrome.storage` call. Prompt-storage changes invalidate the service-worker cache for the next dispatched frame.
- Added a packaged plain-text prompt covering same-frame line wrapping, independent labels, time-separated continuations, fidelity, and current-subtitle-only output.
- Added a settings editor with character count, local save, validation, and packaged-default restoration. User prompt text remains local extension storage.
- Added a protected Gemma prompt wrapper and one-caption context window. The previous source and translation are passed only for the same video within five seconds and are cleared on seek/reset/release.
- Verified `pnpm test`: TypeScript, 8 subtitle reconstruction cases, 4 routing cases, 4 proper-noun cases, production build, and MV3 CSP scan across 13 JavaScript files all passed.
- Manual TranslateGemma quality verification remains required because the standard model chat template does not officially expose custom subtitle instructions.

## 2026-07-22 — Add remembered re-crop UI and reduce per-frame work

- Changed the active OCR player control from a stop toggle to `영역 수정` and added a separate square stop button.
- Re-crop now displays the current rectangle, supports redraw/default reset/Escape/Enter, and resumes the previous crop on cancel without releasing models.
- Added per-video in-memory crop recall with ten-minute expiry; no crop geometry is persisted.
- Added privacy-safe crop geometry/change trace events.
- Removed the per-frame storage read for target language. Language changes update an in-memory value, and interval changes replace only the capture timer.
- `pnpm test` passed: TypeScript, 8 reconstruction checks, 4 routing checks, 4 probe-only proper-noun checks, production build, and MV3 CSP scan across 12 JavaScript files.

## 2026-07-22 — Remove Japanese-name preservation experiment

- Deleted the Japanese name extractor and marker restoration module.
- Restored the offscreen TranslateGemma call to one direct full-caption inference and removed its name-protection trace event.
- Removed the extractor-specific regression cases while retaining the older probe-only proper-noun helper tests.
- Kept numeric-only OCR line filtering unchanged.
- `pnpm test` passed: TypeScript, 8 reconstruction checks, 4 routing checks, 4 probe-only proper-noun checks, production build, and MV3 CSP scan across 12 JavaScript files.

## 2026-07-22 — Fix generic Japanese over-protection

- Reproduced the user's mixed-language output and confirmed the extractor incorrectly returned `終着駅`, `路線`, and `記号` as transport names.
- Added a normalized generic-transport exclusion gate covering common station categories, routes, symbols/numbers, generic facilities, public transport, and service/mail terms.
- Added the exact `227系Urara` sentence and a broader generic-term sentence as negative regressions. Both now produce zero protected spans.
- `pnpm test` passed: TypeScript, 8 reconstruction checks, 4 routing checks, 13 proper-noun checks, production build, and MV3 CSP scan across 12 JavaScript files.

## 2026-07-22 — Add cross-domain Japanese-name preservation

- Added a deterministic Japanese name extractor covering transport, places, administration, facilities, organizations, named products/events, quoted names, identifiers, destination cues, movement context, and arrow routes.
- Connected exact marker protection to the TranslateGemma-only live path. Successful output restores Japanese names; damaged markers trigger one unprotected retry.
- Added privacy-safe trace counts by category plus marker-fallback state without storing recognized names.
- Added observed regressions for `姫新線`, `伯備線`, `やくも号`, `サンライズ出雲号`, `長崎駅`, `広島市`, `JR西日本`, `N700S`, quoted products, destination cues, and arrow routes, plus a negative scene-text sentence.
- Fixed a Unicode regular-expression quote escape found by the first test run.
- Final `pnpm test` passed: TypeScript, 8 reconstruction checks, 4 routing checks, 11 proper-noun checks, production build, and MV3 CSP scan across 12 JavaScript files.

## 2026-07-22 — Filter numeric-only OCR lines

- Added an NFKC-aware numeric-only noise predicate and applied it before subtitle reconstruction and translation.
- Removed lines such as `120140`, `90`, and spaced/full-width equivalents while preserving `2004年` and `07:47発`.
- Added a regression case containing the user's two false numeric lines plus a real Japanese sentence.
- Added a privacy-safe `numericNoiseLineCount` trace field without storing removed text.
- `pnpm test` passed: TypeScript, 8 reconstruction checks, 4 routing checks, 4 proper-noun checks, production build, and MV3 CSP scan across 12 JavaScript files.

## 2026-07-22 — Simplify live translation to TranslateGemma 4B only

- Removed the M2M100 module, preparation UI, cache UI, user selector, live fallback, and live runtime import.
- Removed Chrome Translation API and Gemini Nano preparation/selection from settings and popup; the fixed live label is TranslateGemma 4B q4 WebGPU.
- Changed content and service-worker messages to always request Gemma and block startup unless its explicit preparation state is ready.
- Rebuilt the offscreen runtime around OCR plus one persistent TranslateGemma instance. Translation failures now produce a `TRANSLATE` error and dispose the failed instance without substituting another engine.
- Kept the neutral technical probe and its comparison experiments separate from the YouTube runtime.
- `pnpm test` passed: TypeScript, 7 subtitle reconstruction checks, 4 legacy routing checks, 4 proper-noun protection checks, Vite production build, and MV3 CSP scan across 12 JavaScript files.

## 2026-07-22 — Replace the Chrome-only default with M2M100 local WebGPU translation

- Added a q4 WebGPU M2M100 418M wrapper, explicit approximately 1.3GB preparation, verification translation, progress state, and model-specific cache deletion.
- Added three engine choices across settings and popup: M2M100 default, TranslateGemma quality mode, and Chrome Translation API optional mode.
- Added a one-time settings migration to the new local default and blocked YouTube startup until required user-prepared model assets exist.
- Removed unconditional Translator API initialization from the OCR pipeline. Edge can run M2M100 or TranslateGemma without the Chrome built-in translation API.
- Changed TranslateGemma fallback to M2M100 and avoided simultaneous resident loading; Translation API is now only a capability-checked final fallback.
- Updated extension metadata and the shared Transformers.js ONNX runtime label.
- TypeScript, Vite production build, 7 subtitle reconstruction checks, 4 routing checks, 4 proper-noun checks, and MV3 CSP scan across 13 JavaScript/module files passed after the final code update.
- The first bundled `pnpm test` attempt entered dependency management and removed executable links before stalling. Dependencies were restored and invalid placeholder `allowBuilds` values were replaced with explicit `false`.
- Final `pnpm test` passed: TypeScript, 7 subtitle reconstruction checks, 4 routing checks, 4 proper-noun checks, production build, and MV3 CSP scan across 13 JavaScript/module files.

## 2026-07-22 — Integrate fail-safe Nano name correction into Translation API mode

- Added explicit settings preparation and popup readiness text for the Japanese Gemini Nano proper-noun detector.
- Added per-video/per-target in-memory glossaries, ten-minute expiry, size caps, a separate entity Translator instance, and one-active/one-latest background enrichment scheduling.
- Default Translation API translates first-seen captions immediately, then reuses validated mappings on later occurrences. Marker or extraction failure falls back to baseline translation.
- Added generic-name filtering for counter phrases such as `5駅` and common nouns such as `駅`, `車両`, and `指定席`.
- TranslateGemma mode disables Nano work, clears the glossary, and disposes the Nano session; Gemma fallback remains pure Translation API.
- Added privacy-safe trace counts/timings for glossary updates and applications without recognized names or translated text.
- Expanded proper-noun regression checks from 2 to 4 cases. TypeScript, 7 reconstruction cases, 4 legacy routing cases, 4 protection cases, Vite build, and MV3 CSP scan across 12 JavaScript/module files passed.
- `pnpm test` remained blocked before scripts by the bundled pnpm registry/non-TTY behavior; all underlying commands passed directly.

## 2026-07-22 — Add automatic proper-noun protection probe

- Added a Japanese-only Gemini Nano entity extractor constrained to exact source substrings and six entity types.
- Added protected Translation API translation with isolated entity translation, non-overlapping longest-name selection, marker restoration, and fail-closed marker validation.
- Added a five-caption neutral probe comparing baseline API, known-entity protection, Nano extraction, and Nano-derived protection. It is not connected to YouTube runtime processing.
- Added explicit Nano preparation/release controls and no persistence of extracted names or outputs.
- Added two automated protection cases covering nested names and corrupted-marker rejection.
- Verified TypeScript, 7 reconstruction cases, 4 legacy routing cases, 2 protection cases, Vite production build, and MV3 CSP scan across 12 JavaScript/module files.
- The required `pnpm test` wrapper again stopped before project scripts because pnpm attempted a registry fetch and non-interactive modules purge; all underlying commands passed directly.

## 2026-07-22 — Make Translation API the clear default

- Renamed the optional UI choice from high-quality to `실험적 문맥 번역 — TranslateGemma` and clarified that it is not always better.
- Stopped successful TranslateGemma preparation from automatically switching the active engine; users must opt in after download/verification.
- Kept empty, legacy Nano, and ordinary settings on Translation API.
- Did not add broad English-place-name replacement because Japanese readings and Latin service names cannot be separated reliably without a verified glossary or contextual model.

## 2026-07-21 — Add fixed Translation API vs TranslateGemma comparison

- Added a 10-caption Japanese railway/subtitle corpus based on observed failure types and known proper nouns.
- The probe requires both engines, runs them sequentially, and displays source, review targets, both outputs, API latency, TranslateGemma latency, and aggregate averages without persisting text or results.
- Kept the live YouTube pipeline unchanged until both RTX 2080 and RTX 5070 90W runs provide quality, latency, and VRAM evidence.
- TypeScript, 7 reconstruction cases, 4 routing cases, production build, and CSP scan across 13 JavaScript/module files passed directly.
- The `pnpm test` wrapper remained blocked before project scripts by its attempted pnpm registry fetch/non-TTY modules purge; the same underlying checks passed with installed local binaries.

## 2026-07-21 — Fix missing TranslateGemma ONNX Runtime module

- Reproduced the reported path mismatch from the error: Transformers.js requested `/ort/ort-wasm-simd-threaded.asyncify.mjs`, while the build packaged only PaddleOCR's JSEP runtime.
- Resolved Transformers.js's own pinned ONNX Runtime dependency and copied its matching Asyncify `.mjs` and `.wasm` into `dist/ort` without replacing the OCR pair.
- Replaced the one string-based `Function` method caller in each copied ONNX module with a CSP-safe closure and made target drift fail the build.
- Expanded the CSP scan to include `dist/ort/*.mjs`; TypeScript, production build, and CSP inspection passed across 13 JavaScript/module files.

## 2026-07-21 — Long-run memory and latency optimization

- Confirmed PaddleOCR.js releases OpenCV Mats but does not explicitly dispose per-inference ONNX input/output tensors; added a guarded Vite dependency patch for deterministic disposal.
- Changed Gemini Nano subtitle calls to disposable clones of an untouched base session so prompt history and context usage do not grow across subtitles.
- Reduced recurring crop frames to a 960 px cap and JPEG quality 0.86, and released canvas buffers immediately after encoding.
- Added idle teardown of OCR, Translator, Nano, and the offscreen document after recognition stops and active work finishes.
- Added OCR/translation timing, detected-box count, and Nano base-context usage to the privacy-safe session trace.
- TypeScript, five reconstruction tests, production build, and MV3 CSP scan passed. `pnpm test` itself was blocked before scripts by the bundled pnpm's attempted registry fetch/modules purge; the same underlying checks passed directly.

## 2026-07-21 — Strengthened five-second seek recovery

- Lowered the missed-seek discontinuity fallback from greater than seven seconds to at least four seconds.
- Serialized the content reset acknowledgement with the first post-seek capture and rejected in-flight offscreen work after a newer seek sequence.
- Added a session-only 80-event pipeline trace and a settings viewer/clear control. Trace data excludes images and subtitle text.
- Verified TypeScript, five subtitle-reconstruction cases, the production build, and the MV3 CSP scan across ten JavaScript files.

## 2026-07-21 — Seek queue and subtitle-block selection

- Found the remaining seek freeze: the content script sent `seekSequence`, but the service worker dropped it from `PROCESS_CROP_FRAME_OFFSCREEN`; the offscreen defaulted to zero and every post-seek result was ignored.
- Forwarded seek sequence and added per-frame IDs to every OCR terminal path.
- Replaced the drop-while-busy set with per-tab serialization: one active frame, one replaceable newest queued frame, stale completion rejection, and a 30-second watchdog.
- Added connected spatial clustering and candidate scoring so unrelated overlay text is separated and only the most subtitle-like block reaches sentence reconstruction and translation. The last accepted location biases subsequent selections.
- Expanded reconstruction checks to five cases with a mixed upper-right overlay/lower-subtitle selection test.
- TypeScript, five reconstruction checks, Vite build, and MV3 CSP scan passed across ten JavaScript files.
- `pnpm test` could not start because the bundled pnpm attempted a registry fetch and non-interactive modules purge; all underlying checks passed locally.

## 2026-07-20 — Model-free subtitle reconstruction

- Added a pure subtitle reconstruction module that consumes PP-OCR polygon coordinates and Japanese text, sorts lines spatially, joins likely visual wraps, and protects completed sentences, lists, schedules, side-by-side entries, and distant/mismatched text.
- Routed reconstructed semantic units into both Translation API and Gemini Nano paths instead of adding punctuation to every raw OCR row.
- Added four executable regression cases: the reported `JRおでかけネット / または…` sentence, the previously verified two independent train sentences, a side-by-side schedule, and a three-line wrap.
- Updated the project check script to include reconstruction regression checks.
- TypeScript, four reconstruction checks, Vite production build, and MV3 CSP scan passed across ten JavaScript files.
- `pnpm test` could not start because the bundled pnpm attempted a registry fetch and non-interactive modules purge; all underlying local checks passed.

## 2026-07-20 — YouTube seek recovery

- Diagnosed the freeze as a service-worker lock leak: `isStableRecognition()` returned on the first ambiguous frame without sending a terminal message, so `processingTabs` was never cleared.
- Added `OCR_PENDING` as a silent terminal outcome, allowing the next interval to submit the confirming OCR frame.
- Added video seek listeners and a time-discontinuity fallback that hide stale subtitles and reset candidate/duplicate state without unloading WebGPU or translation models.
- Added seek sequence propagation so OCR results captured before a seek are ignored after the timeline changes.
- TypeScript check, Vite production build, and MV3 CSP scan passed across ten JavaScript files. Manual repeated ±10-second seek testing remains.
- `pnpm test` itself could not start because the bundled pnpm again attempted a registry fetch and non-interactive modules purge; its three underlying local checks passed.

## 2026-07-15 — Fast/context translation routing

- Replaced the Nano-refinement checkbox in settings and popup with `빠른 번역 — Translation API` and `문맥 번역 — Gemini Nano`, including migration from the previous stored checkbox.
- Added pair-specific Gemini Nano sessions and structured direct subtitle translation for supported source/target pairs. JA→EN now uses direct Nano in context mode; JA→KO retains Japanese classification/normalization followed by Translation API.
- Kept the Translation API session ready in both modes and added fallback for Nano absence, unsupported languages, unavailable models, session errors, invalid JSON, changed line counts, and changed numeric sequences.
- TypeScript check, Vite production build, and MV3 CSP scan passed; CSP scan covered ten JavaScript files.
- `pnpm test` could not start because the bundled pnpm attempted a registry fetch and modules purge in a non-interactive restricted environment. The three underlying local validation steps passed without modifying dependencies.

## 2026-07-15 — Optional Gemini Nano classification and Japanese refinement

- Added a shared Nano module with Japanese session options, structured JSON output, four subtitle kinds, and line/language/numeric validation.
- Added explicit settings-page Nano availability, download progress, warm-up validation, prepared state, and enable/disable control.
- Added a popup quick toggle that requires successful preparation before enabling.
- Passed source language and Nano preference through content → service worker → offscreen messages.
- Generalized Translator session caching by source/target language pair.
- Added optional offscreen Japanese normalization before line-by-line Translation API calls.
- Nano is bypassed for unsupported source languages, missing Prompt API, non-ready models, creation failures, and invalid model output; none of these fallback cases stop translation.
- Local validation passed: TypeScript check, Vite production build, and MV3 CSP scan across ten JavaScript files.
- Manual Chrome testing remains for model preparation, offscreen Prompt API availability, latency, and real schedule-caption quality.

## 2026-07-15 — Event-driven subtitle and ready-status lifetime

- Removed the interval-based subtitle expiry timer.
- A confirmed translation now remains until a new confirmed subtitle replaces it; two consecutive empty OCR frames hide it when no next subtitle appears.
- Pipeline-ready/loading status is now cleared by the first subtitle or empty OCR result instead of a 1.6-second ready timer.
- Stop feedback retains its short user-action timeout and errors remain persistent.
- Local validation passed: TypeScript check, Vite production build, and MV3 CSP scan across nine JavaScript files.

## 2026-07-15 — False OCR suppression and player-bound subtitle overlay

- Raised the PP-OCRv6 recognition threshold from 0.45 to 0.60 and retained item scores long enough to discard low-confidence or one-character noise.
- Added conditional temporal confirmation: ambiguous, short, or kana-free candidates need two identical observations; strong Japanese sentence candidates remain immediate.
- Added two-empty-frame removal and an interval-aware expiry timer so stale translations no longer remain indefinitely.
- Removed per-frame “model already in memory” status messages.
- Split status notifications from subtitles, auto-hide successful ready messages, and attach a compact translated-text-only overlay to the YouTube player above the controls.
- `pnpm test` could not start because the bundled pnpm attempted a network reinstall of the pinned pnpm 11.7 package in a non-interactive shell.
- Equivalent local validation passed without changing dependencies: TypeScript check, Vite production build, and MV3 CSP scan across nine JavaScript files.
- Manual Chrome retest remains required on the three reported scenes.

## 2026-07-14 — YouTube video-frame crop pipeline

- Replaced `captureVisibleTab` with `canvas.drawImage(video, ...)`; removed the old capture timer, viewport screenshot crop, and toolbar permission start path.
- Added a full-frame crop UI with drag selection, lower-35% default, confirm/cancel controls, playback pause/resume, and normalized crop coordinates.
- Added concurrent offscreen OCR and Translator initialization during crop selection.
- Added preflight checks for both the Small OCR download and the selected Translator language pack; missing assets now redirect to settings before frame selection.
- Added repeated encoding of only the selected video region and retained duplicate subtitle suppression plus line-by-line translation.
- Refactored the service worker into an offscreen/message router with a creation mutex and per-tab in-flight suppression.
- Removed `chrome.storage` from offscreen; status now travels only through `chrome.runtime`, while the service worker stores the latest detailed error.
- Added explicit try/catch stages and stack propagation for frame capture/encode/decode, OCR initialization/prediction, Translator initialization/translation, crop selection, and overlay handling.
- Updated the Windows 7 popup and settings instructions for the crop flow; recorded prepared Translator languages.
- Removed unused `activeTab` and `scripting` permissions. Static checks confirm no `captureVisibleTab`, old capture messages, or offscreen `chrome.storage` remain.
- Automated verification passed: TypeScript, Vite production build, and CSP scan across nine JavaScript files.

## 2026-07-13 — Root-cause review of probe vs YouTube path

- Compared the successful visible probe with the service-worker/offscreen YouTube pipeline without changing implementation code.
- Found a concrete Chrome Offscreen API violation: current `publishRuntimeStatus()` uses `chrome.storage.session` inside the offscreen document even though only `chrome.runtime` extension APIs are supported there.
- In the current version this call happens before `PaddleOCR.create()`, explaining why the model can remain at a loading message without actually starting initialization.
- Found the same class of issue in the earlier preparation handler, where `chrome.storage.local` ran after initialization and could turn a successful initialization into an unreported failure.
- Conclusion: isolate and fix the offscreen messaging boundary before revisiting model caching, YouTube capture, crop, translation, or overlay.

## 2026-07-13 — Observable OCR preparation pipeline

- Split persistent `ocrAssetsStatus`/message from session-only `ocrMemoryStatus`/message.
- Settings preparation now downloads, initializes for WebGPU verification, records cached assets, disposes the temporary instance, and does not silently warm the offscreen runtime.
- Player-bar OCR now redirects to model preparation when assets are missing; otherwise it creates/reuses the offscreen document and explicitly loads Small into WebGPU memory.
- Popup reports download and memory status separately and listens for live runtime status updates.
- Capture start now refuses to proceed unless the current offscreen document reports memory-ready; stale ready state is reset when a new offscreen document is created.
- Added compatibility migration for an earlier successful `ocrRuntimeStatus=ready` record without letting a later asset error be mistaken for success.
- Automated verification passed: TypeScript, Vite production build, and CSP scan across nine JavaScript files.

## 2026-07-13 — Windows 7 tabbed popup and single player control

- Replaced the four YouTube player controls with one `OCR` popup button.
- Rebuilt the action popup with 7.css and four functional tabs: execution, translation, recognition, and information.
- Added launch-source detection. A player-opened popup no longer attempts unauthorized capture; a directly toolbar-opened popup can start or stop OCR with `activeTab`.
- Kept stop available from a player-opened popup when OCR is already active because stopping does not require a new capture grant.
- Added persistent target-language and interval controls, Small model status, and links to the full settings page.
- Removed the failed automatic popup-to-capture bridge and updated user instructions.
- Automated verification passed: TypeScript, Vite production build, and CSP scan across nine JavaScript files.

## 2026-07-13 — Player-bar activeTab bridge

- Diagnosed the reported difference: opening settings via the toolbar action incidentally granted `activeTab`; clicking the injected YouTube control did not.
- Added a minimal action popup. A player-bar start stores a short-lived request, opens the popup, starts OCR after popup activation, and closes the popup. A normal toolbar click offers `OCR 시작` and `세부 설정`.
- Kept the existing permission set; `<all_urls>` and `tabCapture` were not added.
- Updated the settings instructions to match the direct player-bar flow.
- Verification passed using the exact underlying steps of `pnpm test`: TypeScript check, Vite production build, and CSP scan across nine JavaScript files.
- The bundled pnpm 11.11 runner attempted to auto-install the project-pinned pnpm 11.7 and could not complete without network/TTY; direct local binaries verified the same three commands without modifying dependencies.
- Manual Chrome verification remains: reload `dist/`, reload YouTube, and click `OCR ▶` without opening settings first.

## 2026-07-11 — MV3 CSP diagnosis and fix in progress

- Reproduced from the user's extension console: `EvalError` in `probe.js` because `unsafe-eval` is not allowed.
- Traced the bundled code to `@techstark/opencv-js` 4.10.0's Emscripten `createNamedFunction` helper.
- The helper uses `new Function("body", ...)` only to create a debug-friendly function name.
- Replaced that helper at build time with a normal closure that preserves `body.apply(this, arguments)` behavior.
- The first final-bundle scan found a second Emscripten fallback that generated a `dynCall` wrapper with `new Function`.
- Replaced that fallback with a rest-argument closure that calls the same `dynCall(rawFunction, ...args)` operation.
- Added a post-build scan for string-based `Function`, `eval`, and remote JavaScript URLs.
- Automated verification: `pnpm test` passed (TypeScript check, production build, and CSP scan of three final JavaScript bundles).
- Manual verification still required: reload unpacked `dist/`, run Small and Medium, and confirm the extension console remains free of CSP errors.

### Manual Medium retest

- Initialization succeeded in about 6.8 s with detection and recognition providers both set to WebGPU.
- OCR then failed with `Cannot construct Mat due to unbound types: i`.
- Working diagnosis: the CSP-safe rest-argument `dynCall` replacement did not preserve Emscripten's fixed function arity used during Embind/OpenCV type registration.
- Corrective build: replaced it with explicit wrappers for 0–8 arguments; `pnpm test` and the three-bundle CSP scan pass.
- Corrective manual retest: pending.
- Second manual retest still raised CSP `EvalError`, now through `Nn(Function, ...)` while Embind generated a method invoker.
- This earlier CSP scan was incomplete because it detected direct `Function("...")` calls but not passing the constructor to a helper for indirect invocation.
- Strengthened the scan to detect `helper(Function, ...)` patterns.
- Conclusion: stop patching isolated generated helpers; replace the OpenCV artifact with one compiled using Emscripten's CSP-supported flags.
- User approved the custom build toolchain download.
- Downloaded OpenCV 4.10.0 and Emscripten SDK into ignored project-local `.toolchain/` directories.
- Pinned Emscripten 3.1.64 for OpenCV 4.10 compatibility.
- Added a reproducible build script using `DYNAMIC_EXECUTION=0`, `EMBIND_AOT=1`, SIMD, separate WASM, and only the OpenCV functions used by PaddleOCR.js 0.4.2.
- User requested that the custom toolchain direction stop and that the exact `Nn -> e.apply` failure be revisited.
- Stopped the remaining CMake/Ninja processes from the interrupted custom build.
- Confirmed `e` is the JavaScript `Function` constructor and `t` contains generated source, so changing only the call syntax would still violate CSP.
- Replaced the calling `craftInvokerFunction` implementation with Emscripten's CSP-mode closure algorithm while leaving normal `Nn` object construction unchanged.
- Verified the built `Pn` no longer calls `Nn(Function, ...)`; TypeScript, production build, and the direct CSP scan pass.
- Next manual test failed during OpenCV startup with `Unsupported dynCall arity without unsafe-eval: 9`.
- Removed the artificial fixed-arity switch. The CSP-safe wrapper now forwards arbitrary arguments with rest/spread syntax.
- The ONNX Runtime messages about shape-related nodes assigned to CPU remain expected performance warnings, not failures.
- The next OCR run reported a CSP message only inside the page log, without a stack.
- Updated diagnostics to print captured errors with their original stack in DevTools and to record unhandled Promise/global errors with name, message, stack, and cause.
- The captured stack identified `rotatedRectPoints -> br -> Nn(Function, ...)`, corresponding to Emscripten's `__emval_get_method_caller`.
- Replaced only that generated method-caller factory with a CSP-safe closure that preserves pointer reads, method invocation, temporary-object deletion, and return-value conversion.
- Re-enabled detection of indirect `helper(Function, ...)` calls in the final bundle scan.
- User confirmed local Small OCR succeeds through WebGPU.
- Removed 7.css from the technical probe bundle and replaced its decorative Windows 7 styling with a small neutral diagnostic stylesheet. The dependency remains available for the final user-facing interface.
- Added a manual YouTube capture validation flow: clicking the extension action on a watch page captures the visible tab, records the largest visible video rectangle, stores the capture in session-only extension storage, and opens the probe.
- The probe originally cropped the lower 45% of the visible video into the existing OCR canvas. No frame image is persisted to disk or sent to an external image API.
- Real YouTube Medium result: correctly recognized `臨時列車扱いだからか駅案内放送で列車名は対応していない` and `この列車は2両です` from two visible lines.
- Providers: detection WebGPU and recognition WebGPU. Initialization: about 20.2 seconds. OCR: about 2.8 seconds, meeting the under-5-second target.
- Added `white-space: pre-wrap` so recognized line breaks remain visible in the result table.
- Real YouTube Small result: correctly recognized both subtitle lines but added `特志`, a false reading of the unrelated upper LED sign `特急`.
- Small providers: detection WebGPU and recognition WebGPU. Initialization: about 0.59 seconds. OCR: about 0.18 seconds.
- Comparison: Small is dramatically faster and suitable as the default, provided spatial subtitle-cluster filtering removes unrelated scene text; Medium remains the accuracy fallback.
- User confirmed Small consistently returns the upper false positive because the LED sign is inside the crop, not because line display is merging results.
- Reduced the experimental crop from the lower 45% to the lower 35% before adding more complex spatial filtering.
- Lower-35% Small retest succeeded: only `臨時列車扱いだからか駅案内放送で列車名は対応していない` and `この列車は2両です` remained; the unrelated `特志` result disappeared.
- Added session-only duplicate subtitle detection keyed by YouTube URL and normalized OCR text. Identical text within 10 minutes is marked so future translation and display updates can be skipped.
- Manual duplicate retest passed: the second OCR of the same subtitle displayed `중복 자막 감지`.

- Added the Chrome 138+ Translator API validation UI for `ja`→`ko`: feature detection, availability reporting, user-initiated creation, language-pack download progress, translation latency, and non-blocking fallback to OCR-only mode.
- First real translation completed in about 86 ms but fused two lines with `하지만` and produced unnatural railway terms. Changed translation to sequential line-by-line calls with `。` completion and preserved line breaks in Korean output.
- User declined a terminology dictionary and requested that Gemini Nano be evaluated as a contextual translation-review layer.
- Work paused intentionally at the usage-limit boundary. No Gemini Nano code has been added yet.
- Work resumed. Gemini Nano remains deferred because Korean is not in Chrome's current official model language list; Translator API is confirmed as the MVP translation engine.
- Automatic Chrome UI testing was unavailable in this session, so the line-by-line translation requires one manual extension retest.
- Manual line-by-line retest passed: the Korean output remained as two separate sentences instead of being joined with an invented conjunction.
- Added an automatic-mode prototype. The extension action toggles capture on the active YouTube watch tab; an offscreen document requests one capture per second, initializes PP-OCRv6 Small once, crops the lower 35%, suppresses duplicates, attempts local ja→ko translation, and returns Japanese/Korean text to a minimal page overlay.
- Automatic mode stops if the tab becomes inactive, closes, or the action is clicked again. YouTube access is declared explicitly; frames remain local and session-only.
- Automated verification passed: TypeScript, multi-entry Vite build, and CSP scan across six final JavaScript bundles. Manual Chrome runtime verification is pending.
- User reported that automatic mode appeared unable to obtain the OCR model and correctly noted that there was no visible download/status page.
- Added a 7.css settings page with explicit Small OCR preparation, persistent status/error display, user-initiated Translator language-pack preparation, target language and interval settings, privacy instructions, and a link to the technical probe.
- Added YouTube player-bar controls for OCR toggle, JA→KO/JA→EN, 1/2/3-second intervals, and settings. The extension action now opens settings while granting only temporary active-tab permission for that YouTube tab.
- Automated verification passed after the UX revision: TypeScript, Vite build with settings/offscreen/probe/content/background entries, and CSP scan across eight JavaScript bundles.
- Manual settings test stalled at `다운로드 및 WebGPU 초기화 중` with no model requests in that page's Network panel, showing that the offscreen-only preparation message was not observable/reliable enough.
- Changed the settings button to execute `PaddleOCR.create()` and `initialize()` directly, identical to the successful probe path. It now shows download, unpack/WebGPU stages, stores the exact error/stack on failure, disposes the temporary instance, then warms the offscreen runtime in the background.
- Automated verification passed after the fix: TypeScript, production build, and CSP scan across seven JavaScript bundles.

## Earlier probe evidence

- Chrome 150 reported a secure, cross-origin-isolated WebGPU environment on an NVIDIA Turing adapter.
- PP-OCRv6 Small: initialization about 1.2 s, first OCR about 4.5 s, warm OCR about 82 ms.
- PP-OCRv6 Medium: initialization about 6.7 s, first OCR about 2.55 s, warm OCR about 132 ms.
- Both selected WebGPU for detection and recognition and recognized the two-line Japanese test image.
- ONNX Runtime assigned some shape operations to CPU; this was treated as an expected fallback, not a WebGPU failure.
# 2026-07-21 — Balanced translation and subtitle-anchor filtering

- Added deterministic difficult-caption routing. Four regression cases verify that ordinary Japanese bypasses Nano while Latin-token, schedule, and low-confidence captions request it.
- Moved Nano plan lookup after OCR acceptance and stopped pipeline startup from awaiting Nano readiness. Nano warms in parallel while ordinary captions can translate immediately through Translation API.
- Added anchor-aware block preference plus confirmation for genuine position changes. Two new spatial regressions cover a large `Smoking Area` sign and an upper-screen relocation.
- Renamed the interface option to `균형 번역 — 필요할 때 Gemini Nano` and explained its fallback behavior.
- Verified TypeScript, 7 subtitle reconstruction cases, 4 translation-routing cases, the Vite production build, and the Chrome MV3 CSP scan across 10 JavaScript files.
- The required `pnpm test` wrapper could not start because the bundled pnpm attempted a registry metadata fetch and a non-interactive modules purge. Its underlying type, regression, build, and CSP commands all passed directly without changing dependencies.
# 2026-07-21 — TranslateGemma 4B browser probe

- Added Transformers.js 4.0 and an explicit q4 WebGPU TranslateGemma experiment to the neutral technical probe only.
- Added a 3.1GB warning, aggregate download progress, JA→KO example input, initialization and translation timings, local output, GPU disposal, and exact-model cache deletion.
- Added Hugging Face model-data host permissions. No remote executable code was allowed; the locally bundled Transformers.js chunk passed the strengthened MV3 CSP scan.
- Explicitly ignored Node-only `onnxruntime-node` and `sharp` build scripts because the Chrome extension uses neither dependency at runtime.
- Verified TypeScript, 7 reconstruction cases, 4 routing cases, Vite production build, and CSP scan across 11 JavaScript files. The 3.1GB model itself was intentionally not downloaded automatically; both GPUs require manual benchmark runs.
- The required `pnpm test` wrapper again stopped before project scripts because the bundled pnpm tried to fetch a different pnpm release and purge modules without a TTY. All underlying check/build commands passed directly with the installed local binaries.
# 2026-07-22 — Production fast/quality translation integration

- Extracted a shared TranslateGemma 4B q4 WebGPU wrapper used by both the technical probe and live offscreen processing.
- Replaced the user-facing Gemini Nano balanced choice with fast Translation API and high-quality TranslateGemma modes in settings and popup.
- Added explicit 3.1GB model preparation with progress, a real verification translation, persisted readiness, GPU release after preparation, and exact-model cache deletion with confirmation.
- Connected high-quality mode to the YouTube pipeline with one persistent TranslateGemma instance and per-caption Translation API fallback. Added actual-engine and fallback trace events.
- Preserved serialized active-frame plus latest-frame queue behavior so slower high-quality translation cannot accumulate every captured frame.
- Migrated old Nano selections to fast mode and removed Nano from the content/background/offscreen live message route.
- Verification passed: TypeScript, 7 subtitle reconstruction cases, 4 legacy routing cases, Vite production build, and MV3 CSP scan across 12 JavaScript/module files.
- `pnpm test` stopped before running project scripts because the bundled pnpm attempted a registry fetch and non-interactive modules purge; the same underlying commands passed directly.

# 2026-08-05 — Restore the development environment on the second PC

- Reinstalled all dependencies from `pnpm-lock.yaml` with `pnpm install --frozen-lockfile`; the copied `node_modules` links containing the previous PC's absolute path were replaced.
- Added `enable-global-virtual-store=false` to `.npmrc` so pnpm 11.9 matches the imported workspace state and does not trigger a non-interactive reinstall before scripts.
- Rebuilt `dist` from the restored workspace.
- Verification passed with `pnpm test`: TypeScript, 8 subtitle reconstruction cases, 4 translation-routing cases, 4 proper-noun probe cases, Vite production build, and MV3 CSP scan across 13 JavaScript files.

# 2026-08-05 — Verify the installed system Node.js

- Confirmed Node.js 24.19.0 at the standard Windows installation path and confirmed that the machine PATH includes the Node.js directory.
- Ran `pnpm test` with the installed system Node.js instead of the Codex-bundled runtime. TypeScript, 8 subtitle reconstruction cases, 4 translation-routing cases, 4 proper-noun probe cases, production build, and MV3 CSP scan across 13 JavaScript files all passed.
