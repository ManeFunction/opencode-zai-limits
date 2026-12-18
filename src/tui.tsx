/**
 * TUI part of the opencode-zai-limits plugin (slim variant — no SDK imports).
 *
 * Renders a credit meter into the footer status row:
 * - prompt.footer.status = the line below the input field, visible only while
 *   a z.ai / Zhipu model is selected (reacts to model switches)
 * - home.footer.status = the home screen footer (always, when data is available)
 *
 * The line and its tone come from `readMeter` (src/meter.ts, format in
 * src/report/meter.ts), the same reading as the desktop strip:
 * `z.ai | 3h 33m : 45% | 2d : 20%`, coloured by the 5-hour credits left.
 *
 * Also registers the `/zai-limits` slash command (and a command-palette
 * entry). It runs right here in the TUI: it builds the same Markdown report as
 * the `opencode-zai-limits` tool and shows it in a dialog. No agent, no model call, so
 * it spends no credits or tokens. The pattern (a keymap layer registered from
 * an `app` slot, `ui.dialog.show`) matches OpenCode's built-in `/stats` and
 * `/plugins` commands.
 *
 * The report is drawn with plain boxes and text, not OpenTUI's `<markdown>`
 * element: that element needs the host's syntax style, which plugins can't
 * reach.
 *
 * Notes:
 * - `Plugin.define()` is an identity function (returns its argument), so the
 *   default export is a plain object.
 * - This file is compiled to plain JavaScript (`dist/tui.js`) by
 *   `scripts/build-tui.mjs` with Solid's Babel preset. OpenCode transforms
 *   local .tsx TUI parts at load time, but its transform skips node_modules —
 *   and an npm-installed plugin lives there — so the published package ships
 *   the compiled file, not this source.
 * - Reuses the audited server-part modules for credentials (opencode.db, read
 *   only) and the HTTPS client (fixed api.z.ai hosts only).
 */

import { createSignal, For, Show } from 'solid-js'
// Namespace import on purpose: a missing named export would fail the whole
// module (and take the meter down with it); here it is just undefined.
import * as opentui from '@opentui/solid'
import { detectPlatform, executeGlmQuota, nextMeterLine, parseReport, readMeter } from '../dist/tui-support.js'
import type { Block, MeterLine, MeterTone } from '../dist/tui-support.js'

// ============================================================================
// HOST API SHAPES
// ============================================================================
// The TUI plugin API is not in the published plugin types yet; these are the
// parts this file uses, as OpenCode 2.3's built-in plugins call them. Types
// only — erased at load time.

interface Theme {
  text: { base?: string; muted?: string; accent?: string }
  primary?: string
}

interface SlotProps {
  sessionID?: string
}

interface TuiContext {
  theme: Theme
  renderer?: { height?: number }
  ui: {
    dialog: {
      show(render: () => JSX.Element): void
      set(options: { size: 'large' | 'medium' | 'small' }): void
    }
    model: { current(): { providerID?: string } | null | undefined }
    slot(options: { append: string; render: (props?: SlotProps) => JSX.Element }): void
  }
  keymap: { layer(build: () => unknown): void }
}

interface ScrollBox {
  scrollBy(delta: number): void
  scrollTo(position: number): void
  scrollHeight: number
}

const REFRESH_MS = 2 * 60 * 1000

const DIM = '#808080'
const TONE_COLORS: Record<MeterTone, string> = { ok: '#22c55e', warn: '#eab308', low: '#ef4444', none: DIM }

// ============================================================================
// /zai-limits REPORT DIALOG
// ============================================================================

// Reads a theme token defensively: the plugin theme shape is not a published
// API, so fall back to a fixed color when a path is missing.
function themeColor(context: TuiContext, pick: (theme: Theme) => string | undefined, fallback: string): string {
  try {
    return pick(context.theme) ?? fallback
  } catch {
    return fallback
  }
}

// Inline Markdown: **bold** becomes <b>, `code` loses its backticks.
function inline(text: string) {
  return String(text)
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
    .filter((part) => part !== '')
    .map((part) => {
      if (part.startsWith('**') && part.endsWith('**')) return <b>{part.slice(2, -2)}</b>
      if (part.startsWith('`') && part.endsWith('`')) return part.slice(1, -1)
      return part
    })
}

function ReportBlock(props: { context: TuiContext; block: Block }) {
  const ctx = props.context
  const base = () => themeColor(ctx, (t) => t.text.base, '#d4d4d4')
  const muted = () => themeColor(ctx, (t) => t.text.muted, DIM)
  const accent = () => themeColor(ctx, (t) => t.text.accent ?? t.primary, '#60a5fa')
  const block = props.block

  if (block.type === 'blank') return <box height={1} />
  if (block.type === 'heading') {
    return (
      <text fg={block.level <= 3 ? accent() : base()} wrapMode="none">
        <b>{inline(block.text)}</b>
      </text>
    )
  }
  if (block.type === 'bullet') {
    return <text fg={base()}>{['• ', ...inline(block.text)]}</text>
  }
  if (block.type === 'paragraph') {
    return <text fg={base()}>{inline(block.text)}</text>
  }
  // table: one flex column per Markdown column, so OpenTUI does the alignment
  return (
    <box flexDirection="row" gap={3} paddingLeft={1}>
      <For each={block.columns}>
        {(column) => (
          <box
            flexDirection="column"
            flexShrink={0}
            alignItems={column.right ? 'flex-end' : 'flex-start'}
          >
            <text fg={muted()} wrapMode="none">
              <b>{column.title}</b>
            </text>
            <For each={column.cells}>
              {(cell) => (
                <text fg={base()} wrapMode="none">
                  {inline(cell)}
                </text>
              )}
            </For>
          </box>
        )}
      </For>
    </box>
  )
}

