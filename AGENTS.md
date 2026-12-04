# Project working instructions

Before important work, read `docs/PROJECT_STATE.md`, `docs/DECISIONS.md`, and the latest entry in `docs/WORK_LOG.md`.

During important work:

- Keep `docs/PROJECT_STATE.md` short and current. Record the active goal, blocker, last verified state, and next exact actions.
- Append decisions that affect architecture, privacy, dependencies, or UX to `docs/DECISIONS.md`. Include the reason and alternatives rejected.
- Append only meaningful changes and test evidence to `docs/WORK_LOG.md`; do not copy chat transcripts.
- Update the state files before a long pause, usage-limit boundary, or handoff.
- Never store secrets, tokens, personal data, or large command output in these Markdown files.
- Prefer the simplest maintainable implementation. Do not add unapproved features or paid APIs.
- For Chrome Manifest V3, do not use `eval`, string-based `Function`, remote executable code, or a relaxed CSP.

Validation command: `pnpm test`.

## TDD order (HW6)

1. Add only the failing test for one rule ("if X, then Y"). Run `pnpm check` and show it fails for the expected reason.
2. The person commits it as `test: ...`.
3. Make the smallest change that passes. Run `pnpm test`.
4. The person commits it as `feat: ...` (or `fix: ...` for a review finding).

- Tests never call a real model, network, GPU, or Chrome API. Code that calls the LLM or fetches takes that function as a parameter so tests pass a fake.
- No API keys exist in this project. Never put secrets in code, tests, images, logs, or commits.
- Work on a feature branch and merge into `main` through a pull request.
