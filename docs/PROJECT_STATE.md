# Project state

Last updated: 2026-12-04 (HW6 plan written in docs/HW6_PLAN.md; no code changed yet)

## Active goal

Submit this project as HW6 by 2026-12-09 23:59: a local-only Chrome lite extension plus a TypeScript/Node Docker server that serves the model download catalog and `/health`, deployed by GitHub Actions (test gate -> Docker Hub -> self-hosted runner on this PC). See the 2026-12-04 entry in `docs/DECISIONS.md`.

## HW6 next exact actions

1. Done locally: `main` has the baseline and AGENTS.md TDD commits; `.env` and the course PDF are ignored. GitHub: done 2026-12-05. `main` is pushed to https://github.com/yskyh06/Video_translator and tracks `origin/main`; the old "Beta 1" commit is kept as tag `beta-1`. Feature branches are not pushed yet.
2. Plan is in `docs/HW6_PLAN.md`. Rules 1–3 are GREEN on `feat/translation-check` (rule 3 `feat:` uncommitted). Per-caption failures now show `[원문]` source (see DECISIONS 2026-12-05); needs a manual Chrome check. PR #1 (rules 1–3 + CI test job) is merged into `main`. Stage 2 on `feat/catalog-server`: rules 4–6 are GREEN (`src/catalog.ts`, `src/bundled-catalog.ts`, `src/download-check.ts`), rule 6 `feat:` uncommitted. All six HW6 rules are done. PR #2 (catalog server) merged. PR #3 (deploy) merged as `b88df28`; the first deploy on the self-hosted runner (`C:\Users\Paezak\actions-runner`, run with `run.cmd`) succeeded and `http://localhost/health` reports `b88df28`. Blocked run (CI #7, `696bcf0`) and its revert deploy (`48707e2`) are done and recorded in `evidence/`. Rules 5–6 are wired into the extension and verified in Chrome (PR #4 merged). Subagent review done; finding A fixed as rule 7 on `fix/server-bad-url`, C handled by GitHub settings, others deferred (DECISIONS). PR #5 merged and deployed (`80bb745`, `//` → 400). Report materials are in `evidence/report_materials.md`; the user writes the report. Next: README install section, make the repo public, zip, remove the runner after grading. Remaining old items: wire catalog loading, size check, and fallback counts into the extension.
3. For each rule: commit the failing test (`test:`), then the smallest implementation (`feat:`).
4. Add the catalog server with an injectable fetch so tests stay offline; add the bundled-catalog fallback in the extension.
5. Add the workflow: test job first, build/deploy `needs: test`, `/health` commit check with rollback.
6. Capture a blocked run and a successful run; run a subagent review and fix accepted findings test-first; merge through a PR.
7. Optional: probe PLaMo 3 Translate 2B against TranslateGemma on the fixed corpus before replacing the live model.

## Previous goal (paused)

Continue manual verification of the TranslateGemma subtitle prompt, same-frame line interpretation, and short previous-caption context on YouTube.

## Last verified state

