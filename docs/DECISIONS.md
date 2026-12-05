# Decision log

This file records durable decisions, not a chat transcript.

## 2026-12-05 — Subagent review: fix the server crash, guard the runner by settings, defer the rest

- Decision: three read-only reviewer subagents (correctness, security, deploy) produced 12 findings (`evidence/review_findings.md`). Fixed A test-first (rule 7: an unparsable request URL such as `//` returned no response and restarted the container; the handler now parses the raw URL and answers 400). Handled C by settings: before the repo is made public, require approval for outside-contributor workflow runs, keep `run.cmd` running only while deploying, and remove the runner after submission.
- Deferred with reasons: B/H deploy rollback edge cases and G run ordering (single developer, deploys verified); D Korean unit numbers and E unchanged non-Japanese lines (both fail safe to the marked `[원문]` source); F offscreen re-validation, J owner allowlist, K size cap (catalog server is local-only); L other dtypes (the app downloads one dtype). I (WSL bash) rejected: Git Bash is first on PATH and deploys succeeded.
- Reason: the user chose a minimal fix set because HW6 requires a review with fixes and a report, not every finding fixed.
- Alternatives rejected: fixing every finding before submission; ignoring C, which would expose this PC once the repo is public.

## 2026-12-05 — Deploy on a self-hosted runner with a health-checked swap

- Decision: the `deploy` job runs on a GitHub Actions self-hosted runner on the developer PC (Docker Desktop), matching the HW6 tutorial, whose secrets are only Docker Hub credentials. `scripts/deploy.sh` swaps one container (`vt-catalog`, host port 80), requires `/health` to report the new commit within 60 s, and otherwise restarts the previous image and fails the job.
- Images are tagged with the commit SHA and `latest`; rollback uses the previous container's exact image reference.
- Build and deploy run only on pushes to `main` after `test` passes; `test` and `build` use GitHub-hosted runners.
- Risk: in a public repository, a pull request can edit the workflow to target the self-hosted runner. Keep GitHub's approval requirement for outside contributors and remove the runner after the course.
- Alternatives rejected: an SSH-reached VM (no VM in the course setup; needs three more secrets); a hosted PaaS (new account and service-specific config).
## 2026-12-05 — Dependency-free catalog server; catalog updates ship by PR

- Decision: the server is `node:http` plus Node 24 type stripping, with no npm dependencies or `@types/node`; `server/` is not typechecked by `tsc` and is covered by `scripts/check-server.mjs`.
- The catalog lives in `src/bundled-catalog.ts`; the server serves it and the extension bundles it as the fallback. Updating the catalog = edit, PR, CI, redeploy.
- The server refuses to start when no entry is valid, so a broken catalog fails the post-deploy `/health` check and triggers rollback.
- Alternatives rejected: a separate `catalog.json` shared by both (extra refactor for no current benefit); a volume-mounted, hand-edited catalog (bypasses tests and review).

## 2026-12-05 — Pin catalog models by repo and revision, with a fixed download host

- Decision: a catalog entry is `{ id, label, repo, revision, dtype, sizeBytes }`. `repo` must be a Hugging Face `owner/name`; `revision` must be a 40-hex commit; `dtype` is one of `q4`, `q4f16`, `fp16`; `sizeBytes` is a positive number. Invalid entries are discarded individually with their index and reason; a repeated `id` keeps the first.
- The download host (`huggingface.co`) is fixed in extension code. The catalog never carries URLs, so a changed or compromised catalog cannot redirect downloads to another host.
- Validation lives in `src/catalog.ts`, shared by the extension and the server.
- Replaces the HW6 plan's per-file SHA-256 and domain allowlist: transformers.js downloads several files per model repo, so one file hash cannot verify a model. A pinned commit gives the same "files cannot change" guarantee.
- Alternatives rejected: per-file hash lists (large, fragile on model updates); URLs with a domain allowlist (more parsing surface than an `owner/name` pattern).

## 2026-12-05 — Show a marked source caption after one failed retry

- Decision: each caption gets at most two model calls (editable prompt, then official format). Empty output, a thrown error, or a `checkTranslation` rejection (`untranslated`, `missing_number`) triggers the retry. If the second attempt also fails, the caption is shown as `[원문] <Japanese>` with the last reason traced (`SOURCE_FALLBACK`).
- A fallback caption is never stored as previous-caption context.
- Scope: per caption only. Model load/initialization failure still stops recognition with an error, as before.
- Replaces: the 2026-07-22 "no fallback, report the error" behavior for per-caption failures. The fallback is visible (marked), not a silent engine switch, so failures stay diagnosable. Error counts will be shown in the popup (HW6 stage 3).
- Risk: a persistent GPU fault now shows marked source captions instead of stopping; the visible error count is the mitigation.
- Alternatives rejected: unmarked source text (hides failures); stopping on every caption error (HW6 requires the product to keep working when the LLM fails).

## 2026-12-04 — HW6: local-only extension plus a Docker model-catalog server

