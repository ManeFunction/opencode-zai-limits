/**
 * Markdown usage report
 *
 * Pure rendering: everything comes in through {@link ReportInput} (already
 * fetched and parsed), so the report can be built from fixtures without
 * credentials or network. `executeGlmQuota` in ../index.ts does the I/O.
 */

import { getPlatformName } from '../api/platforms.js';
import {
  MAIN_TITLE_PREFIX,
  MCP_TOOL_LABELS,
  ROW_BULLET,
  SECTION_HEADERS
} from '../utils/markdown-constants.js';
import { formatClock, formatDuration, timeUntil } from '../utils/duration.js';
import { asNumber } from '../quota.js';
import type { CreditsPack } from '../quota.js';
import type { Quota, QuotaWindow } from '../quota.js';
import type { Credentials } from '../utils/credentials.js';
import type { ErrorKind } from '../utils/error-formatter.js';
import type { TimeWindow } from '../utils/time-window.js';

/** The `data` object of a usage endpoint, or why the request failed. */
export type UsageSection = { data: Record<string, unknown> | null } | { failed: string };

export type ReportCredentials = Pick<Credentials, 'platform' | 'label' | 'source'>;

/** An instant as `yyyy-MM-dd HH:mm` in the local time. */
function localTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The Credits Pack of the account, why it could not be read, or that there is none. */
export type CreditsPackSection = { data: CreditsPack | null } | { failed: string };

/** One key's row in the summary table of a multi-key report, or one line of the note about the others. */
export interface KeySummary {
  credentials: ReportCredentials;
  /** Parsed quota, or null when the quota request failed. */
  quota: Quota | null;
  /** Why the quota request failed, when `quota` is null: its kind and its one-line title. */
  error: { kind: ErrorKind; title: string } | null;
}

/** One key's share of a report: what was read from the API, and the Markdown that stands for the key. */
export interface KeyReport extends KeySummary {
  /** The key's report, or the error block that replaces it. */
  report: string;
}

export interface ReportInput {
  credentials: ReportCredentials;
  /** The 24h window the usage endpoints were queried for. */
  window: TimeWindow;
  /** Clock used for reset countdowns (ms since epoch). */
  now: number;
  quota: Quota;
  modelUsage: UsageSection;
  toolUsage: UsageSection;
  /** Adds the per-model token rows. */
  detailed: boolean;
  /** Left out where the platform has no endpoint for the pack. */
  creditsPack?: CreditsPackSection;
}

/**
 * Format number with thousand separators
 */
function formatNumber(num: number): string {
  return num.toLocaleString('en-US');
}

function formatPlanLevel(level: string | null): string {
  if (!level) {
    return '';
  }
  return level.charAt(0).toUpperCase() + level.slice(1).toLowerCase();
}

function formatResetCell(resetAt: number | null, now: number): string {
  const left = timeUntil(resetAt, now);
  if (resetAt === null || left === null) {
    return '—';
  }
  // Countdown plus the local clock time it lands on (Issue #34)
  const overADay = left >= 24 * 60 * 60 * 1000;
  return `${formatDuration(left)} (${formatClock(resetAt, overADay)})`;
}

function formatMarkdownTable(headers: string[], separator: string[], rows: string[][]): string {
  const tableRows = rows.map((row) => `| ${row.join(' | ')} |`);
  return [`| ${headers.join(' | ')} |`, `|${separator.join('|')}|`, ...tableRows].join('\n');
}

function formatMarkdownHeader(
  platformName: string,
  startTime: string,
  endTime: string,
  level: string | null,
  credentials: ReportCredentials
): string {
  const title = level
    ? `${MAIN_TITLE_PREFIX}${formatPlanLevel(level)}`
    : '### 📊 Z.ai GLM Coding Plan';
  const lines = [
    title,
    '',
    `- **Platform**: ${platformName}`,
    `- **Period**: ${startTime} → ${endTime}`
  ];
  lines.push(`- **Key**: ${credentials.label} (${credentials.source})`);
  return lines.join('\n');
}

function formatUsed(window: QuotaWindow | null): string {
  if (window?.used == null || window.total == null) {
    return '—';
  }
  return `**${formatNumber(window.used)} / ${formatNumber(window.total)}**`;
}

function formatUsedPercent(window: QuotaWindow | null): string {
  return window?.percentage == null ? '—' : `${window.percentage.toFixed(1)}%`;
}

