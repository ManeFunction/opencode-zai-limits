/**
 * The desktop meter line, built from the parsed quota and Credits Pack.
 *
 * `z.ai | 1h 55m : 27% | 4d 2h : 66% | Pack 5.2% (17 Feb)`
 *
 * Pure, like the report: the main process of the desktop part fetches the
 * quota and the pack of the key OpenCode is using and builds the line here,
 * so the meter needs two requests instead of the whole report of every key.
 * It reads the same fields the report's Quota Usage and Credits Pack tables
 * show, so the two cannot disagree.
 */

import { API_TIME_ZONE } from '../quota.js';
import type { CreditsPack, Quota, QuotaWindow } from '../quota.js';
import { formatDuration, timeUntil } from '../utils/duration.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * One window: `1h 55m : 27%`. A window that has just been reset has nothing
 * used and no reset time yet: the 5-hour one is whole then and says so
 * (`5h : 0%`); any other shows its share alone.
 */
function windowPart(window: QuotaWindow | null, now: number, whole?: string): string | null {
  if (window?.percentage == null) return null;
  const share = `${Math.round(window.percentage)}%`;
  const left = timeUntil(window.resetsAt, now);
  if (left === null) return share === '0%' && whole ? `${whole} : ${share}` : share;
  return `${formatDuration(left)} : ${share}`;
}

/** `Pack 5.2% (17 Feb)`: the share used and the local day the pack in use expires; null without both. */
function packPart(pack: CreditsPack | null): string | null {
  if (!pack) return null;
  const fromAmounts = pack.balance !== null && pack.magnitude ? 100 * (1 - pack.balance / pack.magnitude) : null;
  const used = pack.remainingPercent !== null ? 100 - pack.remainingPercent : fromAmounts;
  if (used === null || !pack.expiresAt) return null;
  // Z.ai writes `yyyy-MM-dd HH:mm:ss` in UTC+8, without a zone.
  const expires = new Date(`${pack.expiresAt.replace(' ', 'T')}${API_TIME_ZONE}`);
  if (Number.isNaN(expires.getTime())) return null;
  return `Pack ${used.toFixed(1)}% (${expires.getDate()} ${MONTHS[expires.getMonth()]})`;
}

/**
 * The meter line, or null when the quota has neither the 5-hour nor the weekly window.
 * @param quota - The parsed `quota/limit` answer of the key OpenCode is using
 * @param pack - Its Credits Pack, or null when there is none or it could not be read
 * @param now - Clock for the countdowns (ms since epoch)
 */
export function formatDesktopMeter(quota: Quota, pack: CreditsPack | null, now: number = Date.now()): string | null {
  const parts = [windowPart(quota.fiveHour, now, '5h'), windowPart(quota.weekly, now)].filter(
    (part): part is string => part !== null
  );
  if (parts.length === 0) return null;
  const extra = packPart(pack);
  return `z.ai | ${[...parts, ...(extra ? [extra] : [])].join(' | ')}`;
}