- Decision: submit this project as HW6 (Product-Level Development with TDD, due 2026-12-09). The product stays a Chrome-only lite extension; OCR and translation run 100% in the user's browser on WebGPU.
- Server role: a TypeScript/Node container serves only the model download catalog (id, URL, size, hash) and `/health`. The catalog is maintained and updated on the Docker server. Model files are never stored on the server; the browser downloads them from the listed host into its own cache.
- Privacy: no caption text, frames, or user data leave the browser. The server sees only catalog requests.
- DevOps: GitHub Actions runs `pnpm test` first; image build (push to Docker Hub) and SSH deploy to the VM depend on it. Deploy waits for `/health` to report the new commit and rolls back otherwise.
- LLM requirement: the in-browser translation model is the product's LLM call. Its output is validated in extension code and failures fall back to a defined behavior instead of a silent engine switch.
- Catalog fallback: if the server is down or returns an invalid catalog, the extension uses a catalog bundled at build time.
- Model choice: the live model may be replaced (candidate: PLaMo 3 Translate 2B WebGPU port, about 1.5GB) only if a side-by-side probe on the fixed corpus beats TranslateGemma 4B.
- Alternatives rejected: ChatKHU or another cloud LLM (breaks local-only processing); running the LLM in Docker on the VM (captions would leave the browser, and a CPU VM is too slow for live subtitles); serving the catalog only from GitHub (no Docker deployment for the HW6 DevOps requirement).

## 2026-08-05 — Keep pnpm's virtual-store behavior portable across PCs

- Decision: set `enable-global-virtual-store=false` in the project `.npmrc`.
- Reason: pnpm 11.9 defaults to a different virtual-store mode than the imported workspace state, which caused non-interactive commands to attempt an unnecessary reinstall before every script. Keeping the virtual store inside the project matches the existing workspace state and avoids machine-specific links.
- Alternative rejected: committing `node_modules` or changing the lockfile to accommodate one PC. Dependencies remain reproducible from `pnpm-lock.yaml`.

## 2026-07-23 — Prefer proper-noun identity over contextual guessing

- Decision: strengthen the default TranslateGemma subtitle prompt so every output proper noun must correspond to the same item explicitly written in the current subtitle.
- Context isolation: a name appearing only in the previous subtitle must not be carried into the current translation. Previous context remains available for grammar and continuity only.
- Failure preference: forbid replacement with a more familiar, nearby, or contextually plausible name. A conservative rendering of the written source is preferable to inventing a different entity.
- Custom-prompt compatibility: repeat the essential no-substitution and no-context-import constraints in the code-owned output contract, while leaving all other translation behavior editable in the external prompt.
- Scope: this is prompt-level mitigation only. Do not restore the removed broad Japanese-name marker system, which previously produced mixed-language output and larger meaning errors.
- Evidence: OCR correctly read `東京～品川` but TranslateGemma rendered the destination as `신주쿠`, an entity absent from the source.

## 2026-07-23 — Use an editable, bounded TranslateGemma subtitle prompt

- Decision: package the default subtitle instructions as a plain-text file and allow a local settings-page override with explicit save and default-reset controls.
- Safety boundary: keep Gemma role/control tokens and current/previous subtitle field construction in code. Reject reserved control tokens, empty instructions, and instructions longer than 6,000 characters.
- Context: translate each accepted subtitle immediately. Supply at most one successfully translated previous subtitle as reference for five seconds on the same video, and require output for only the current subtitle.
- Line handling: preserve OCR line breaks in the input. Ask the model to treat them as visual evidence rather than unconditional sentence boundaries, joining grammatical continuations and retaining independent labels or sentences.
- Lifecycle: clear context on seek reset, video-state reset, and pipeline release. A prompt edit takes effect on the next translation without reloading the model.
- Extension API boundary: read and cache the local prompt in the service worker, then pass the resolved string to the offscreen document with each dispatched frame. Offscreen must not call `chrome.storage` because Chrome exposes only `chrome.runtime` there.
- Translation safety: preserve TranslateGemma's official translator wording around the editable rules. If the prompted output is identical to the Japanese source, or Japanese remains without any expected target script, retry once using the model's official structured format and record a privacy-safe fallback trace.
- Context fallback: represent the previous subtitle as an alternating user/assistant turn before the current structured translation request. Do not include or log caption text in diagnostics.
- Reason: waiting for a full sentence harms real-time display, while translating every fragment without context can produce unnatural continuations. One bounded previous-caption reference is the smallest compromise.
- Alternative rejected: putting instructions directly inside TranslateGemma's structured `text` field, because its official template defines that field as text to translate and may translate the instructions themselves.

## 2026-07-23 — Stop recognition when the owning page leaves

- Decision: stop a tab's recognition session when its load status changes to `loading`, when the tab closes, or when the content script reports `pagehide`.
- Implementation: centralize cleanup in the service worker and use both the tab lifecycle event and page signal without requesting another extension permission.
- In-flight work: do not attempt to interrupt a WebGPU inference halfway through. Remove the tab from the active set so its eventual result is discarded, then release offscreen resources when the frame settles.
- Reason: reloads and cross-site navigation destroy the subtitle UI but previously left the background recognition session and model lifetime active.
- YouTube SPA correction: tab `loading` events do not cover YouTube's client-side video changes. Pin the normalized video key when recognition starts, stop on `yt-navigate-finish` or history movement when that key changes, and repeat the comparison before every capture as a fallback.

