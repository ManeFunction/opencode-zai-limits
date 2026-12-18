/**
 * Everything the TUI part (`src/tui.tsx`) needs from the server part, in one
 * module. tui.tsx imports only `../dist/tui-support.js`, so its single link
 * into the compiled code is checked by `npm run typecheck` against the
 * emitted declarations.
 */

export { executeGlmQuota } from './index.js';
export { nextMeterLine, readMeter } from './meter.js';
export type { MeterReading } from './meter.js';
export type { MeterLine, MeterTone } from './report/meter.js';
export { detectPlatform } from './api/platforms.js';
export { parseReport } from './report/markdown.js';
export type { Block, TableColumn } from './report/markdown.js';
