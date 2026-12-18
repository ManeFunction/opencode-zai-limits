/**
 * The meter line, the same in the terminal footer and the desktop strip.
 *
 * `z.ai | 3h 33m : 45% | 2d : 20%`
 * - 1st segment (5h window): time to reset + used %; hidden while the window
 *   has not started (nothing used), e.g. `z.ai | 2d : 20%`
 * - 2nd segment (weekly window): time left + used %; days only once a day or
 *   more is left, hours and minutes under a day
 * - Nothing used in either window: `z.ai | full`
 * Percentages are USED, the same figure as the report's Usage column.
 *
 * The tone follows the 5-hour credits left: `ok` above 50 %, `warn` above
 * 20 %, `low` below; `none` (dimmed) when there is no 5-hour window or no
 * figures. Each surface maps the tone to its colours.
 *
 * Pure, like the report: `readMeter` (../meter.ts) fetches, this formats.
 */

import type { Quota, QuotaWindow } from '../quota.js';
import { formatDuration, timeUntil } from '../utils/duration.js';

export type MeterTone = 'ok' | 'warn' | 'low' | 'none';

/** What a meter shows: its text, and the tone it is drawn in. */
export interface MeterLine {
  text: string;
  tone: MeterTone;
}

function usedPct(window: QuotaWindow | null): number | null {
  if (!window || window.percentage === null) return null;
  return Math.max(0, Math.min(100, window.percentage));
}

function toneOf(used5h: number | null): MeterTone {
  if (used5h === null) return 'none';
  const left = 100 - used5h;
  return left > 50 ? 'ok' : left > 20 ? 'warn' : 'low';
}

/** `3h 33m : 45%`, or the share alone without a reset time. */
function segment(used: number, window: QuotaWindow | null, now: number, style: 'full' | 'short'): string {
  const left = timeUntil(window?.resetsAt, now);
  const share = `${Math.round(used)}%`;
  return left === null ? share : `${formatDuration(left, style)} : ${share}`;
}

/**
 * The meter line of a quota.
 * @param quota - The parsed `quota/limit` answer of the key OpenCode is using
 * @param now - Clock for the countdowns (ms since epoch)
 * @returns The line, or null when the quota has neither the 5-hour nor the weekly window
 */
export function formatMeter(quota: Quota, now: number = Date.now()): MeterLine | null {
  const u5 = usedPct(quota.fiveHour);
  const uw = usedPct(quota.weekly);
  if (u5 === null && uw === null) return null;
  const tone = toneOf(u5);
  // Nothing used in any known window: no countdowns to show.
  if ((u5 ?? 0) <= 0 && (uw ?? 0) <= 0) return { text: 'z.ai | full', tone };
  const parts = [
    ...(u5 !== null && u5 > 0 ? [segment(u5, quota.fiveHour, now, 'full')] : []),
    ...(uw !== null ? [segment(uw, quota.weekly, now, 'short')] : [])
  ];
  return { text: `z.ai | ${parts.join(' | ')}`, tone };
}

/** A meter that has no figures to show, and says why: `z.ai | key rejected — run /connect`. */
export function meterProblem(problem: string, tone: MeterTone): MeterLine {
  return { text: `z.ai | ${problem}`, tone };
}
