/**
 * OpenCode GLM Limits — server part (V2 plugin API)
 *
 * Query Z.ai GLM Coding Plan usage statistics including credit limits,
 * model usage, and MCP tool usage.
 *
 * V2 notes:
 * - The default export is the plain `{ id, setup(ctx) }` object.
 *   `Plugin.define()` in `@opencode/plugin` is an identity function (it
 *   returns its argument), so the SDK dependency is not needed at runtime
 *   and this plugin stays zero-dependency. V1-style plugin functions do
 *   not load in OpenCode V2 — keep this shape.
 * - The tool is registered through `ctx.tool.transform` under the name
 *   `opencode-zai-limits`, so agents can check the quota themselves. The `/zai-limits`
 *   slash command does not go through it: the TUI part (`tui.tsx`) calls
 *   `executeGlmQuota` directly and shows the report in a dialog, with no
 *   agent and no model call.
 * - `options: { codemode: true }` also exposes the tool to Code Mode.
 * - Credential discovery lives in `utils/credentials.ts` and reads the
 *   OpenCode v2 SQLite store (opencode.db) first, then auth.json, then env.
 *   Every distinct key found gets a part in the report; the TUI's footer
 *   meter follows the first one, the key OpenCode is using.
 */

import { getEndpoints } from './api/endpoints.js';
import { queryEndpoint } from './api/client.js';
import type { ApiResponse } from './api/client.js';
import { getTimeWindow, getTimeWindowQueryParams } from './utils/time-window.js';
import { createMarkdownError, GlmReportError, summarizeError } from './utils/error-formatter.js';
import { parseCreditsPack, parseQuota } from './quota.js';
import type { CreditsPack } from './quota.js';
import type { Quota } from './quota.js';
import { formatKeySummary, formatRejectedKeys, formatReport } from './report/format.js';
import type { CreditsPackSection, KeySummary, UsageSection } from './report/format.js';
import type { Credentials } from './utils/credentials.js';
import { listCredentials } from './utils/credentials.js';

// ============================================================================
// CREDENTIAL ERROR
// ============================================================================

/**
 * Create error message for missing credentials
 * @returns Error message with Markdown formatting
 */
function createCredentialError(): string {
  return createMarkdownError('Credentials Not Found', {}, 'Please authenticate first.', [
    'Run `/connect` command in OpenCode TUI.',
    'Select "Z.AI Coding Plan", "Z.AI", or "Zhipu".',
    'OpenCode v2 keeps keys in `~/.local/share/opencode/opencode.db` (table `credential`) — check there is an active Z.AI row and that the `sqlite3` CLI is available.',
    'For development/testing, set `ZAI_API_KEY` or `ZHIPU_API_KEY`.'
  ]);
}

/**
 * Any failure as the Markdown block the report shows in place of a key's tables.
 */
function toMarkdownError(error: unknown): string {
  if (error instanceof GlmReportError) {
    return error.message;
  }
  return createMarkdownError('Error', {}, error instanceof Error ? error.message : String(error));
}

// ============================================================================
// MAIN QUERY FUNCTION
// ============================================================================

/** One key's share of the report: what was read from the API, and the Markdown that stands for the key. */
interface KeyUsage extends KeySummary {
  credentials: Credentials;
  /** The key's report, or the error block that replaces it. */
  report: string;
}

/**
 * Query all usage statistics
 * @param credentials - API credentials
 * @param detailed - Include per-model usage breakdown
 * @returns The key's quota and the Markdown that represents it
 */
async function queryAllUsage(credentials: Credentials, detailed: boolean): Promise<KeyUsage> {
  const endpoints = getEndpoints(credentials.platform);
  // One clock for the whole run, so the printed period, the query and the
  // countdowns cannot straddle an hour boundary.
  const now = new Date();
  const queryParams = getTimeWindowQueryParams(now);
  // The Credits Pack is an add-on: it is asked for where its endpoint exists, and its
  // failure is one row of the report, never the report.
  const [quotaResult, modelResult, toolResult, packResult] = await Promise.allSettled([
    queryEndpoint(endpoints, credentials.token, 'quotaLimit'),
    queryEndpoint(endpoints, credentials.token, 'modelUsage', queryParams),
    queryEndpoint(endpoints, credentials.token, 'toolUsage', queryParams),
    endpoints.creditsPack
      ? queryEndpoint(endpoints, credentials.token, 'creditsPack').then((response) => parseCreditsPack(response.data))
      : Promise.resolve<CreditsPack | null>(null)
  ]);
  // Without the quota response there is no report worth showing (and a bad
  // key fails all three calls the same way): that key's part is the error,
  // which leaves the other keys, if any, untouched.
  if (quotaResult.status === 'rejected') {
    return {
      credentials,
      quota: null,
      error: summarizeError(quotaResult.reason),
      report: toMarkdownError(quotaResult.reason)
    };
  }
  const quota = parseQuota(quotaResult.value.data);
  return {
    credentials,
    quota,
    error: null,
    report: formatReport({
      credentials,
      window: getTimeWindow(now),
      now: now.getTime(),
      quota,
      modelUsage: toSection(modelResult),
      toolUsage: toSection(toolResult),
      detailed,
      creditsPack: toCreditsPackSection(endpoints, packResult)
    })
  };
}

