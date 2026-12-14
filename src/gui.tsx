/**
 * Desktop part of the opencode-zai-limits plugin (`./gui-experimental`).
 *
 * For OpenCode Desktop, which does not load the TUI part:
 * - A credit meter in the strip at the bottom of every window (`window.bottom`),
 *   the line the terminal UI shows in its footers. Click opens the report.
 * - The `/zai-limits` command (also in the command palette): the report of
 *   every stored key in a dialog. No agent, no model call.
 *
 * A window can neither read the credential store nor open a connection: Node
 * built-ins are inert there. So `main`, the plugin's code in the desktop
 * app's main process, reads the keys and calls the monitoring API with the
 * same `executeGlmQuota` as the tool, and the window asks it over an Ipc.
 *
 * The meter is read from the report of the first key, the one OpenCode is
 * using: the same quota table the dialog shows, so the two cannot disagree.
 *
 * Built by `vite build` into one CommonJS file (vite.config.ts), as OpenCode
 * Desktop requires. The app supplies `solid-js`, `effect` and
 * `@opencode/plugin/gui` at runtime; nothing of that is bundled.
 */
import { Schema } from 'effect'
import { Command, Ipc, Plugin, Slot } from '@opencode/plugin/gui'
import type { Context } from '@opencode/plugin/gui'
import { createSignal } from 'solid-js'
import { executeGlmQuota } from './index.js'

const REFRESH_MS = 2 * 60 * 1000

/** main -> window: the Markdown report, as the `opencode-zai-limits` tool returns it. */
const Report = Ipc.define({
  id: 'opencode-zai-limits.report',
  methods: {
    read: { input: Schema.Struct({ detailed: Schema.Boolean }), output: Schema.String }
  }
})

/**
 * `z.ai | 1h 55m : 27% | 4h 45m : 66%`, read from the quota table of the
 * first key in the report; null when the report has no such table.
 */
function meterOf(markdown: string): string | null {
  const part = (label: string): string | null => {
    const match = new RegExp(`^\\| • ${label} \\| [^|]*\\| (\\d+(?:\\.\\d+)?)% \\| ([^|]+) \\|`, 'm').exec(markdown)
    if (!match) return null
    const share = `${Math.round(Number(match[1]))}%`
    // `1h 55m (12:19)` -> `1h 55m`; the monthly MCP pool has `—` instead.
    const until = match[2].trim().replace(/ \([^)]*\)$/, '')
    return until === '—' ? share : `${until} : ${share}`
  }
  const parts = [part('5h Credits'), part('Weekly Credits')].filter((part): part is string => part !== null)
  return parts.length === 0 ? null : `z.ai | ${parts.join(' | ')}`
}

/** The colour of the meter: what is left of the first window decides, as in the terminal UI. */
function colorOf(meter: string): string {
  // The first segment is `<time left> : <share>%`, or `<share>%` alone without a reset time.
  const used = Number(/^z\.ai \| (?:[^|%]*: )?(\d+)%/.exec(meter)?.[1] ?? 0)
  const remaining = 100 - used
  return remaining > 50 ? '#22c55e' : remaining > 20 ? '#eab308' : '#ef4444'
}

function Meter(props: { meter: string | null; failed: boolean; open: () => void }) {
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
        color: props.meter ? colorOf(props.meter) : 'inherit',
        opacity: props.meter ? '1' : '0.6',
        cursor: 'pointer',
        'white-space': 'nowrap'
      }}
      onClick={() => props.open()}
    >
      {props.meter ?? (props.failed ? 'z.ai ⚠️ usage unavailable' : 'z.ai …')}
    </button>
  )
}

function ReportDialog(props: { ctx: Context; close: () => void }) {
  const ui = props.ctx.ui
  const [text, setText] = createSignal('Loading usage from the monitoring API…')
  const [busy, setBusy] = createSignal(true)
  const refresh = async () => {
    setBusy(true)
    try {
      // Read the client where it is called: it changes after the server restarts.
      setText(await props.ctx.main(Report).read({ detailed: true }))
    } catch (error) {
      setText(`Could not read the usage: ${error instanceof Error ? error.message : String(error)}`)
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
      <div
        style={{
          'max-height': '60vh',
          overflow: 'auto',
          'white-space': 'pre-wrap',
          'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
          'font-size': '12px',
          'line-height': '1.5'
        }}
      >
        {text()}
      </div>
    </ui.Dialog>
  )
}

export default Plugin.define({
  main(ctx) {
    ctx.provide(Report, {
      read: (input) => executeGlmQuota({ detailed: input.detailed })
    })
  },
  setup(ctx) {
    const [meter, setMeter] = createSignal<string | null>(null)
    const [failed, setFailed] = createSignal(false)
    /** Reads the report of the keys once. A refresh that already runs is not started again. */
    const refresh = async () => {
      try {
        setMeter(meterOf(await ctx.main(Report).read({ detailed: false })))
        setFailed(false)
      } catch {
        // A failed read is shown as such; the next tick may succeed.
        setFailed(true)
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), REFRESH_MS)

    const open = () =>
      ctx.dialogs.open((dialog) => <ReportDialog ctx={ctx} close={dialog.close} />, { replace: true })

    ctx.add(Slot, {
      at: 'window.bottom',
      render: () => <Meter meter={meter()} failed={failed()} open={open} />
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

    return () => clearInterval(timer)
  }
})
