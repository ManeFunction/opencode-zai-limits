# opencode-zai-limits

**English** | [Русский](README.ru.md)

```
opencode plugin add opencode-zai-limits
```

A credit meter and usage report for the [Z.ai GLM Coding Plan](https://z.ai/subscribe), living inside
[OpenCode v2](https://opencode.ai). It draws your credit usage into the status line right below the input field
and gives you a `/zai-limits` command for the full report. Zero dependencies, zero tokens: both the meter and the
command talk to a plain monitoring endpoint, so they never burn the credits they show.

```
 z.ai | 3h 33m : 45% | 2d : 20%
```

> **💰 Neither the footer meter nor `/zai-limits` spends credits or tokens.** Both are plain monitoring GETs made by
> the plugin itself, with no agent and no model call. The meter polls in the background; `/zai-limits` is a TUI
> command that fetches the report and opens it in a dialog, so nothing is sent to a model. The `opencode-zai-limits`
> tool is still registered for agents that want to check the quota on their own; only that path involves a model,
> because an agent is already running.

## Features

- **Footer status line**: used 5h and weekly credits (the same percentage as the report's *Usage* column) with a reset countdown, refreshed every 2 minutes through a
  Solid signal, so it stays live in long sessions. Inside a session it appears only while a Z.AI/Zhipu model is
  selected; the home screen footer always shows it. The line turns from green to yellow to red as the 5h credits
  drain, and says `z.ai | key rejected — run /connect` instead of showing old numbers when the API rejects your key.
- **`/zai-limits` command**: the full report in a dialog: credits used, usage and reset time per window, the
  MCP tool breakdown, 24h model usage per model and tool calls. It is a TUI command (also in the command palette as
  *GLM credit limits*), so it runs instantly and never starts an agent.
- **Desktop (OpenCode Desktop)**: the same meter in the strip at the bottom of every window, and `/zai-limits`
  in the composer's `/` menu and in the command palette, opening the report in a dialog drawn like the terminal
  one, with real tables. OpenCode Desktop does
  not load the terminal part, so this is a part of its own (`./gui-experimental`).
  Its meter is the terminal's line, word for word and in the same colours: both come from one reading.
- **Credits Pack** (where the account has one): the credits left of the packs bought on top of the plan, the share
  of them that is used, and when the pack in use expires (Z.ai writes its times in UTC+8; the report shows them in
  yours). With several packs the row shows their total and the earliest expiry, that of the pack in
  use. One more request, to an endpoint that answers to the API key.
- **Credit-native**: speaks the CREDIT_LIMIT format (5h and weekly windows), not the legacy token quotas; no fake
  fallback numbers.
- **Zero dependencies**: nothing is installed at runtime. The server part is plain TypeScript; the TUI part is
  precompiled to plain JavaScript (`dist/tui.js`, compiled from `src/tui.tsx` by `npm run build` with Solid's
  Babel preset). Babel is a build-time dev dependency only; the published package ships no third-party code.
- **Reads your existing login**: takes the API key from OpenCode v2's credential store (`opencode.db`, opened
  read-only with the SQLite built into Bun or Node, or the `sqlite3` CLI), with `auth.json` and `ZAI_API_KEY` / `ZHIPU_API_KEY` as fallbacks. Works with
  both the Global (`api.z.ai`) and China (`open.bigmodel.cn`) platforms.
- **Several keys**: when more than one Z.AI/Zhipu key is stored (a work and a personal plan, an old key next to the
  current one), `/zai-limits` and the `opencode-zai-limits` tool report every key: a summary table on top, then one
  report per key, each under the key's name. A key the API does not accept (it answers `Authentication Failed`
  for an invalid one) is left out and named in one note. With a single key the report is unchanged, and the meter
  always follows the key OpenCode is using.
- **Coded conservatively**: the plugin calls the same three fixed monitor endpoints with the same auth header as
  Z.ai's own tooling, plus, on `api.z.ai`, the fixed endpoint of the Credits Pack (`api/biz/boosterPack/usage/remaining`); API failures (a bad key, rate limits, timeouts) are shown as such, with the key scrubbed from
  the message.

## Installation

**opencode-zai-limits** is available from a variety of sources.
npm is recommended, because OpenCode installs and updates npm plugins on its own.

You will need:
- [OpenCode](https://opencode.ai) v2 (the one with `opencode.db`).
- A [GLM Coding Plan](https://z.ai/subscribe) subscription with its API key connected in OpenCode
  (`/connect` → Z.AI Coding Plan / Z.AI / Zhipu).

1) **npm (Recommended for everyone)**
    - Type `opencode plugin add opencode-zai-limits` in your Terminal. OpenCode downloads the plugin from
      [npm](https://www.npmjs.com/package/opencode-zai-limits) and keeps it cached; there is nothing to build.
    - Or add it to your global `~/.config/opencode/opencode.jsonc` yourself, and OpenCode installs it on the next
      start: `"plugins": ["opencode-zai-limits"]`. Pin a version with `"opencode-zai-limits@0.9.0"`.
    - Restart OpenCode. `opencode plugin list` should show `opencode-zai-limits`.
    - You are perfect, the meter is in your footer and `/zai-limits` is in every session.
    - Updates: `opencode plugin update opencode-zai-limits`. Removing: `opencode plugin remove opencode-zai-limits`.
2) **Build and copy (manual installation, for advanced users)**
    - Clone the repository or download the source code from GitHub.
    - Go to the folder with the code in your Terminal.
    - Run `npm install --ignore-scripts` and `npm run build` to produce `dist/` (the server part and the
      precompiled TUI part).
    - Copy the plugin into OpenCode's global plugins folder, so the layout is
      `~/.config/opencode/plugins/opencode-zai-limits/` containing `package.json` and `dist/`. OpenCode
      finds plugin folders there on its own; to remove it, delete the folder.
    - Restart OpenCode. `opencode plugin list` should show the local plugin.
    - You are perfect, the meter is in your footer and `/zai-limits` is in every session.

Use one of the two, not both, or you get two meters.

**Upgrading from an earlier setup?**
- Installed it as `~/.config/opencode/plugins/opencode-glm-limits/` (or `opencode-zai-limits/`) by hand and moving
  to npm? Delete that folder, otherwise you get two meters.
- Delete `~/.config/opencode/commands/glm-limits.md` and `~/.config/opencode/agents/glm-quota-exec.md` if you have
  them. The old Markdown command ran a subagent (a model call per run) and would clash with the built-in
  `/zai-limits`.
- Coming from `opencode-glm-quota`? Remove it (its npm entry or its plugins folder). Keeping both would give you two
  footer meters and two quota tools side by side.

There are no command or agent files to copy: the plugin has three parts, the server part (the `opencode-zai-limits`
tool for agents), the TUI part (`dist/tui.js`, built from `src/tui.tsx`: the footer meter and the `/zai-limits`
command) and the desktop part (`dist/gui-experimental.cjs`, built from `src/gui.tsx`: the meter and the command in
OpenCode Desktop), and one plugin entry loads all of them.

## Usage

- The **meter** is automatic. Format: `z.ai | 3h 33m : 45% | 2d : 20%`. The first segment is the 5-hour window (time
  to reset, percentage used), the second is the weekly one (days when ≥ 24h, hours and minutes under a day; always shown,
  even when unused). The 5-hour segment is hidden while that window has not started
  (`z.ai | 2d : 20%`), and the line reads `z.ai | full` when nothing is used in either window. The color still follows
  what is left of the 5h credits: green above 50%, yellow above 20%, red below. When there are no figures, the line
  says why: `z.ai | key rejected — run /connect`, `z.ai | no key — run /connect`, `z.ai | cannot read the key store —
  open /zai-limits`, `z.ai | access denied — open /zai-limits`. A timeout or a server error keeps the last figures.
- **`/zai-limits`** (or *GLM credit limits* in the command palette) opens the detailed report in a dialog, free, no
  model call. Scroll with `↑`/`↓` (`j`/`k`, PgUp/PgDn), `r` refreshes, `Esc` closes. The report looks like this
  (shown here as the Markdown it is built from):

```
### 📊 Z.ai GLM Coding Plan — Lite

##### 📊 Quota Usage

| Window | Value | Usage | Resets In |
|--------|------:|------:|-----------|
| • 5h Credits | **767 / 2,000** | 38.0% | 2h 28m (23:29) |
| • Weekly Credits | **767 / 10,000** | 7.0% | 6d 20h (Thu 17:02) |
| • MCP (1 Month) | **40 / 1,000** | 4.0% | — |

##### 🎁 Credits Pack

| Pack | Left | Used | Next expiry |
|----|------:|----:|-------------|
| • Credits Pack (1 pack) | **9,400 / 10,000** | 6.0% | 2027-02-17 21:40 |
```

  With several keys stored, the report starts with one row per key the API accepts, shows that report for each of
  them, and names the others in a note:

```
### 📊 Z.ai GLM Coding Plan — 2 API keys

| Key | Status | 5h Used | Weekly Used |
|----|--------|--------:|------------:|
| • Work | OK | 38.0% | 7.0% |
| • Home | OK | 52.1% | 30.4% |

#### 🔑 Work (opencode.db)

… the full report of the key, as above …

#### 🔑 Home (opencode.db)

… the same report for the other key …

##### ⚠️ Keys not accepted by the API

- **Old** (opencode.db): Authentication Failed (1000). Run `/connect` again, or remove the key.
```

- The `opencode-zai-limits` tool is also exposed to agents and Code Mode, so a running agent can check the quota
  itself. That is the only path where a model is involved: the HTTP request is still free, but the report lands in
  the agent's context like any tool result, so it counts toward that agent's tokens.

**Things to know**

- The 5-hour window on the Coding Plan is *rolling*: credits come back 5 hours after each consumption, so right after
  the nominal reset the meter may still show 1% until the last old usage ages out.
- The meter polls a monitoring endpoint every 2 minutes per OpenCode TUI process; in OpenCode Desktop the main
  process polls once for all windows (the quota of the key in use). And `/zai-limits` makes three
  requests per stored key when you open or refresh it, and a fourth for the Credits Pack on `api.z.ai`. All of them are plain GETs, so neither consumes credits or tokens.
- The monitor endpoints are not documented by Z.ai. They are the same ones the official console and plugins use, but
  they may change without notice.

## How it works

The server part registers the `opencode-zai-limits` tool for agents. Its credential module lists your GLM Coding Plan
keys (the `zai` / `zhipu` entries only; it never touches credentials of other providers) in OpenCode's SQLite store,
opened read-only with `bun:sqlite`, the SQLite driver built into the Bun runtime OpenCode runs plugins in. Outside Bun
(the main process of OpenCode Desktop) it uses Node's built-in `node:sqlite` (Node 22.13+), then the `sqlite3` CLI
(3.33+, `--readonly`, 5-second timeout); when none of them can open the store, the report says what is missing and how
to fix it instead of showing no keys. Then come the v1 `auth.json` and environment variables. Every distinct key found goes into the report (with a summary table when there
are several); the meter reads the first one, the key OpenCode is using. Requests go to `https://api.z.ai` or `https://open.bigmodel.cn` over HTTPS with the key in the
`Authorization` header. The quota response is parsed once into a typed snapshot (`src/quota.ts`) that both the report
and the meter read. When a request fails, the report shows the error (the key scrubbed from it) instead of empty
tables.

The TUI part (`src/tui.tsx`) is compiled at build time to `dist/tui.js` with Solid's Babel preset. That is
deliberate: OpenCode transforms local `.tsx` TUI parts at load time, but its transform skips files under
`node_modules`, where an npm-installed plugin lives, so the published package must ship plain JavaScript. It keeps
the last quota snapshot in a Solid signal, refreshed every 2 minutes, and renders one `<text>` into the
`prompt.footer.status` slot (the line below the input field) and `home.footer.status`.

It also registers `/zai-limits` as a TUI command: a keymap layer with a `slash` name, the same mechanism OpenCode's
built-in `/stats` and `/plugins` use. Running it calls the server part's report builder (`executeGlmQuota`) directly
and draws the result in a dialog. A Markdown command would instead be a prompt sent to an agent, which is why the
earlier version cost a model call per run and this one costs nothing. The TUI command API is not in the published
plugin types yet; it is taken from OpenCode 2.3's own built-in plugins, so a future release could change it.
`Plugin.define()` in `@opencode/plugin` is an identity function (it returns its argument), so the plugin ships
without the SDK and its ~180 MB dependency tree.

The desktop part (`src/gui.tsx`) is the `./gui-experimental` export of the package. OpenCode Desktop loads it in
every window and in its main process. A window can neither read the credential store nor open a connection, so
the plugin's code in the main process reads the keys and calls the monitoring API with the same `executeGlmQuota`
as the tool, and the window asks it for the report over an Ipc. The meter is kept by the main process too, once for
all windows: every 2 minutes, from the first time a window shows it until the app quits, it asks for the quota of the key in use (one request, the
same `readMeter` as the terminal footer) and pushes the line to every window as the Ipc's state; opening the report refreshes it as well. The bundle is built with Vite into one
CommonJS file (`vite.config.ts`, the SDK's `gui()` preset written out); the app supplies `solid-js`, `effect` and `@opencode/plugin/gui` at runtime. The API is experimental
and may change between releases.

## Development

```bash
npm install --ignore-scripts
npm run build        # dist/ (server part, dist/tui.js from src/tui.tsx, dist/gui-experimental.cjs from src/gui.tsx)
npm run typecheck    # type-check without writing dist/ (tui.tsx needs the dist/ declarations of a build)
npm run check        # build + typecheck + static check of dist/tui.js (scripts/check-tui.mjs)
npm run clean
```

There is no test suite yet; `npm run check` is the check. A local plugin folder needs `npm run build` first:
`./tui` points at `dist/tui.js` and `./gui-experimental` at `dist/gui-experimental.cjs`.

The desktop part is why `vite`, `vite-plugin-solid`, `solid-js` and `effect` (pinned to the version OpenCode
Desktop ships) are development dependencies: the bundle needs Vite and Solid's compiler, the types need Solid and
Effect, the app supplies the modules at runtime, and the published package ships only `dist/`. The OpenCode SDK
(`@opencode/plugin`) is not installed: its dependency tree brought 16 audit advisories for a few types, so the slice
of `@opencode/plugin/gui` the desktop part uses is declared in `types/opencode-plugin-gui.d.ts`, and its Vite preset
is written out in `vite.config.ts`. `npm audit` reports 0.

| Path | What it is |
|---|---|
| `src/index.ts` | server part: the `opencode-zai-limits` tool and `executeGlmQuota` (fetch + report) |
| `src/quota.ts` | `parseQuota`: the quota response as a typed snapshot (5h, weekly, MCP) |
| `src/meter.ts` | `readMeter`: the meter of the key in use, for the terminal footer and the desktop strip |
| `src/report/` | the Markdown report and the meter line, pure functions of already-fetched data |
| `src/tui.tsx` | TUI part: the footer meter and the `/zai-limits` dialog (Solid JSX, compiled to `dist/tui.js`) |
| `src/tui-support.ts` | the one module `tui.tsx` imports from `dist/` |
| `src/gui.tsx` | desktop part: the meter and the `/zai-limits` dialog in OpenCode Desktop (Solid JSX, bundled to `dist/gui-experimental.cjs`) |
| `vite.config.ts` | the Vite build of that bundle (the SDK's `gui()` preset, written out) |
| `scripts/build-tui.mjs` | compiles `src/tui.tsx` to `dist/tui.js` with Babel (`babel-preset-solid`) |
| `scripts/check-tui.mjs` | static check of `dist/tui.js`: imports resolve, only host modules and helpers |
| `src/api/` | HTTPS client, endpoints, platform detection |
| `src/utils/` | credentials, auth paths, durations, formatting, time windows |
| `types/`, `tsconfig.tui.json` | type-checking setup for `tui.tsx` (no runtime role) |
| `types/opencode-plugin-gui.d.ts`, `tsconfig.gui.json` | type-checking setup for `gui.tsx`: the SDK slice it uses, copied from SDK 2.5.1 (no runtime role) |

Releases are cut from a `vX.Y.Z` tag: the release workflow checks that the tag matches `package.json`, builds and
type-checks, smoke-tests the packed tarball, publishes it to npm with trusted publishing (with a provenance statement,
no stored token) and creates the GitHub release with the tarball attached.

## Credits

Started as a security-reviewed installation of
[guyinwonder168/opencode-glm-quota](https://github.com/guyinwonder168/opencode-glm-quota) (added to OpenCode from
[PR #52](https://github.com/guyinwonder168/opencode-glm-quota/pull/52) by @itelyatnikov80, which ported the plugin to
the V2 API and `opencode.db` credentials, thank you!). The projects diverged far enough that this became its own thing
instead of a fork: the credit-based UI, the footer meter, the free `/zai-limits` command (the original `/glm_quota` is
a Markdown command that drives a subagent, so every run costs a model call) and the zero-dependency build all happened
here. Thanks to @guyinwonder168 for the original plugin and to Z.ai for the Coding Plan.

This is an unofficial project and is not affiliated with Z.ai, Zhipu or OpenCode.


## Repository info

This repo follows the [Conventional Commits](https://www.conventionalcommits.org/) specification.

[![npm version](https://img.shields.io/npm/v/opencode-zai-limits)](https://www.npmjs.com/package/opencode-zai-limits)
[![npm downloads](https://img.shields.io/npm/dm/opencode-zai-limits)](https://www.npmjs.com/package/opencode-zai-limits)
[![GitHub release (latest by date)](https://img.shields.io/github/v/release/ManeFunction/opencode-zai-limits)](https://github.com/ManeFunction/opencode-zai-limits/releases/latest)
[![GitHub Sponsors](https://img.shields.io/github/sponsors/ManeFunction?label=Sponsor&logo=GitHubSponsors&style=flat)](https://github.com/sponsors/ManeFunction)