/** The name of a key above its part of a multi-key report. */
function keyHeading(credentials: Credentials): string {
  return `#### 🔑 ${credentials.label} (${credentials.source})`;
}

function toCreditsPackSection(
  endpoints: ReturnType<typeof getEndpoints>,
  result: PromiseSettledResult<CreditsPack | null>
): CreditsPackSection | undefined {
  if (!endpoints.creditsPack) return undefined;
  return result.status === 'rejected' ? { failed: summarizeError(result.reason) } : { data: result.value };
}

function toSection(result: PromiseSettledResult<ApiResponse>): UsageSection {
  if (result.status === 'rejected') {
    return { failed: summarizeError(result.reason) };
  }
  return { data: (result.value.data || result.value) as Record<string, unknown> };
}

/**
 * Execute the GLM quota query and return the Markdown report.
 * Shared by the `opencode-zai-limits` tool and the TUI's `/zai-limits` dialog.
 * @param input - Tool input (`detailed` adds per-model usage breakdown)
 * @returns Markdown report or Markdown error message
 */
export async function executeGlmQuota(input?: { detailed?: boolean }): Promise<string> {
  const detailed = input?.detailed === true;
  try {
    const credentials = await listCredentials();
    if (credentials.length === 0) {
      return createCredentialError();
    }
    const usage = await Promise.all(credentials.map((key) => queryAllUsage(key, detailed)));
    // One key: its report. Several: the report is about the keys the API
    // accepts, a summary row and a part per key; the others are named in
    // one note, so that a rejected or expired key neither hides the others
    // nor takes room. When the API accepts none of them, the errors are
    // the report: one part per key, each under its name.
    const accepted = usage.filter((key) => key.quota !== null);
    const rejected = usage.filter((key) => key.quota === null);
    const note = rejected.length > 0 ? [formatRejectedKeys(rejected)] : [];
    if (usage.length === 1) return usage[0].report;
    if (accepted.length === 1) return [accepted[0].report, ...note].join('\n\n');
    const listed = accepted.length > 0 ? accepted : usage;
    // The note names the keys the report is not about; with no accepted key the error parts already do.
    return [
      formatKeySummary(listed),
      ...listed.map((key) => `${keyHeading(key.credentials)}\n\n${key.report}`),
      ...(accepted.length > 0 ? note : [])
    ].join('\n\n');
  } catch (error) {
    return toMarkdownError(error);
  }
}

// ============================================================================
// PLUGIN (V2)
// ============================================================================

interface ToolEditor {
  add(tool: Record<string, unknown>): void;
}

interface PluginContext {
  tool: {
    transform(fn: (editor: ToolEditor) => Promise<void> | void): Promise<void> | void;
  };
}

interface GlmLimitsPlugin {
  id: string;
  setup(ctx: PluginContext): Promise<void> | void;
}

// Plain object on purpose: `Plugin.define()` from `@opencode/plugin` is an
// identity function (returns its argument), so the SDK would only add
// TypeScript types at a cost of a ~180 MB dependency tree. Keep the shape.
export default {
  id: 'opencode-zai-limits',
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: 'opencode-zai-limits',
        description:
          'Query Z.ai GLM Coding Plan usage statistics including quota limits, model usage, and MCP tool usage',
        input: {
          type: 'object',
          properties: {
            detailed: {
              type: 'boolean',
              description: 'Show detailed usage breakdown (per-model token usage)'
            }
          },
          required: [],
          additionalProperties: false
        },
        options: { codemode: true },
        async execute(input: unknown) {
          const args = (input ?? {}) as { detailed?: boolean };
          return { content: await executeGlmQuota(args) };
        }
      });
    });
  }
} satisfies GlmLimitsPlugin;