function formatQuotaUsageTable(quota: Quota, now: number): string {
  const windows: [string, QuotaWindow | null, boolean][] = [
    [`${ROW_BULLET} 5h Credits`, quota.fiveHour, true],
    [`${ROW_BULLET} Weekly Credits`, quota.weekly, true],
    ...quota.other.map((w): [string, QuotaWindow, boolean] => [`${ROW_BULLET} Credits (unit ${w.unit ?? '?'} × ${w.number ?? '?'})`, w, true]),
    [`${ROW_BULLET} MCP (1 Month)`, quota.mcp, false]
  ];
  const rows = windows
    .filter((entry): entry is [string, QuotaWindow, boolean] => entry[1] !== null)
    .map(([label, window, resets]) => [
      label,
      formatUsed(window),
      formatUsedPercent(window),
      resets ? formatResetCell(window.resetsAt, now) : '—'
    ]);
  return formatMarkdownTable(
    ['Window', 'Value', 'Usage', 'Resets In'],
    ['--------', '------:', '------:', '-----------'],
    rows.length > 0 ? rows : [['No quota data available', '—', '—', '—']]
  );
}

function formatMcpToolLabel(modelCode: string): string {
  return Object.hasOwn(MCP_TOOL_LABELS, modelCode)
    ? MCP_TOOL_LABELS[modelCode as keyof typeof MCP_TOOL_LABELS]
    : modelCode;
}

function formatMcpBreakdownTable(quota: Quota): string {
  const tools = quota.mcp?.tools ?? [];
  const rows = tools.length
    ? tools.map((tool) => [formatMcpToolLabel(tool.code), tool.usage === null ? '—' : formatNumber(tool.usage)])
    : [['No MCP data available', '—']];
  return formatMarkdownTable(['Tool', 'Count'], ['------', '------:'], rows);
}

function formatModelUsageTable(modelData: Record<string, unknown> | null, detailed: boolean): string {
  const totalUsage = modelData?.totalUsage as Record<string, unknown> | undefined;
  const models = (Array.isArray(totalUsage?.modelSummaryList) ? totalUsage.modelSummaryList : [])
    .filter((model): model is Record<string, unknown> => typeof model === 'object' && model !== null)
    .map((model) => ({
      name: typeof model.modelName === 'string' ? model.modelName : 'Unknown',
      tokens: asNumber(model.totalTokens)
    }));
  const modelTokenSum = models.reduce((sum, model) => sum + (model.tokens ?? 0), 0);
  const rows: string[][] = [];
  let calls = asNumber(totalUsage?.totalModelCallCount);
  let tokens = asNumber(totalUsage?.totalTokensUsage);
  // The API sometimes sends zero totals next to a non-empty per-model list.
  // Trust the list then, and drop the call count it cannot back up.
  if (!tokens && modelTokenSum > 0) {
    tokens = modelTokenSum;
    if (!calls) calls = null;
  }
  if (tokens !== null) {
    rows.push([`${ROW_BULLET} Total Tokens (24h)`, formatNumber(tokens)]);
  }
  if (calls !== null) {
    rows.push([`${ROW_BULLET} Total Calls`, formatNumber(calls)]);
  }
  if (detailed) {
    for (const model of models) {
      rows.push([`${ROW_BULLET} ${model.name}`, model.tokens === null ? '—' : formatNumber(model.tokens)]);
    }
  }
  return formatMarkdownTable(['Metric', 'Value'], ['--------', '------:'], rows.length > 0 ? rows : [['No model usage data available', '—']]);
}

function formatToolUsageTable(toolData: Record<string, unknown> | null): string {
  const totalUsage = toolData?.totalUsage as Record<string, unknown> | undefined;
  const counts: [string, number | null][] = [
    [MCP_TOOL_LABELS['search-prime'], asNumber(totalUsage?.totalNetworkSearchCount)],
    [MCP_TOOL_LABELS['web-reader'], asNumber(totalUsage?.totalWebReadMcpCount)],
    [MCP_TOOL_LABELS.zread, asNumber(totalUsage?.totalZreadMcpCount)]
  ];
  const rows = counts
    .filter(([, count]) => count !== null)
    .map(([label, count]) => [label, formatNumber(count as number)]);
  return formatMarkdownTable(['Tool', 'Count'], ['------', '------:'], rows.length > 0 ? rows : [['No tool usage data available', '—']]);
}

function formatSection(section: UsageSection, render: (data: Record<string, unknown> | null) => string): string {
  return 'failed' in section ? `${ROW_BULLET} Unavailable: ${section.failed}` : render(section.data);
}

/**
 * The table that opens a report built from several keys: one row per key,
 * with the figures of its own *Usage* column. Kept as narrow as the quota
 * table (no source, no plan level: each key's part names both), because the
 * /zai-limits dialog clips wide tables.
 */
function formatKeySummary(keys: KeySummary[]): string {
  const rows = keys.map(({ credentials, quota, error }) => [
    `${ROW_BULLET} ${credentials.label}`,
    quota ? 'OK' : (error?.title ?? 'Unavailable'),
    formatUsedPercent(quota?.fiveHour ?? null),
    formatUsedPercent(quota?.weekly ?? null)
  ]);
  return `${MAIN_TITLE_PREFIX}${keys.length} API keys\n\n${formatMarkdownTable(
    ['Key', 'Status', '5h Used', 'Weekly Used'],
    ['----', '------', '--------:', '------------:'],
    rows
  )}`;
}