## 2026-07-23 — Do not cache packaged ORT WASM in Cache Storage

- Decision: set Transformers.js `useWasmCache` to false while retaining `useBrowserCache` for remote TranslateGemma model assets.
- Reason: Cache Storage rejects request keys using the `chrome-extension://` scheme, but the asyncify WASM and module are already versioned files bundled under `dist/ort` and do not need another cache layer.
- WebGPU warning: omit the app's explicit `powerPreference` request in offscreen initialization. Dependency-internal warnings may remain on Windows and are informational because Chromium currently ignores that option there.

## 2026-07-22 — Make crop selection revisable without model reload

- Decision: while OCR is active, clicking the main player control opens the selector with the current rectangle. Cancel resumes the old rectangle; confirm replaces it. A separate stop control ends recognition.
- Memory: retain one normalized rectangle per YouTube video in content-script memory for ten minutes. Do not persist crop geometry to disk or extension storage.
- Runtime: pause only the capture timer during re-crop. Keep PP-OCRv6 and TranslateGemma resident, reset stale frame state, and resume immediately after selection or cancellation.
- UI: show the existing rectangle, geometry percentages, a lower-screen default reset, explicit cancel/confirm buttons, and Escape/Enter keyboard actions.
- Optimization: cache the active target language rather than reading storage on every frame; apply language changes in memory and interval changes by replacing only the timer.
- Reason: re-cropping is a frequent correction action and should preserve user context without paying model initialization cost or losing the previous working area.

## 2026-07-22 — Remove Japanese-name preservation from live translation

- Decision: delete the suffix/context extractor and marker protection layer. Send each reconstructed Japanese caption directly to TranslateGemma exactly once.
- Keep: retain the independent numeric-only OCR noise filter because it removes unrelated screen digits before translation without rewriting language.
- Remove: no name markers, source-script restoration, generic-term exclusions, marker validation, or second inference after marker damage remain in the live route.
- Reason: broad name preservation caused frequent mixed Japanese/Korean subtitles and degraded overall meaning. Direct model output is more consistent even when some proper-noun readings are imperfect.
- Supersedes: the two immediately preceding decisions about cross-domain Japanese-name preservation and generic-term exclusions.

## 2026-07-22 — Prefer missed protection over untranslated generic Japanese

- Decision: treat suffix-based name detection as fail-closed. Known generic transport/location terms are translated normally even when they end in `駅`, `線`, `号`, `便`, or `交通`.
- Initial exclusions include terminal/origin/intermediate station categories, route/branch terms, symbols and numbers, generic airports/ports, public/regional transport, and generic mail/flight/service terms.
- Evidence: `227系Uraraでは基本的に終着駅が所属する路線記号が使用されるので` previously protected `終着駅`, `路線`, and `記号`, producing a mixed Japanese/Korean subtitle. The same source now extracts no protected spans.
- Tradeoff: a rare real name identical to a generic term may not be protected. This is preferable to routinely leaving ordinary Japanese vocabulary untranslated.

## 2026-07-22 — Preserve high-confidence Japanese names across domains

- Decision: protect source-script names before TranslateGemma using exact local markers, then restore the original Japanese text after translation.
- Coverage: transport names (`駅`, `線`, `号`, `便`), administrative areas, facilities, companies/organizations, quoted works and products, events, uppercase model identifiers, movement expressions such as `東京発`, destination cues such as `次は西大井`, and arrow routes such as `有楽町→二俣川`.
- Generality: the extractor is domain-neutral and suffix/context driven; it does not contain a railway station dictionary or require per-video user updates.
- Safety: choose longest non-overlapping spans. If any marker is missing or duplicated, reject that output and perform one ordinary TranslateGemma inference rather than displaying corrupted placeholders.
- Privacy: record only protected counts, categories, and whether fallback occurred. Never persist detected names or caption text.
- Tradeoff: unsuffixed names without a strong context cue remain model-controlled, while adding a full morphological name dictionary is deferred to avoid a large dependency and broad false positives.

## 2026-07-22 — Remove conservative numeric-only OCR noise

- Decision: discard an OCR line only when NFKC normalization and whitespace removal leave two or more digits and nothing else.
- Preserve: keep times, dates, counters, vehicle names, and schedules whenever punctuation or Japanese/Latin text is present, including `2004年`, `5駅`, and `07:47発`.
- Placement: apply the rule before subtitle reconstruction and TranslateGemma input, and record only the removed-line count in the privacy-safe trace.
- Reason: the observed phone display produced separate `120140` and `90` lines inside the selected subtitle block. A broad numeric filter could damage legitimate railway captions, so the first rule is intentionally narrow.

## 2026-07-22 — Temporarily use TranslateGemma 4B as the only live translator