- The project was reinstalled from `pnpm-lock.yaml` on this PC with pnpm 11.9.0; pnpm-generated executable links now use the current workspace path and no stale path from the source PC remains.
- System Node.js 24.19.0 is installed under the standard Windows Node.js directory and registered in the machine PATH. A fresh terminal can build without the Codex-bundled Node runtime.
- `.npmrc` pins `enable-global-virtual-store=false` so pnpm 11.9 does not treat the imported workspace state as out of sync and reinstall before every script.
- `pnpm test` passes on the restored workspace: TypeScript, 8 subtitle reconstruction cases, 4 legacy routing cases, 4 probe-only proper-noun protection cases, production build, and MV3 CSP scan across 13 JavaScript files.
- The user-facing settings and popup expose one live translation engine: TranslateGemma 4B q4 on WebGPU.
- YouTube recognition cannot start until both PP-OCRv6 Small and TranslateGemma are explicitly prepared.
- The live content, service-worker, and offscreen routes always request TranslateGemma. M2M100, Chrome Translation API, and Gemini Nano are not imported or invoked by the live route.
- TranslateGemma is loaded once per active offscreen session, reused for captions, and disposed after the last run stops. Its downloaded cache remains until explicit deletion.
- Initialization failure is reported as an error. Per-caption empty/error/rejected output is retried once, then shown as marked `[원문]` source; there is no silent fallback to a different translator.
- The neutral technical probe remains separate and may retain comparison experiments; it does not affect the YouTube runtime selection.
- Frame processing remains serialized per tab with one replaceable latest frame. Seek resets, duplicate suppression, spatial subtitle selection, and two-observation confirmation remain intact.
- OCR lines containing only two or more digits are discarded before reconstruction and translation. Full-width digits and spaces are normalized first; text such as `2004年`, `5駅`, and `07:47発` remains eligible.
- No Japanese-name preservation or marker preprocessing runs in the live path. After numeric-only OCR noise removal and subtitle reconstruction, the complete Japanese caption is sent directly to TranslateGemma once.
- While recognition is active, the primary player control opens re-cropping with the current rectangle visible; a separate square stop control ends recognition. Canceling re-crop resumes the previous rectangle without reloading OCR or TranslateGemma.
- Crop rectangles are remembered only in the content script's memory per YouTube video for ten minutes. Nothing is written to disk or extension storage.
- Target language is cached during the run instead of reading extension storage for every captured frame. Storage changes update the cache, and interval changes restart only the timer without reloading models.
- The default TranslateGemma subtitle instructions are packaged as `public/prompts/translategemma-subtitle.txt`. Settings can save a local override or restore the packaged default.
- Model control tokens and the current/previous subtitle fields are generated by code, not exposed in the editor. Reserved control tokens and prompts over 6,000 characters are rejected.
- A successful previous caption is provided as reference context for the next distinct caption only while the same video remains active and the previous caption was seen within five seconds. The model is instructed to output only the current translation.
- Same-frame line breaks are retained as evidence: the prompt asks TranslateGemma to merge grammatical continuations but preserve independent labels or sentences.
- The service worker owns prompt storage access and passes the resolved prompt with each dispatched frame. The offscreen document uses only `chrome.runtime`, matching Chrome's offscreen API boundary.
- The rebuilt unpacked extension reports manifest version `0.1.1`. The current TranslateGemma bundle hash changes with each production build; an error naming an absent old hash proves that Chrome is still executing a previous extension context.
- The editable prompt now retains TranslateGemma's official professional-translator instruction wording. If a prompted Korean result copies Japanese or contains Japanese with no Hangul, the same caption is retried once with the official structured message format; previous source/translation remain available as alternating conversation context.
- The packaged prompt gives proper-noun identity higher priority than contextual fluency: it forbids substituting a written name with a familiar or plausible alternative, forbids importing names found only in previous context, and asks the model to silently verify source/output entity correspondence. The two no-substitution constraints are also part of the non-editable output contract so they apply to previously saved custom prompts.
- TranslateGemma keeps browser caching enabled for the 3.1GB model but disables Transformers.js's separate WASM cache. Bundled `chrome-extension://` ORT WASM files load directly instead of being passed to Cache Storage, which rejects that request scheme.
- Reloading the active tab, navigating it to another URL, switching to another YouTube video through SPA navigation, closing it, or receiving the content script's `pagehide` signal removes that tab from recognition immediately. The content script pins the starting YouTube video key, listens for `yt-navigate-finish`/history movement, and verifies the key again before every frame. Any already-running frame is allowed to settle but its result is discarded, after which idle offscreen resources are released.

## Active blocker / risk

- Automated setup is complete. Remaining work is manual Chrome/WebGPU verification of the live TranslateGemma flow.
- The reported `external data reference no longer exists` error indicates an incomplete or evicted TranslateGemma cache. Delete that model cache and perform one uninterrupted re-download before the live retest.
- TranslateGemma requires about 3.1GB of download cache and substantial GPU memory beside OCR. Stability and latency need a long run on RTX 2080 and RTX 5070 90W.
- Warm translation measured around 0.7–1.6 seconds in the fixed corpus, so some short captions may appear late even when the pipeline is healthy.
- There is intentionally no fallback translator in this trial. A Gemma error pauses useful output until the next retry or restart and remains visible for diagnosis.
- TranslateGemma may transliterate, retain, or misread Japanese proper nouns. This is accepted during the isolated model trial rather than applying a broad postprocessor that changes sentence quality.
- Prompt constraints can reduce but cannot prove the absence of 4B-model proper-noun hallucinations. The reported `品川` to `신주쿠` substitution must be manually retested, and deterministic source/output validation remains a possible later safeguard.
- Gemma usage terms and required notices must be reviewed before public distribution.
- Custom prompting bypasses TranslateGemma's fixed structured chat template and therefore needs a real-model regression test. A malformed user instruction may still reduce translation quality even though the control-token wrapper remains protected.
- Five seconds is an initial context window, not a proven optimum. It may need adjustment after videos with slow subtitle transitions are tested.
- The first live custom-prompt result copied the Japanese source. The strengthened prompt and conditional official-format retry require manual confirmation; repeated retries would approximately double latency for affected captions.
- Chromium may continue to print a Windows-only `powerPreference` warning from dependency-internal WebGPU adapter requests. Chromium documents that the hint is ignored on Windows; it is not a model initialization failure.

## Next exact actions

1. Reload unpacked `dist` in Chrome and open settings.
2. Confirm the packaged prompt appears, edit one harmless rule, save it, reload settings, and confirm it persists; then test the default-reset button.
3. Test a two-line grammatical continuation and a two-line independent label plus sentence. Confirm only the former is merged.
4. Test two parts of one sentence that appear in consecutive subtitle frames. Confirm the first result appears immediately and the second reads naturally without repeating the first.
5. Seek 5/10 seconds and confirm context resets and new subtitles resume without refresh.
6. While recognition is active, click another YouTube video without reloading, use browser back/forward, reload the tab, and navigate the same tab to another site. Confirm OCR stops and no old subtitle result appears.
7. Run at least 20 minutes on both GPUs while observing subtitle delay and GPU memory stability.

## Completion condition for this phase

TranslateGemma-only translation starts after explicit preparation, survives seeking, reports failures without switching engines, and completes a 20-minute run on both target PCs without progressive latency or GPU-memory growth.
