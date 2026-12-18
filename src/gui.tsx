/**
 * Desktop part of the opencode-zai-limits plugin (`./gui-experimental`).
 *
 * For OpenCode Desktop, which does not load the TUI part:
 * - A credit meter in the strip at the bottom of every window (`window.bottom`),
 *   the line the terminal UI shows in its footers. Click opens the report.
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
 * asks for the quota and the Credits Pack of the key OpenCode is using (two
 * requests, `readMeter`) and pushes the line to every window as the Ipc's
 * state. Windows keep no timer of their own. The line is built from the same
 * parsed quota as the report's tables (`report/meter.ts`), so the two cannot
 * disagree; opening or refreshing the report refreshes the meter as well.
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
import { executeGlmQuota, readMeter } from './index.js'
import { parseReport } from './report/markdown.js'
import type { Block, TableColumn } from './report/markdown.js'

const REFRESH_MS = 2 * 60 * 1000

/** What every window's meter shows: the line, or a short problem when there is none. */
const MeterState = Schema.Struct({ meter: Schema.NullOr(Schema.String), problem: Schema.NullOr(Schema.String) })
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

/**
 * The colour of the meter: the window in the worst state decides. The
 * terminal footer looks at the 5-hour credits only. Here the week counts
 * too, but only once it is nearly used up: half a week left is no warning.
 */
function colorOf(meter: string): string {
  // The first segment is the 5-hour window; the others are the week and anything the plan adds.
  const tones = [...meter.matchAll(/(\d+)%/g)].map((match, index) => {
    const left = 100 - Number(match[1])
    const [yellow, red] = index === 0 ? [50, 20] : [20, 5]
    return left > yellow ? 0 : left > red ? 1 : 2
  })
  return ['#22c55e', '#eab308', '#ef4444'][tones.length === 0 ? 0 : Math.max(...tones)]
}

function Meter(props: { state: MeterState | undefined; open: () => void }) {
  const meter = () => props.state?.meter ?? null
  const problem = () => props.state?.problem ?? null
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
        color: meter() ? colorOf(meter()!) : 'inherit',
        opacity: meter() ? '1' : '0.6',
        cursor: 'pointer',
        'white-space': 'nowrap'
      }}
      onClick={() => props.open()}
    >
      {meter() ?? (problem() ? `z.ai ⚠️ ${problem()}` : 'z.ai …')}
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
    let state: MeterState = { meter: null, problem: null }
    let running: Promise<void> | null = null
    let timer: ReturnType<typeof setInterval> | undefined
    /** Reads the meter once; a refresh that already runs is joined, not started again. */
    const refresh = (): Promise<void> =>
      (running ??= readMeter()
        .then((reading) => {
          // A transient failure keeps the last line: the next tick may succeed.
          if (reading.transient && state.meter) return
          state = { meter: reading.meter, problem: reading.problem }
          provider.changed()
        })
        .catch(() => undefined)
        .finally(() => {
          running = null
        }))
    /** Polls only once a window has asked for the meter: no requests while no window shows it. */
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