- Decision: simplify the actual YouTube runtime to TranslateGemma 4B q4 only. Remove M2M100, Chrome Translation API, and Gemini Nano from user-facing selection and live pipeline routing.
- Failure policy: do not silently change translation behavior. Gemma initialization or caption failure is shown as an error, and no fallback engine is invoked.
- Lifecycle: require explicit model preparation, keep one Gemma instance resident for the active session, and dispose it when the offscreen pipeline is released. Preserve the downloaded cache until the user explicitly deletes it.
- UX: show a fixed TranslateGemma label instead of a translation-engine selector. Require both OCR and Gemma readiness before crop selection can proceed.
- Diagnostic boundary: retain comparison engines only in the neutral technical probe. They are not production choices and cannot be reached from the live YouTube route.
- Reason: the user wants to measure TranslateGemma in isolation before adding another cross-browser model. A single engine makes quality, latency, memory, and failure evidence attributable.
- Alternative deferred: M2M100 or another compact permissively licensed translator may be reconsidered after this isolated trial.

## 2026-07-22 — Make an external WebGPU translation model the cross-browser default

- Decision: use M2M100 418M q4 as the default local translator, keep TranslateGemma 4B as an explicit high-quality option, and demote Chrome Translation API to an optional Chrome-only engine.
- Browser support: both external models run through bundled Transformers.js and WebGPU, so Edge does not depend on Chrome's `Translator` or `LanguageModel` globals.
- Download control: M2M100 is never downloaded implicitly from the settings page; the user explicitly starts the approximately 1.3GB preparation and may delete only that model's cache.
- Fallback: TranslateGemma falls back to M2M100. M2M100 may use Translation API only as a final fallback when that API exists; Edge reports an actionable error instead of referencing a missing global.
- Memory: do not keep M2M100 resident while a healthy TranslateGemma instance is active. Load M2M100 only after a Gemma failure.
- Nano isolation: Gemini Nano proper-noun correction continues only in the explicitly selected Translation API mode and never intervenes in either external model.
- Model selection evidence: M2M100 directly supports Japanese and Korean, has a Transformers.js ONNX conversion, is small enough for 8GB GPUs, and its base model is MIT licensed.
- Alternatives rejected: NLLB-200 distilled 600M is CC-BY-NC-4.0; HY-MT1.5's community license expressly does not apply in South Korea; the available direct Japanese-Korean hobby model uses a browser-unfriendly custom tokenizer/encoder-decoder stack and non-commercial training data.
- Remaining gate: M2M100 is a portability baseline. Its actual subtitle quality and latency must be measured before public distribution.

## 2026-07-22 — Apply Nano name correction only to the default Translation API path

- Decision: the default mode is Translation API with optional prepared Gemini Nano used only to extract place, route, vehicle, service, and organization names. TranslateGemma never invokes Nano.
- Responsiveness: show the first Translation API result immediately; build a per-video glossary asynchronously for repeated names rather than waiting 0.75–2.4 seconds on every new caption.
- Queue bound: allow one active Nano job and replace all waiting work with the latest caption, mirroring the bounded OCR approach.
- Cache: key glossaries by normalized YouTube video URL and target language, keep at most 100 mappings and 200 analyzed captions, expire after ten minutes, and clear on pipeline release. Do not persist text.
- Safety: accept only exact source substrings, reject generic counter/transport nouns, and use cached mappings only when every ASCII protection marker survives exactly once. Otherwise keep the ordinary Translation API output.
- Mode isolation: switching to TranslateGemma cancels pending enrichment, clears glossaries, destroys the Nano base session, and disables new Nano work. A Gemma failure uses pure Translation API fallback.
- UX/download: Gemini Nano preparation remains an explicit settings action. Missing, evicted, unsupported, or failed Nano never blocks OCR or baseline translation.
- Reason: the five-case probe showed useful entity extraction but only 3/5 automatic protection success and about 9.1 seconds total; asynchronous, fail-closed reuse captures the benefit without imposing that latency on every subtitle.

## 2026-07-22 — Test an automatic per-video glossary before live integration

- Decision: use Gemini Nano only as a Japanese proper-noun extractor in a neutral technical probe. Do not restore it to live subtitles yet.
- Validation boundary: accept only exact continuous substrings present in the source and a fixed entity-type enum. Reject invented names and invalid structured output.
- Translation experiment: translate each accepted entity separately with Translation API, replace it with a protected ASCII marker in the sentence, translate the sentence, then restore the entity translation.
- Safety: if any marker is missing, duplicated, or altered, discard the protected result. Do not perform global Latin-to-Hangul replacement.
- Benchmark: compare baseline, known-entity protection, Nano extraction, and Nano-derived protection on five observed captions covering routes, vehicles, train names, service names, and stations.
- Privacy and lifecycle: all processing remains local; the technical page stores no entity/result history and offers explicit Nano session release.
- Reason: a fixed dictionary does not scale to new video subjects, while an exact-source automatic glossary could adapt without trusting Nano to produce Korean or rewrite the sentence.

## 2026-07-22 — Keep Translation API as default and label TranslateGemma experimental

