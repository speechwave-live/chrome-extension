This is a chrome extension for use with speechwave, a Phoenix LiveView app
found at `../speechwave/` relative to this project. The docs site is at
`../docs/`. The server's `GLOSSARY.md` is the source of truth for terminology.

## Project guidelines

- **Never use git worktrees.** Use feature branches instead.

## Agent skills

When a skill says to call the `code-review` skill (as `mattpocock-skills:implement` does), invoke `mattpocock-skills:code-review`. The bare name `code-review` runs Claude Code's built-in review instead.

### Issue tracker

GitHub Issues for `speechwave-live/chrome-extension`, via the `gh` CLI. The server and docs site have their own trackers. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), plus `blocked-on-release`. See `docs/agents/triage-labels.md`.

### Domain docs

The glossary and shared ADRs live in the server repo (`../speechwave`). Extension-only ADRs go in `docs/adr/` here. See `docs/agents/domain.md`.
