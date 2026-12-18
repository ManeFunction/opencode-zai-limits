/**
 * Desktop part of the opencode-zai-limits plugin (`./gui-experimental`).
 *
 * For OpenCode Desktop, which does not load the TUI part:
 * - A credit meter in the strip at the bottom of every window (`window.bottom`),
 *   the same line, in the same colours, as the terminal footer. Click opens
 *   the report.
 * - The `/zai-limits` command (also in the command palette): the report of
 *   every stored key in a dialog, drawn like the terminal dialog, with real
 *   tables. No agent, no model call.
 *
 * A window can neither read the credential store nor open a connection: Node
 * built-ins are inert there. So `main`, the plugin's code in the desktop
 * app's main process, reads the keys and calls the monitoring API with the
 * same `executeGlmQuota` as the tool, and the window asks it over an Ipc.
 * Both parts read the Markdown with the same parser as the terminal dialog
 * (`report/markdown.ts`), so none of them can read the report differently.
 *
 * The meter is kept by `main`, once for all windows: every two minutes it
 * asks for the quota of the key OpenCode is using (one request, `readMeter`,
 * the terminal footer's reading too) and pushes the line to every window as
 * the Ipc's state. Windows keep no timer of their own. Opening or refreshing
 * the report refreshes the meter as well.
 *
 * Built by `vite build` into one CommonJS file (vite.config.ts), as OpenCode
 * Desktop requires. Its types for `@opencode/plugin/gui` are a local copy of
 * the slice used here (types/opencode-plugin-gui.d.ts), not the SDK package. The app supplies `solid-js`, `effect` and
 * `@opencode/plugin/gui` at runtime; nothing of that is bundled.
 */
import { Schema } from 'effect'
import { Command, Ipc, Plugin, Slot } from '@opencode/plugin/gui'
import type { Context } from '@opencode/plugin/gui'
import { createSignal, For, Show } from 'solid-js'
import type { JSX } from 'solid-js'
import { executeGlmQuota } from './index.js'
import { nextMeterLine, readMeter } from './meter.js'
import type { MeterLine, MeterTone } from './report/meter.js'
import { parseReport } from './report/markdown.js'
import type { Block, TableColumn } from './report/markdown.js'

const REFRESH_MS = 2 * 60 * 1000

const TONES = ['ok', 'warn', 'low', 'none'] as const satisfies readonly MeterTone[]

/** What every window's meter shows: the line and its tone, or null before the first reading. */
const MeterState = Schema.NullOr(Schema.Struct({ text: Schema.String, tone: Schema.Literals(TONES) }))
type MeterState = typeof MeterState.Type

/**
 * main -> window: the meter, as state main pushes to every window, and the
 * Markdown report, as the `opencode-zai-limits` tool returns it.
 */
const Report = Ipc.define({
  id: 'opencode-zai-limits.report',
  state: MeterState,
  methods: {
    read: { input: Schema.Struct({ detailed: Schema.Boolean }), output: Schema.String }
  }
})

/** The terminal footer's colours; `none` is the strip's own text colour, dimmed. */
const TONE_COLORS: Record<MeterTone, string> = { ok: '#22c55e', warn: '#eab308', low: '#ef4444', none: 'inherit' }

function Meter(props: { state: MeterState | undefined; open: () => void }) {
  const line = () => props.state ?? null
  return (
    <button
      type="button"
      title="Z.ai GLM Coding Plan: open the usage report"
      style={{
        'font-size': '12px',
        'line-height': '20px',
        padding: '0 10px',
        border: 'none',
        background: 'transparent',
        color: TONE_COLORS[line()?.tone ?? 'none'],
        opacity: (line()?.tone ?? 'none') === 'none' ? '0.6' : '1',
        cursor: 'pointer',
        'white-space': 'nowrap'
      }}
      onClick={() => props.open()}
    >
      {line()?.text ?? 'z.ai …'}
    </button>
  )
}

// ---------------------------------------------------------------------------
// The report, drawn
// ---------------------------------------------------------------------------

const TEXT = { margin: '2px 0', 'padding-left': '14px', 'text-indent': '-14px' }
const HEADING: Record<number, JSX.CSSProperties> = {
  3: { 'font-size': '16px', 'font-weight': 600, margin: '4px 0 8px' },
  // The name of a key above its part.
  4: { 'font-size': '13px', 'font-weight': 600, margin: '14px 0 4px' },
  // A section of the report.
  5: {
    'font-size': '11.5px',
    'font-weight': 600,
    margin: '12px 0 4px',
    'text-transform': 'uppercase',
    'letter-spacing': '0.05em',
    opacity: '0.65'
  }
}

/** Inline Markdown: `**bold**` becomes strong, `code` loses its backticks. */
function inline(text: string): (string | JSX.Element)[] {
  return String(text)
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .filter((part) => part !== '')
    .map((part) => {
      if (part.startsWith('**') && part.endsWith('**')) return <strong>{part.slice(2, -2)}</strong>
      if (part.startsWith('`') && part.endsWith('`')) return part.slice(1, -1)
      return part
    })
}

