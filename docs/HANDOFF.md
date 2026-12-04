# Resume checkpoint

Updated: 2026-08-05

## Read first

Read `AGENTS.md`, `docs/PROJECT_STATE.md`, and `docs/DECISIONS.md`. The earlier OpenCV custom-toolchain experiment is finished; do not restart it.

## Development setup

- Dependencies were regenerated on this PC with `pnpm install --frozen-lockfile`.
- `.npmrc` sets `enable-global-virtual-store=false` so pnpm 11.9 matches the imported workspace state.
- System Node.js 24.19.0 is installed and registered in the machine PATH. Open a fresh terminal after installation.
- `pnpm test` passes with the installed system Node.js and pnpm 11.9.0.
- Do not copy `node_modules` between PCs; regenerate it from `pnpm-lock.yaml`.

## Last known good build

- TypeScript, subtitle reconstruction, translation routing, proper-noun probe checks, Vite production build, and MV3 CSP scan all pass.
- The rebuilt unpacked extension is manifest version `0.1.1` and uses TranslateGemma 4B q4 as the only live translation engine.
- PP-OCRv6 Small and TranslateGemma must both be explicitly prepared before YouTube recognition starts.
- TranslateGemma cache is about 3.1GB and must be fully downloaded before live retesting.

## Next task

1. Reload `dist` in `chrome://extensions` and reload the YouTube page.
2. Confirm the packaged prompt, custom save, reload persistence, and default-reset behavior in settings.
3. Test grammatical versus independent same-frame line breaks.
4. Test short previous-caption context, seek reset, YouTube SPA video changes, reload, and cross-site navigation cleanup.
5. Run a 20-minute stability test on both target GPUs and record only meaningful evidence in `docs/WORK_LOG.md`.

## Manual test notes

- If an already-open terminal still cannot find `node`, close and reopen that terminal so it reloads the machine PATH.
- If TranslateGemma reports `external data reference no longer exists`, delete the model cache and perform one uninterrupted download.
- Keep all frame images, subtitle text, model caches, and diagnostics local; never add them to the repository or state files.
