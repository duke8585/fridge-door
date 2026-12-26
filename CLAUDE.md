# CLAUDE.md

Shared baseline (invariants, working style, commits, deploy safety): `~/devel/house-style/STYLE-GUIDE.md` — **Tier 2 personal app**.

Users are config, not code: never name real people or local paths in tracked files. Account-specific notes (deploy permission, URLs, plan) go in the gitignored `CLAUDE.local.md`.

## Fridge Door specifics

- Phone and desktop render the shopping list differently (full page `/shopping` on phones, side panel drawer on wide screens). Fix and verify the surface the user is actually on.
- Checks: `npm run check`, `npm run lint`, `npm test`. The pre-commit hook rejects unformatted staged files: run `npm run fix`, then stage again.

## Environment gotchas

- The sandbox blocks git commit/push, every wrangler call (`~/Library/Preferences/.wrangler`), the dev server port and reading `.env`. Run those unsandboxed.
- `$TMPDIR` differs inside and outside the sandbox. Use the absolute scratchpad path in scripts that cross both.
- `wrangler.jsonc` and `.env` are gitignored, so a new worktree lacks them. Copy both from the main checkout before deploying or running `import-token`/`backfill` there.
- "no such table" locally means a stale local D1: `npm run db:reset`.
- Browser checks: `npx vite --port 8788`, log in with `POST /auth/dev` (loopback only, needs `DEV_LOGIN=true` in `.dev.vars`). Keep Playwright in the scratchpad, not as a repo dependency.

## Closing out ("done?")

Follow the shared closeout checklist in `STYLE-GUIDE.md`, and record both deploy version ids in `TODO.md` (`stg <id>, prod <id>`).