- Decision: retain Translation API as the default and rename the optional choice to `실험적 문맥 번역 — TranslateGemma`; model preparation does not automatically select it.
- Evidence: in the user's same-caption comparison, Translation API preserved the temporary-rapid and one-round-trip information at much lower latency, while TranslateGemma omitted or weakened those details.
- Proper nouns: do not automatically rewrite Latin-looking place names into Hangul yet. Japanese kanji can have multiple readings, and general romanization-to-Hangul rules can corrupt service names, acronyms, and non-place tokens.
- Deferred safe path: collect repeated place-name failures first, then consider a small user-approved glossary or a source-linked correction with regression cases. Never rewrite all Latin tokens globally.
- Reason: the fast engine currently offers the better overall speed/quality tradeoff, and an unverified postprocessor would risk lowering the quality the user asked to preserve.

## 2026-07-21 — Evaluate TranslateGemma 4B only in the technical probe

- Decision: add `onnx-community/translategemma-text-4b-it-ONNX` q4 as an isolated Transformers.js 4.0 WebGPU experiment. Do not connect it to the YouTube subtitle pipeline or change the existing fast/balanced engines yet.
- User control: require an explicit button click after displaying the approximately 3.1GB download. Provide separate translation, GPU-memory release, and model-specific cache deletion controls.
- Privacy and MV3: bundle Transformers.js as local extension code; grant Hugging Face hosts only for non-executable model/tokenizer data. Continue rejecting remote JavaScript and unsafe evaluation in the built bundle.
- Cache safety: delete only Cache Storage requests containing the exact TranslateGemma model ID. Do not clear the extension origin or other OCR/translation caches.
- Dependency policy: skip `onnxruntime-node` and `sharp` install scripts because the extension uses the browser WebGPU runtime and neither Node-native package is shipped or executed.
- Runtime packaging: keep OCR's ONNX Runtime JSEP pair and Transformers.js's pinned Asyncify pair side by side under `/ort/`. Copy each from its owning installed dependency, patch the single dynamic Embind method caller, and fail the build if either pinned artifact changes.
- Reason: TranslateGemma supports direct Japanese-to-Korean translation and may resolve terminology errors that cannot be fixed by Japanese-only Nano refinement, but its download, latency, VRAM use, and distribution terms are too significant to accept without measurements.
- Alternatives rejected for this test: replacing Translation API immediately, downloading during YouTube playback, using a general chat model, and adding a railway dictionary before measuring a translation-specific model.
- Benchmark gate: compare both engines on the same fixed 10-caption corpus on both target GPUs before exposing a production quality mode. Measure warm per-caption latency and review terminology manually; do not infer suitability from PC labels or one example.
- Planned production UX if the gate passes: `빠른 번역 — Translation API` and `고품질 번역 — TranslateGemma`, chosen explicitly by the user. Do not auto-classify hardware; fall back to Translation API if the large model is absent, fails initialization, or runs out of memory.

## 2026-07-21 — Route only difficult captions through Nano and lock scene-text selection

- Decision: redefine the user-facing Nano choice as balanced translation. Send ordinary, high-confidence sentence captions directly to Chrome Translation API; invoke Nano only for low-confidence OCR, schedules/lists, Latin tokens, suspicious characters, or combined fragment risks.
- Latency: OCR and Translation API initialization no longer wait on Nano readiness. Nano warms in parallel and is awaited only for a difficult caption; inference is skipped for ordinary captions.
- Spatial selection: after accepting a subtitle block, prefer candidates near its normalized center and height. If no nearby candidate exists, allow relocation only through the existing two-observation confirmation path.
- Diagnostics: record routing reasons, risk score, actual translation path, anchor match, and candidate count without storing recognized or translated text.
- Reason: most captions do not benefit enough from generative preprocessing to justify its delay, while stable spatial continuity is a stronger signal than raw OCR text length for rejecting signs inside the crop.
- Alternatives rejected: Nano on every caption, a hard permanent crop subregion that would miss relocated subtitles, and a domain-specific railway dictionary.

## 2026-07-21 — Bound long-running AI and WebGPU resources

- Nano: keep one unprompted base session per mode, clone it for each subtitle, and destroy the clone after the response. Independent subtitles must not accumulate conversational context.
- OCR: patch PaddleOCR.js 0.4.2 at build time to dispose ONNX input and output tensors immediately after detection/recognition postprocessing. Fail the build if upstream code no longer matches the reviewed patch targets.
- Capture: cap recurring crop frames at 960 px, matching the detector's normal long-side limit, lower JPEG quality to 0.86, and release canvas backing buffers after encoding.
- Idle cleanup: preserve warm models during playback, but dispose all OCR, Translator, and Nano sessions and close the offscreen document five seconds after the last run stops and in-flight work completes.
- Reason: Chrome Prompt API sessions retain prior prompt/response history, while PaddleOCR.js relied on garbage collection for ONNX Tensor disposal. Both can produce rising latency and delayed GPU-memory reclamation in a long video.

## 2026-07-21 — Acknowledge seek reset and keep privacy-safe session traces

