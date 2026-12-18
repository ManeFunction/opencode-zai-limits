/**
 * Reads the meter of the key OpenCode is using: one request, `quota/limit`,
 * instead of the full report of every key. The terminal footer (`tui.tsx`)
 * and the desktop strip (`gui.tsx`) both read it here, so they show the
 * same line and treat the same failures the same way.
 */

import { getEndpoints } from './api/endpoints.js';
import { queryEndpoint } from './api/client.js';
import { parseQuota } from './quota.js';
import { formatMeter, meterProblem } from './report/meter.js';
import type { MeterLine } from './report/meter.js';
import { readCredentials } from './utils/credentials.js';
import { errorKind } from './utils/error-formatter.js';

/**
 * One reading. `transient` marks a failure the next refresh may not repeat
 * (timeout, 5xx, rate limit): a meter keeps its last line then; see {@link nextMeterLine}.
 */
export interface MeterReading {
  line: MeterLine;
  transient: boolean;
}

/** Read the meter; never throws. */
export async function readMeter(): Promise<MeterReading> {
  try {
    const { keys, problem } = await readCredentials();
    const key = keys[0];
    if (!key) {
      return problem
        ? { line: meterProblem('cannot read the key store — open /zai-limits', 'low'), transient: false }
        : { line: meterProblem('no key — run /connect', 'none'), transient: false };
    }
    const response = await queryEndpoint(getEndpoints(key.platform), key.token, 'quotaLimit');
    const line = formatMeter(parseQuota(response.data));
    return { line: line ?? meterProblem('no quota data', 'none'), transient: false };
  } catch (error) {
    // A rejected key or a denied account will not fix itself; anything else may.
    const kind = errorKind(error);
    if (kind === 'auth') return { line: meterProblem('key rejected — run /connect', 'low'), transient: false };
    if (kind === 'forbidden') return { line: meterProblem('access denied — open /zai-limits', 'low'), transient: false };
    return { line: meterProblem('usage unavailable', 'none'), transient: true };
  }
}

/** The line a meter shows after a reading: a transient failure keeps the last line, if there is one. */
export function nextMeterLine(previous: MeterLine | null, reading: MeterReading): MeterLine {
  return reading.transient && previous ? previous : reading.line;
}