function ReportDialog(props: { context: TuiContext; report: () => string | null; reload: () => void }) {
  const ctx = props.context
  const muted = () => themeColor(ctx, (t) => t.text.muted, DIM)
  const base = () => themeColor(ctx, (t) => t.text.base, '#d4d4d4')
  const rows = Math.max(8, Math.floor((ctx.renderer?.height ?? 30) * 0.6))
  // The scrollbox fills whatever height it is given, so give it the measured
  // height of the report (capped at `rows`). Until the first measurement it
  // keeps the old fixed height, so a missing callback only costs empty space.
  const [contentHeight, setContentHeight] = createSignal<number | null>(null)
  const visibleHeight = () => {
    const measured = contentHeight()
    return measured === null ? rows : Math.min(Math.max(1, measured), rows)
  }
  let scroll: ScrollBox | undefined

  // Same keys as OpenCode's own scrollable dialogs; Esc is handled by the
  // dialog stack. useKeyboard registers per mount and cleans up on close.
  const onKey = (key: { name?: string }) => {
    if (key?.name === 'r') return props.reload()
    if (!scroll) return
    if (key?.name === 'up' || key?.name === 'k') return scroll.scrollBy(-1)
    if (key?.name === 'down' || key?.name === 'j') return scroll.scrollBy(1)
    if (key?.name === 'pageup') return scroll.scrollBy(-rows)
    if (key?.name === 'pagedown') return scroll.scrollBy(rows)
    if (key?.name === 'home') return scroll.scrollTo(0)
    if (key?.name === 'end') return scroll.scrollTo(scroll.scrollHeight)
  }
  if (typeof opentui.useKeyboard === 'function') opentui.useKeyboard(onKey)

  return (
    <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
      <box flexDirection="row" justifyContent="space-between" paddingBottom={1}>
        <text fg={base()} wrapMode="none">
          <b>/zai-limits</b>
        </text>
        <text fg={muted()} wrapMode="none">
          {'↑↓ scroll · r refresh · esc close'}
        </text>
      </box>
      <scrollbox ref={(r: ScrollBox) => (scroll = r)} height={visibleHeight()} scrollbarOptions={{ visible: false }}>
        <box
          flexDirection="column"
          flexShrink={0}
          onSizeChange={function (this: { height: number }) {
            setContentHeight(this.height)
          }}
        >
          <Show
            when={props.report()}
            fallback={<text fg={muted()}>Loading usage from the monitoring API…</text>}
          >
            <box flexDirection="column">
              <For each={parseReport(props.report())}>
                {(block) => <ReportBlock context={ctx} block={block} />}
              </For>
            </box>
          </Show>
        </box>
      </scrollbox>
    </box>
  )
}

function openReport(context: TuiContext) {
  const [report, setReport] = createSignal<string | null>(null)
  const load = async () => {
    setReport(null)
    try {
      // Same report as the opencode-zai-limits tool (detailed: per-model rows included).
      setReport(await executeGlmQuota({ detailed: true }))
    } catch (error) {
      setReport(`### ⚠️ Error\n\n${error instanceof Error ? error.message : String(error)}`)
    }
  }
  context.ui.dialog.show(() => <ReportDialog context={context} report={report} reload={load} />)
  context.ui.dialog.set({ size: 'large' })
  load()
}

export default {
  id: 'opencode-zai-limits-tui',
  async setup(context: TuiContext) {
    // Solid signal so every refresh repaints the footer (stays live in long
    // sessions). 'solid-js' is mapped to OpenCode's own runtime for plugins.
    const [line, setLine] = createSignal<MeterLine | null>(null)

    // readMeter never throws; a transient failure keeps the last line.
    const refresh = async () => setLine(nextMeterLine(line(), await readMeter()))

    await refresh()
    const timer = setInterval(refresh, REFRESH_MS)
    if (timer.unref) timer.unref()

    const renderFooter = (gateOnModel: boolean, sessionID?: string) => {
      // Reading context.ui.model.current() and the line() signal inside render
      // makes this repaint on model switches AND every 2-min refresh.
      // The prompt footer is also mounted on the home screen, where the
      // home.footer slot already draws the meter — render it there only
      // inside a real session (sessionID present) to avoid a duplicate.
      const model = gateOnModel ? context.ui.model.current() : null
      const current = line()
      if (gateOnModel && (!sessionID || detectPlatform(String(model?.providerID ?? '')) === null)) {
        return <text> </text>
      }
      if (!current) return <text> </text>
      return <text fg={TONE_COLORS[current.tone]}>{current.text}</text>
    }

    context.ui.slot({
      append: 'prompt.footer.status',
      render: (props) => renderFooter(true, props?.sessionID),
    })
    context.ui.slot({
      append: 'home.footer.status',
      render: () => renderFooter(false),
    })

    // `/zai-limits`: a TUI command, not a Markdown command, so no agent runs
    // and nothing is sent to a model. The keymap layer is registered from an
    // `app` slot (it needs a reactive owner), like OpenCode's built-in /stats.
    context.ui.slot({
      append: 'app',
      render: () => {
        context.keymap.layer(() => ({
          mode: 'global',
          commands: [
            {
              id: 'glm.limits',
              title: 'GLM credit limits',
              description: 'Z.ai GLM Coding Plan usage report (no model call, no credits)',
              group: 'System',
              palette: true,
              slash: { name: 'zai-limits' },
              run() {
                openReport(context)
              },
            },
          ],
        }))
        return null
      },
    })

    return () => clearInterval(timer)
  },
}
