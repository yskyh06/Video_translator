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
