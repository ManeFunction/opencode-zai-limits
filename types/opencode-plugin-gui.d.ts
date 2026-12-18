/**
 * The slice of `@opencode/plugin/gui` that src/gui.tsx uses, for type-checking only.
 *
 * OpenCode Desktop supplies the module at runtime; the bundle keeps it external
 * (vite.config.ts). The SDK package itself is not installed: its dependency tree
 * (npm's own pacote, tar, minimatch, …) brought 16 audit advisories into the
 * development install for a few types. The same reason the server and TUI parts
 * declare their host API shapes themselves.
 *
 * Copied from @opencode/plugin 2.5.1 (dist/gui/core.d.ts, registries.d.ts,
 * host-apis.d.ts, context.d.ts, plugin.d.ts), trimmed to what is used. When
 * gui.tsx starts to use more of the API, copy its signature from the SDK of
 * the OpenCode version the plugin targets.
 */
declare module '@opencode/plugin/gui' {
  import type { JSX } from 'solid-js'

  export type Cleanup = () => void

  /** An Effect schema, as far as these types need it: the decoded type. */
  type Codec = { readonly Type: unknown }
  type TypeOf<C> = C extends Codec ? C['Type'] : void

  // --- Ipc (core.d.ts) ------------------------------------------------------

  export interface IpcMethod {
    readonly input?: Codec
    readonly output?: Codec
  }

  export interface IpcSpec {
    readonly id: string
    readonly state?: Codec
    readonly methods: Readonly<Record<string, IpcMethod>>
    readonly events?: Readonly<Record<string, Codec>>
  }

  export interface Ipc<S extends IpcSpec = IpcSpec> {
    readonly kind: 'ipc'
    readonly id: string
    readonly spec: S
  }

  export const Ipc: {
    define: <const S extends IpcSpec>(spec: S) => Ipc<S>
  }

  export interface IpcCallOptions {
    readonly signal?: AbortSignal
  }

  export type IpcClient<S extends IpcSpec> = {
    readonly [Name in keyof S['methods']]: S['methods'][Name] extends { readonly input: Codec }
      ? (input: TypeOf<S['methods'][Name]['input']>, options?: IpcCallOptions) => Promise<TypeOf<S['methods'][Name]['output']>>
      : (options?: IpcCallOptions) => Promise<TypeOf<S['methods'][Name]['output']>>
  } & {
    /** This window's state, as main last pushed it; undefined until the first snapshot. Reactive. */
    state(): TypeOf<S['state']> | undefined
  }

  export interface Caller {
    readonly window: number
    readonly signal: AbortSignal
  }

  export type IpcImpl<S extends IpcSpec> = {
    readonly [Name in keyof S['methods']]: (
      input: TypeOf<S['methods'][Name]['input']>,
      caller: Caller
    ) => TypeOf<S['methods'][Name]['output']> | Promise<TypeOf<S['methods'][Name]['output']>>
  } & (S['state'] extends Codec ? { state(window: number): TypeOf<S['state']> } : unknown)

  export interface IpcProvider<S extends IpcSpec> {
    /** Re-reads `impl.state` and sends it to the subscribed windows (one window when given). */
    changed(window?: number): void
    dispose(): void
  }

  // --- Registries (core.d.ts, registries.d.ts) ------------------------------

  const brand: unique symbol
  export interface Registry<T> {
    readonly kind: 'registry'
    readonly id: string
    readonly [brand]?: T
  }

  export interface Command {
    readonly id: string
    readonly title: string
    readonly description?: string
    readonly keywords?: string
    readonly group?: string
    readonly slash?: { readonly name: string; readonly arguments?: true; readonly after?: string }
    readonly hidden?: true
    readonly enabled?: boolean
    run(input?: string): void | false | Promise<void>
  }
  export const Command: Registry<Command>

  /** Only the slot gui.tsx renders into: the full-width strip under the window content. */
  export interface Slot {
    readonly at: 'window.bottom'
    readonly order?: number
    render(input: Record<string, never>): JSX.Element
  }
  export const Slot: Registry<Slot>

  // --- Host APIs (host-apis.d.ts) -------------------------------------------

  export interface DialogHandle {
    close(): void
  }

  export interface Dialogs {
    open(render: (dialog: DialogHandle) => JSX.Element, options?: { readonly replace?: boolean }): DialogHandle
    active(): boolean
  }

  export interface UiButtonProps {
    readonly children: JSX.Element
    readonly onClick?: (event: MouseEvent) => void
    readonly variant?: 'neutral' | 'contrast' | 'submit' | 'ghost' | 'ghost-muted' | 'danger'
    readonly size?: 'small' | 'normal' | 'large'
    readonly disabled?: boolean
    readonly busy?: boolean
    readonly type?: 'button' | 'submit'
    readonly autofocus?: boolean
    readonly class?: string
  }

  export interface UiDialogProps {
    readonly title: string
    readonly description?: string
    readonly children?: JSX.Element
    readonly footer?: JSX.Element
    readonly size?: 'fit' | 'normal' | 'large' | 'x-large'
    readonly closable?: boolean
  }

  export interface Ui {
    Button(props: UiButtonProps): JSX.Element
    Dialog(props: UiDialogProps): JSX.Element
  }

  // --- Contexts (context.d.ts, main.d.ts) -----------------------------------

  interface BaseContext {
    readonly options: Readonly<Record<string, unknown>>
    add<T>(registry: Registry<T>, item: () => T | undefined): Cleanup
    add<T>(registry: Registry<T>, item: T): Cleanup
  }

  /** What every window entry gets. */
  export interface Context extends BaseContext {
    /** The client of an Ipc this plugin's main entry provides. */
    main<S extends IpcSpec>(token: Ipc<S>): IpcClient<S>
    readonly dialogs: Dialogs
    readonly ui: Ui
  }
  export type SetupContext = Context

  /** The setup context in the main process. */
  export interface MainContext extends BaseContext {
    provide<S extends IpcSpec>(token: Ipc<S>, impl: IpcImpl<S>): IpcProvider<S>
  }

  // --- Plugin (plugin.d.ts) -------------------------------------------------

  export namespace Plugin {
    type Setup = (ctx: SetupContext) => Cleanup | void
    type MainSetup = (ctx: MainContext) => Cleanup | void | Promise<Cleanup | void>
    interface Definition {
      readonly setup?: Setup
      readonly main?: MainSetup
    }
    function define(plugin: Definition & ({ readonly setup: unknown } | { readonly main: unknown })): Definition
  }
}
