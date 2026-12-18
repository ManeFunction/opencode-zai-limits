# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Conventional Commits](https://www.conventionalcommits.org/)
for commit messages.

## [Unreleased]

## [2.0.0] - 2026-12-18

**Multiple API keys, tokens packages and OpenCode Desktop support!**

### Added
- **Credits Pack**: when the account has one, the report shows the credits left of the packs bought on top of the plan and
  the share of it that is used and when the pack in use expires (with several packs: their total and the earliest
  expiry). Z.ai writes its times in UTC+8; the report shows them in the local time. One more request, to
  `api/biz/boosterPack/usage/remaining`, which answers to the API key. It is not made on the China platform, where the
  endpoint was not verified. A pack that cannot be read costs one row, never the report.
- Several keys: when more than one Z.AI/Zhipu key is stored (`opencode.db`, `auth.json` or the environment), `/zai-limits`
  and the `opencode-zai-limits` tool report every key: a summary table (status, 5h and weekly usage) on top, then
  the full report for each key. A key the API rejects shows its error in its own part instead of hiding the other keys.
  Keys the API does not accept are left out of the summary and named in one note. With a single key the report is
  unchanged, and the footer meter still follows the key OpenCode is using.
- **Desktop part** (`src/gui.tsx`, the `./gui-experimental` export): in OpenCode Desktop, a credit meter in the strip at
  the bottom of every window and `/zai-limits` in the composer's `/` menu and in the command palette, opening the report in
  a dialog drawn like the terminal one, with real tables: both read the Markdown with one parser, `src/report/markdown.ts`.
  The window gets the report from the plugin's `main`, which runs the same `executeGlmQuota` as the tool, over an
  Ipc. Built with Vite into one CommonJS file; `vite`, `vite-plugin-solid`, `solid-js` and `effect` are
  development dependencies for that, and the published package ships only `dist/`. The OpenCode SDK is not one of
  them: the slice of its GUI API in use is declared in `types/`, its Vite preset written out in `vite.config.ts`, so
  `npm audit` stays at 0.
  The main process keeps the meter once for all windows: every 2 minutes it asks for the quota of the key in use (one
  request, not the full report of every key) and pushes the line to the windows over the Ipc. The line and its colour
  are the terminal footer's, word for word: both read the meter with one `readMeter` (`src/meter.ts`).
- When the meter has no figures it says why, in the terminal as on the desktop: `key rejected — run /connect`,
  `no key — run /connect`, `cannot read the key store — open /zai-limits`, `access denied — open /zai-limits`. The
  terminal footer used to stay empty without a key or with an unreadable `opencode.db`.

### Fixed
- A key the API rejects inside an HTTP 200 envelope (`code: 1000`, `msg: "身份验证失败。"`, authentication failed) is reported as
  `Authentication Failed` with the `/connect` steps. It used to read as `Server Error` with "Try again later", and the
  Chinese message was printed as it was. The report labels that code `Code`, not `Status`: it is not an HTTP status.
- The terminal footer says `key rejected — run /connect` for that envelope too; it only knew HTTP 401/403. Errors now
  carry their kind (rejected key, access denied, rate limit, server, network, bad answer), set where the answer is
  read, and the footer, the desktop meter and the note about rejected keys go by it instead of matching on titles.
- When `opencode.db` exists but cannot be read (no SQLite driver and no `sqlite3` CLI, a CLI older than 3.33, or a
  locked database), the report names what is missing and how to fix it, instead of reporting no keys. Keys from
  `auth.json` or the environment still get their report, with that note below it. Outside Bun the store is now also
  read with Node's built-in `node:sqlite` (Node 22.13+), so OpenCode Desktop needs no `sqlite3` CLI there.
- The Credits Pack row no longer reads `Credits Pack)` when the API leaves out the number of packs.
- Every part of a report with several keys is headed by the name of its key. Keys the API does not accept are left out of the
  report and named in one note, so that it is about the keys that work.

## [1.0.1] - 2026-11-18

### Fixed
- npm installations (`opencode plugin add opencode-zai-limits`) no longer fail with
  `Cannot find package 'react' imported from .../src/tui.tsx`. The TUI part is now precompiled to `dist/tui.js`
  at build time and the `./tui` export points there. OpenCode transforms local `.tsx` plugin parts with its
  Solid/OpenTUI preset, but that transform skips files under `node_modules`, so the shipped source fell through
  to Bun's default React JSX transform. Local plugin folders were not affected.

## [1.0.0] - 2026-11-18

### Changed
- The footer meter shows the percentage of credits **used** instead of the percentage left, matching the
  *Usage* column of `/zai-limits`: `z.ai | 3h 33m : 45% | 2d : 20%`. The green/yellow/red color still follows
  the remaining 5h credits.
- A 5-hour window that has not started (nothing used) is left out of the meter (`z.ai | 2d : 20%`) instead of
  showing `5h : 100%`, and the meter reads `z.ai | full` when nothing is used in either window.