- Decision: a content-script seek waits until the service worker has delivered the reset to the offscreen OCR runtime before sending the first new frame.
- Stale work: the offscreen runtime tracks the latest seek sequence per tab and terminates an older frame after OCR or translation without allowing it to repopulate cleared temporal state.
- Fallback: treat a time jump of at least four seconds as a seek, covering the reported five-second controls when YouTube events are missed.
- Diagnostics: retain only the latest 80 stage events in `storage.session`; record timing, sequence, frame IDs, counts, scores, and normalized geometry, but never frame images or recognized/translated text.
- Reason: the previous reset message returned before offscreen reset completion, and an in-flight pre-seek OCR could finish afterward and contaminate the new timeline.

## 2026-07-21 — Serialize frames and select one subtitle block

- Decision: replace the per-tab boolean frame lock with a serialized active frame plus one replaceable latest-frame queue. Every frame carries a unique frame ID and the current seek sequence.
- Recovery: retain only the newest waiting frame, discard stale results after seeking, and release a missing terminal result with a 30-second watchdog. Do not run ordinary OCR frames concurrently on the shared WebGPU model.
- Root-cause fix: forward `seekSequence` from the service worker to the offscreen processor; its omission made all results after the first seek appear stale to the content script.
- Text selection: cluster OCR polygons into spatial blocks and translate only the highest-scoring subtitle candidate, using centered/lower placement, width, 1–3 line structure, text length, confidence, kana, and the last accepted subtitle location as signals.
- Reason: a crop may contain scene overlays unrelated to subtitles, and concatenating every OCR item corrupts translation. The queue also prevents dropped frames and permanent lock state around seeks.
- Deferred: proper-noun protection and a local user glossary remain a separate next phase so translation changes do not obscure OCR-selection testing.

## 2026-07-20 — Reconstruct subtitle meaning units before translation

- Decision: add no new correction model yet. First combine OCR polygon geometry with conservative Japanese boundary rules to turn visual lines into translation units.
- Join signals: vertically adjacent lines with similar height and substantial horizontal overlap, an unfinished first line, or a continuation expression at the start of the next line.
- Separation guards: explicit sentence punctuation, common complete Japanese endings, list markers, schedule/time patterns, side-by-side placement, large gaps, or mismatched text size.
- Translation behavior: translate each reconstructed semantic unit once, then preserve newlines only between independent units. Nano, when enabled, receives the same reconstructed units instead of raw OCR rows.
- Testing: maintain a growing regression corpus of OCR text and polygons. Do not broaden rules without a failing real example and a corresponding test.
- Reason: the reported two-line caption was one grammatical sentence, but the previous implementation appended punctuation and translated every OCR row independently. Deterministic reconstruction improves both fast and context modes without another download or GPU workload.
- Deferred alternatives: BudouX, a fine-tuned ONNX boundary classifier, and WebLLM remain candidates only if accumulated ambiguous cases exceed maintainable deterministic rules.

## 2026-07-20 — Reset temporal OCR state on video seeking

- Decision: treat YouTube seeking as a new subtitle timeline. Immediately hide the displayed translation and reset temporal-confirmation and duplicate state while keeping loaded OCR/translation models alive.
- Concurrency: every low-confidence first observation must return `OCR_PENDING` so the service worker releases its per-tab frame lock. A seek sequence travels with frames and results so a pre-seek result cannot overwrite the post-seek UI.
- Detection: listen to the video `seeking`/`seeked` events and retain a greater-than-seven-second time-discontinuity fallback for replaced video elements or missed events.
- Reason: the previous stability filter returned silently on its first observation, permanently retaining the processing lock; after a ten-second seek the last translated subtitle therefore remained and all subsequent frames were dropped.

## 2026-07-15 — Offer fast and context translation modes

- Decision: expose two explicit user choices instead of automatically selecting by PC performance. `빠른 번역` always uses Chrome Translation API. `문맥 번역` prefers Gemini Nano and retains Translation API as the fallback.
- Routing: if both source and target are in the supported Prompt API language set, Nano classifies and translates directly. If only the source is supported by the implemented normalizer, Nano normalizes the source and Translation API translates it. Unsupported source languages bypass Nano.
- Current language behavior: JA→EN can use direct Nano translation; JA→KO uses Japanese Nano normalization followed by Translation API because Korean Prompt API output is unsupported.
- Safety: Nano structured output must preserve line count, order, and numeric sequences. Any availability, creation, inference, parsing, or validation failure discards Nano output and uses the OCR source with Translation API.
- UX and download: Nano preparation remains an explicit user action. The settings page and popup use one persisted `translationEngine` selection; the old checkbox value is migrated.
- Reason: high-end users can choose better contextual handling without making model latency or availability a requirement for everyone.
- Deferred alternative: automatic hardware-based selection remains out of scope until both modes have real latency and quality measurements.

## 2026-07-15 — Use Gemini Nano only as an optional source-language refiner