/**
 * The keys the API did not accept, in one short block: the report is
 * about the keys that work, and these only need to be named.
 */
function formatRejectedKeys(keys: KeySummary[]): string {
  const lines = keys.map(({ credentials, error }) => {
    const reason = error?.title ?? 'Unavailable';
    // Only a rejected key is fixed in OpenCode; a rate limit or a timeout is not.
    const advice = error?.kind === 'auth'
      ? ' Run `/connect` again, or remove the key.'
      : ' It is left out of this report.';
    return `- **${credentials.label}** (${credentials.source}): ${reason}.${advice}`;
  });
  return ['##### ⚠️ Keys not accepted by the API', '', ...lines].join('\n');
}

function formatCreditsPack(section: CreditsPackSection): string {
  // With several packs the row shows their total and the earliest expiry: the pack in use runs out first.
  const columns = ['Pack', 'Left', 'Used', 'Next expiry'];
  const separator = ['----', '------:', '----:', '-------------'];
  if ('failed' in section) {
    // An add-on that could not be read costs one row, never the report.
    return `${SECTION_HEADERS.CREDITS_PACK}\n\n${formatMarkdownTable(columns, separator, [
      [`${ROW_BULLET} Credits Pack`, '—', '—', `Unavailable: ${section.failed}`]
    ])}`;
  }
  const pack = section.data;
  if (!pack) return '';
  const left = pack.balance === null ? '—' : formatNumber(pack.balance);
  const of = pack.magnitude === null ? '' : ` / ${formatNumber(pack.magnitude)}`;
  // `(2 packs, 1 unused)`; only the counts the API sent, and no brackets without any.
  const counts = [
    ...(pack.packs === null ? [] : [`${formatNumber(pack.packs)} pack${pack.packs === 1 ? '' : 's'}`]),
    ...(pack.unusedPacks ? [`${formatNumber(pack.unusedPacks)} unused`] : [])
  ];
  const suffix = counts.length > 0 ? ` (${counts.join(', ')})` : '';
  return `${SECTION_HEADERS.CREDITS_PACK}\n\n${formatMarkdownTable(columns, separator, [
    [
      `${ROW_BULLET} Credits Pack${suffix}`,
      `**${left}${of}**`,
      pack.usedPercent === null ? '—' : `${pack.usedPercent.toFixed(1)}%`,
      pack.expiresAt === null ? '—' : localTime(pack.expiresAt)
    ]
  ])}`;
}

/**
 * Build the full Markdown report.
 */
export function formatReport(input: ReportInput): string {
  const { credentials, window, now, quota, detailed } = input;
  return [
    formatMarkdownHeader(getPlatformName(credentials.platform), window.startTime, window.endTime, quota.level, credentials),
    `${SECTION_HEADERS.QUOTA_USAGE}\n\n${formatQuotaUsageTable(quota, now)}`,
    ...(input.creditsPack ? [formatCreditsPack(input.creditsPack)] : []),
    `${SECTION_HEADERS.MCP_BREAKDOWN}\n\n${formatMcpBreakdownTable(quota)}`,
    `${SECTION_HEADERS.MODEL_USAGE}\n\n${formatSection(input.modelUsage, (data) => formatModelUsageTable(data, detailed))}`,
    `${SECTION_HEADERS.TOOL_USAGE}\n\n${formatSection(input.toolUsage, formatToolUsageTable)}`
  ].join('\n\n');
}

/** The name of a key above its part of a multi-key report. */
function keyHeading(credentials: ReportCredentials): string {
  return `#### 🔑 ${credentials.label} (${credentials.source})`;
}

/**
 * The report of every key found. The report is about the keys the API
 * accepts; the others are named in one note, so that a rejected or expired
 * key neither hides the others nor takes room. When it accepts none, the
 * errors are the report. One key shown: its report alone; several: a summary
 * row each, then a part each under its name.
 */
export function formatKeysReport(keys: KeyReport[]): string {
  const accepted = keys.filter((key) => key.quota !== null);
  const shown = accepted.length > 0 ? accepted : keys;
  const hidden = accepted.length > 0 ? keys.filter((key) => key.quota === null) : [];
  const body =
    shown.length === 1
      ? [shown[0].report]
      : [formatKeySummary(shown), ...shown.map((key) => `${keyHeading(key.credentials)}\n\n${key.report}`)];
  return [...body, ...(hidden.length > 0 ? [formatRejectedKeys(hidden)] : [])].join('\n\n');
}