## [0.9.1] - 2026-11-17
Technical release to validate an nmp trusted publisher.

## [0.9.0] - 2026-11-17
Initial release.
Derived from [guyinwonder168/opencode-glm-quota](https://github.com/guyinwonder168/opencode-glm-quota) (as of [PR #52](https://github.com/guyinwonder168/opencode-glm-quota/pull/52) by @itelyatnikov80, commit `dafcf639`),
security-reviewed and then reworked into its own zero-dependency project.
Not a fork and not intended to be merged back.

**THE BIGGEST IMPROVEMENT FOR THE END USER:** Neither the footer meter nor `/zai-limits` spends credits or tokens:
both only make plain monitoring GETs, with no agent and no model call.

### Added
- Published on [npm](https://www.npmjs.com/package/opencode-zai-limits): install with
  `opencode plugin add opencode-zai-limits` or `"plugins": ["opencode-zai-limits"]` in `opencode.jsonc`.
  Later releases are published from GitHub Actions with trusted publishing and a provenance statement.
- Footer credit meter (TUI part, `src/tui.tsx`): remaining 5-hour and weekly credits in the
  `prompt.footer.status` slot while a Z.AI/Zhipu model is selected (inside a session), and in
  `home.footer.status` on the home screen bottom line — one meter per screen, no duplicates.
  Format `z.ai | 3h 33m : 55% | 2d : 80%`, green/yellow/red on remaining 5h credits, `5h : 100%`
  when the window is fully recovered, `key rejected — run /connect` when the key is rejected.
  **Spends no credits or tokens.**
- Live updates in long sessions: the meter keeps its snapshot in a Solid signal and repaints on
  every 2-minute refresh, not only on model switches.
- `/zai-limits` TUI command (slash menu and command palette), registered by the TUI part. It
  builds the report directly and opens it in a scrollable dialog (`↑`/`↓`, `j`/`k`, PgUp/PgDn,
  `r` to refresh, `Esc` to close). No agent starts, so it **spends no credits or tokens**.
- Credit-native report: one quota table (credits used, usage and reset time per window), MCP tool
  breakdown (with thousands separators), 24h model usage (per model) and tool calls. Labels and totals come from
  the CREDIT_LIMIT entries of the monitoring API instead of the legacy TOKENS_LIMIT format.
- API errors (bad key, rate limit, timeout, server error) are shown in the report instead of an
  empty "No quota data available" one; the monitor API's HTTP 200 `{"code":401,"success":false}`
  replies count as errors too.
- `opencode-zai-limits` tool for agents and Code Mode that want to check the quota themselves.
- Credential discovery from OpenCode v2's SQLite store (`opencode.db`, scoped to the `zai`/`zhipu` provider rows),
  opened read-only with Bun's built-in `bun:sqlite` inside OpenCode's own runtime, so no `sqlite3` tool is needed.
  The `sqlite3` 3.33+ CLI is the fallback outside Bun, and `auth.json` and `ZAI_API_KEY`/`ZHIPU_API_KEY` come after
  that (inherited from the PR and kept).
- OpenCode v2 plugin package `opencode-zai-limits`: auto-discovered from
  `~/.config/opencode/plugins/opencode-zai-limits/` via `exports` (`.` server part and `./tui` TUI
  part). Remove an old `opencode-glm-quota` plugin folder when switching, or you get two meters.

### Changed
- Zero dependencies: the SDK import (`@opencode/plugin`) is dropped — its `Plugin.define()` is an
  identity function, so the plain plugin object needs no runtime dependency and no ~180 MB
  transitive tree. The TUI part's JSX is compiled by OpenCode's own loader.
- The installer's postinstall automation was removed. Installing is copying the plugin folder;
  there are no command or agent files to copy, and nothing runs at install time.
- Token-flavoured output reworked to credits: "Token Used" placeholders, hardcoded 40M fallback
  totals and "% of 5h limit" token math replaced by API-provided credit values.
- The quota response is parsed once (`src/quota.ts`) and both the report and the meter read the
  result; the report renderer lives in `src/report/` as a pure function.
- The TUI part is type-checked (`npm run typecheck`) and imports the server part through one
  module, `dist/tui-support.js`. `prepublishOnly` rebuilds and type-checks before publishing.

### Fixed
- The weekly window is never labelled "5h Window" when the 5-hour window is missing.
- 24h model usage no longer reads zero when the API's totals are zero but its per-model list is not.
- ZRead uses the same icon in every table.
- Response bodies are decoded as a UTF-8 stream, so non-ASCII text split across chunks is intact.

### Removed
- The Markdown quota command and its executor subagent. They sent every report request through a
  model; `/zai-limits` replaces both.
- The `glm-quota` skill file (redundant with `/zai-limits`).
- Dead code from the upstream project: unused formatters, constants, the `ZHIPU_DEV` endpoints
  and `reset-timer.ts`.