function cellStyle(column: TableColumn, head: boolean): JSX.CSSProperties {
  const side = column.right ? 'right' : 'left'
  return {
    padding: '5px 20px 5px 0',
    'white-space': 'nowrap',
    'text-align': side,
    'font-weight': head ? 600 : 400,
    'border-bottom': head ? '1px solid rgba(128,128,128,0.35)' : '1px solid rgba(128,128,128,0.12)'
  }
}

function TableView(props: { columns: TableColumn[] }) {
  // The parser keeps columns; a row is the n-th cell of every column.
  const rows = () => {
    const count = Math.max(0, ...props.columns.map((column) => column.cells.length))
    return Array.from({ length: count }, (_, index) => index)
  }
  return (
    <table style={{ 'border-collapse': 'collapse', margin: '2px 0 8px' }}>
      <thead>
        <tr>
          <For each={props.columns}>{(column) => <th style={cellStyle(column, true)}>{inline(column.title)}</th>}</For>
        </tr>
      </thead>
      <tbody>
        <For each={rows()}>
          {(row) => (
            <tr>
              <For each={props.columns}>{(column) => <td style={cellStyle(column, false)}>{inline(column.cells[row] ?? '')}</td>}</For>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  )
}

function BlockView(props: { block: Block }) {
  const block = props.block
  if (block.type === 'blank') return <div style={{ height: '6px' }} />
  if (block.type === 'heading') {
    return <div style={HEADING[Math.min(block.level, 5)] ?? HEADING[5]}>{inline(block.text)}</div>
  }
  if (block.type === 'bullet') return <div style={TEXT}>• {inline(block.text)}</div>
  if (block.type === 'paragraph') return <div style={{ margin: '6px 0' }}>{inline(block.text)}</div>
  return <TableView columns={block.columns} />
}

function ReportDialog(props: { ctx: Context; close: () => void }) {
  const ui = props.ctx.ui
  const [text, setText] = createSignal('')
  const [failed, setFailed] = createSignal(false)
  const [busy, setBusy] = createSignal(true)
  const refresh = async () => {
    setBusy(true)
    try {
      // Read the client where it is called: it changes after the server restarts.
      setText(await props.ctx.main(Report).read({ detailed: true }))
      setFailed(false)
    } catch (error) {
      setText(`Could not read the usage: ${error instanceof Error ? error.message : String(error)}`)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  void refresh()
  return (
    <ui.Dialog
      title="Z.ai GLM Coding Plan"
      size="large"
      footer={
        <>
          <ui.Button variant="neutral" disabled={busy()} onClick={() => void refresh()}>
            Refresh
          </ui.Button>
          <ui.Button variant="contrast" onClick={props.close}>
            Close
          </ui.Button>
        </>
      }
    >
      <div style={{ 'max-height': '62vh', overflow: 'auto', 'font-size': '13px', 'line-height': '1.5' }}>
        <Show when={!failed()} fallback={<div style={{ 'white-space': 'pre-wrap' }}>{text()}</div>}>
          <For each={parseReport(busy() && text() === '' ? null : text())}>
            {(block) => <BlockView block={block} />}
          </For>
        </Show>
      </div>
    </ui.Dialog>
  )
}

export default Plugin.define({
  main(ctx) {
    let state: MeterLine | null = null
    let running: Promise<void> | null = null
    let timer: ReturnType<typeof setInterval> | undefined
    /** Reads the meter once; a refresh that already runs is joined, not started again. */
    const refresh = (): Promise<void> =>
      (running ??= readMeter()
        .then((reading) => {
          state = nextMeterLine(state, reading)
          provider.changed()
        })
        .finally(() => {
          running = null
        }))
    /**
     * Polls from the first time a window asks for the meter, until the app
     * quits: no requests before any window shows it. The Ipc does not say
     * when the last window stops listening, so the timer is not stopped then.
     */
    const start = () => {
      if (timer) return
      void refresh()
      timer = setInterval(() => void refresh(), REFRESH_MS)
    }
    const provider = ctx.provide(Report, {
      state: () => {
        start()
        return state
      },
      read: async (input) => {
        // The report is fresh now; let the meter catch up with it.
        void refresh()
        return executeGlmQuota({ detailed: input.detailed })
      }
    })
    return () => clearInterval(timer)
  },
  setup(ctx) {
    const report = ctx.main(Report)

    const open = () =>
      ctx.dialogs.open((dialog) => <ReportDialog ctx={ctx} close={dialog.close} />, { replace: true })

    ctx.add(Slot, {
      at: 'window.bottom',
      render: () => <Meter state={report.state()} open={open} />
    })
    ctx.add(Command, {
      id: 'limits',
      title: 'GLM credit limits',
      description: 'Z.ai GLM Coding Plan usage report (no model call, no credits)',
      group: 'System',
      slash: { name: 'zai-limits' },
      run: () => {
        open()
      }
    })
  }
})