- Decision: Gemini Nano classifies OCR lines as complete sentences, fragments, lists, or schedule/information labels and rewrites only supported source-language text into translation-friendly text. Chrome Translator API remains the translation engine.
- Current language path: Japanese input → optional Gemini Nano Japanese normalization → Chrome Translator Japanese-to-Korean/English.
- Unsupported-language behavior: bypass Nano whenever the source language is not supported by the implemented refiner or Prompt API; continue directly with Translator API. Korean input therefore skips Nano under the current official language support.
- User control: model download/preparation is explicit in settings; a persisted checkbox and popup quick toggle enable the optional pass. Nano is not silently downloaded during video playback.
- Output safety: require Prompt API JSON Schema output, one result per OCR line, Japanese output, and unchanged numeric sequence. Any model/API/validation failure discards the refinement and uses the original OCR text.
- Privacy: prompts contain only recognized subtitle text and run in Chrome's local model; no subtitle or refinement result is persisted for diagnostics.
- Reason: generative normalization can turn incomplete labels such as `07:47発 各駅停車 新宿三丁目ゆき` into grammatical Japanese before task-specific translation, while an optional validated fallback keeps the existing fast path reliable.
- Alternatives rejected: unsupported direct Japanese-to-Korean Nano prompting; a railway-only dictionary; making Nano mandatory; triggering a large model download from an offscreen frame-processing call without explicit user action.

## 2026-07-15 — Separate subtitle reliability from translation quality

- Decision: improve false-positive suppression, subtitle lifetime, and overlay placement before changing the translation engine.
- OCR acceptance: use a 0.60 recognition threshold; discard items with fewer than two readable characters; require two identical observations for low-confidence, short, or kana-free candidates while allowing strong sentence-like results immediately.
- Subtitle lifetime: keep a confirmed subtitle until another confirmed subtitle replaces it; hide after two consecutive empty frames when no next subtitle appears. Do not use a fixed subtitle expiry timer.
- UX: keep pipeline status in a small independent toast; clear successful ready status on the first OCR result rather than after a fixed delay; attach translated text to the YouTube player and omit duplicated OCR/debug lines from the normal viewing overlay.
- Reason: the reported screenshots showed three independent issues—false OCR on subtitle-free frames, persistent initialization text, and a viewport-fixed overlay covering playback UI. Combining these with translation-model changes would make regressions harder to identify.
- Alternatives rejected for this pass: requiring two frames for every subtitle, which would make 2–3 second capture intervals too slow; adding railway-specific dictionaries; changing to Gemini Nano before the baseline viewing flow is stable.

## 2026-07-14 — Capture the HTML video frame and let the user crop

- Decision: replace browser-tab screenshots with direct local canvas copies of the YouTube `<video>` element.
- User flow: click one player button; freeze and show the current frame; load OCR and translation while the user drags a crop; resume playback and process only that normalized crop.
- Architecture: content script owns frame capture, crop UI, and scheduling; service worker only routes messages and records errors; offscreen owns OCR and translation and uses only `chrome.runtime` extension APIs.
- Reason: this removes the `activeTab` permission boundary, avoids capturing unrelated browser UI, reduces pixels sent to OCR, and makes subtitle placement user-controlled instead of assuming a fixed lower crop.
- Fallback: DRM or origin-protected videos may reject canvas export and must report `FRAME_CAPTURE`; do not silently request broader permissions.
- Supersedes: the earlier toolbar-action/`activeTab` execution flow and fixed lower-35% automatic crop.

## 2026-07-13 — Separate model download, memory load, and capture

- Decision: represent OCR readiness as two independent states: persistent downloaded assets in `storage.local` and temporary offscreen WebGPU memory state in `storage.session`.
- Flow: settings downloads and verifies Small once; the YouTube player button loads those cached assets into the offscreen runtime; the direct toolbar popup starts capture only after memory status is ready.
- Missing-assets behavior: open the settings/model preparation page instead of attempting an implicit download during capture.
- Reason: the previous combined `모델 준비 중` status could not identify whether download, offscreen initialization, or capture permission had stalled.
- Privacy: keep `activeTab` for capture and do not broaden site permissions.

## 2026-07-13 — Use one player button and a dual-mode tabbed popup

- Decision: keep only one `OCR` button in the YouTube player bar and use the same Windows 7/7.css popup for quick settings and execution controls.
- Player-opened mode: allow language, interval, model-status, information, and stopping an already active run; block a new capture start and explain that the toolbar icon must be clicked directly.
- Toolbar-opened mode: allow OCR start/stop because Chrome grants temporary `activeTab` for that explicit extension invocation.
- Reason: the previous programmatic popup bridge was manually proven not to grant `activeTab` and still caused `captureVisibleTab()` to fail.
- Privacy: retain minimal temporary permissions; do not add `<all_urls>`.

## 2026-07-13 — Bridge player-bar starts through an action popup

- Decision: when the first YouTube player-bar OCR click lacks temporary capture access, open a minimal extension action popup, start OCR as soon as the popup grants `activeTab`, then close it automatically.
- Reason: Chrome only grants `activeTab` when the user invokes an extension action, popup, command, context menu, or omnibox suggestion. A button injected into a web page is not an extension invocation, and `captureVisibleTab()` requires `activeTab` or `<all_urls>`.
- Privacy: keep `activeTab`; do not add persistent `<all_urls>` access.
- Alternatives rejected: requiring a settings-page visit before every new tab; adding broad persistent site access; switching to `tabCapture`, which still requires an extension invocation and adds a warning permission.
- Superseded: manual Chrome testing showed that a programmatically opened action popup does not grant `activeTab`; see the dual-mode popup decision above.

## 2026-07-11 — Keep Manifest V3 CSP strict

- Decision: remove the dependency's string-based `Function` usage instead of adding `unsafe-eval`.
- Reason: extension pages cannot safely rely on `unsafe-eval`; relaxing the policy would weaken security and is not a viable MV3 fix.
- Finding: patching individual generated helpers is insufficient because the existing OpenCV build contains several Embind JIT paths.
- Revised implementation: use an OpenCV.js artifact compiled for strict CSP with Emscripten `DYNAMIC_EXECUTION=0` and `EMBIND_AOT`, then scan the final bundle for both direct and indirect Function-constructor calls.

## 2026-07-11 — Use compact persistent project memory

- Decision: use `AGENTS.md` plus `PROJECT_STATE.md`, `DECISIONS.md`, and `WORK_LOG.md`.
- Reason: repository instructions preserve build/test conventions, while separate state, rationale, and evidence files allow a later session to resume without replaying a long conversation.
- Constraint: keep files concise and never store secrets or raw chat logs.

## Earlier confirmed product decisions

- Local-only processing; GPU/NPU acceleration preferred and no paid API without approval.
- Japanese-to-Korean is the first language pair.
- Detect burned-in subtitles rather than YouTube's subtitle track.
- Start with PP-OCRv6 Small, then validate Medium; expose both as a user option.
- Target two or more subtitle lines.
- Use PP-OCRv6 Small as the likely default because it recognized the real two-line sample in about 0.18 seconds; keep Medium as an accuracy option.
- Start with a lower-35% video crop because the lower-45% sample included unrelated scene text. Add spatial grouping only if later samples show a fixed crop is insufficient.
- Normalize OCR text with Unicode NFKC and whitespace removal, then suppress identical consecutive text for the same YouTube URL. Expire the session record after 10 minutes.
- Use Chrome's Translator API where available, subject to capability validation.
- Initialize the ja→ko Translator only from an explicit user click, show language-pack download progress, and keep OCR usable when translation is unavailable.
- Translate each OCR line separately after adding Japanese sentence-ending punctuation. Do not let the Translator merge visually separate subtitle lines into one sentence.
- Do not add a fixed railway terminology dictionary. Investigate an optional Gemini Nano review pass for contextual correction, while retaining Translator API-only fallback.
- Defer Gemini Nano integration until Chrome officially supports Korean input/output. Use Translator API as the only MVP translation engine and show the Japanese source as a quality fallback.
- Use 7.css for the extension interface.
- Apply 7.css only to the final user-facing popup/settings interface; keep internal technical probes visually minimal.
- Analyze the visible video frame in-browser; do not make yt-dlp/ffmpeg downloading part of the MVP.
- For automatic mode, use an MV3 offscreen extension document to keep the WebGPU OCR model alive. Capture at most once per second and stop when the YouTube tab loses focus or the user toggles the action.
- The YouTube content script only reports video geometry and renders local subtitle/status text. Captured images remain inside extension messaging and are not persisted or uploaded.
- Do not request `<all_urls>` merely to start capture from an injected player button. Use one extension-action click per new YouTube tab to grant temporary `activeTab`, then let player controls toggle within that grant.
- Put immediate controls in the YouTube player bar (toggle, target language, interval). Put model download, language-pack preparation, documentation, and diagnostics in a separate 7.css settings page.
# 2026-07-22 — Use Translation API and TranslateGemma as the two production modes

- Decision: expose `빠른 번역 — Translation API` and `고품질 번역 — TranslateGemma`. Remove Gemini Nano from the user-facing and live YouTube pipeline.
- Model lifecycle: TranslateGemma downloads only after an explicit settings/probe action, is reused as one GPU-resident instance during an active run, and is disposed when the pipeline shuts down. Its browser cache remains until explicit deletion.
- Fallback: initialize Translation API in both modes. If TranslateGemma cannot initialize, runs out of memory, or fails on a caption, translate that caption through Translation API and continue the queue.
- Migration: old `nano` and legacy refinement selections become the fast mode rather than silently triggering another large model.
- UX naming: describe modes by the experience (fast versus high quality), not by assumed PC class. The user chooses based on measured behavior.
- Reason: the fixed 10-caption comparison showed materially better phrasing from TranslateGemma in many cases at a warm average of about 1.17 seconds, while Translation API remained the reliable approximately 71ms path.
- Alternatives rejected: automatic hardware detection before real device data; keeping Nano as a third public option; creating and destroying TranslateGemma for every subtitle; downloading the 3.1GB model from the YouTube frame loop.
