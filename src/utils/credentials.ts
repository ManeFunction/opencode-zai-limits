/**
 * Credential discovery module
 * Finds the Z.ai / Zhipu API keys for the GLM Coding Plan.
 *
 * Priority order (first match wins):
 *   1. OpenCode v2 credential store (SQLite `opencode.db`, opened read-only
 *      with Bun's built-in `bun:sqlite`, Node's built-in `node:sqlite`, or
 *      the `sqlite3` CLI — no dependencies either way).
 *   2. OpenCode v1 `auth.json` (XDG path; legacy LOCALAPPDATA on Windows).
 *   3. Environment variables (development/testing).
 *
 * `listCredentials()` returns every distinct key from all three sources in
 * that order; `getCredentials()` is the first of them. `readCredentials()`
 * also says why `opencode.db` could not be read, when it exists and none of
 * the three readers could open it.
 */

import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Platform } from '../api/platforms.js';
import { detectPlatform } from '../api/platforms.js';
import { getAuthFilePathCandidates } from './auth-path.js';

/** Provider ids accepted as ZAI/ZHIPU credential owners. */
export const CANDIDATE_PROVIDER_IDS = [
  'zai-coding-plan',
  'zai',
  'z-ai',
  'z.ai',
  'zhipu',
  'zhipuai'
] as const;

/** Resolved credentials plus where they came from (shown in report header). */
export interface Credentials {
  token: string;
  platform: Platform;
  source: 'opencode.db' | 'auth.json' | 'environment';
  label: string;
}

/** Timeout for the sqlite3 CLI fallback. */
const SQLITE_TIMEOUT_MS = 5000;

/**
 * Why `opencode.db` exists but could not be read. Without it the keys stored
 * there are invisible, so the report says what is missing instead of
 * pretending there are no keys.
 * - `no-cli`: neither built-in driver is there and `sqlite3` is not on PATH.
 * - `old-cli`: `sqlite3` is older than 3.33, which added `-json`.
 * - `failed`: the CLI ran and failed (locked or damaged database, …); `detail` says how.
 */
export interface StoreProblem {
  kind: 'no-cli' | 'old-cli' | 'failed';
  dbPath: string;
  detail: string | null;
}

/** What the credential store gave: its keys, or why it could not be read. */
export interface StoreRead {
  keys: Credentials[];
  problem: StoreProblem | null;
}

/**
 * Extract API key from an auth entry (string or object).
 * @param entry - Auth entry value
 * @returns API key or null
 */
export function extractKeyFromEntry(entry: unknown): string | null {
  if (typeof entry === 'string') return entry;
  if (typeof entry === 'object' && entry !== null) {
    const obj = entry as Record<string, unknown>;
    for (const keyName of ['apiKey', 'api_key', 'token', 'key', 'accessToken', 'auth_token']) {
      if (typeof obj[keyName] === 'string') return obj[keyName] as string;
    }
  }
  return null;
}

interface CredentialRow {
  integration_id?: unknown;
  label?: unknown;
  value?: unknown;
}

/**
 * Resolve the OpenCode v2 data directory (XDG-compatible).
 */
function opencodeDataDir(): string {
  return process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
}

/** The slice of `bun:sqlite` used here; Bun is not in this project's types. */
interface BunSqliteModule {
  Database: new (
    filename: string,
    options: { readonly: boolean }
  ) => {
    query(sql: string): { all(): unknown[] };
    close(): void;
  };
}

/**
 * Run a read-only query through Bun's built-in SQLite driver. OpenCode runs
 * plugins inside its own Bun runtime, so this needs no `sqlite3` CLI and no
 * dependency. Returns null when not running under Bun or when the query
 * fails, so the caller can fall back to the CLI.
 */
async function queryWithBunSqlite(dbPath: string, sql: string): Promise<CredentialRow[] | null> {
  if (!('Bun' in globalThis)) return null;
  try {
    // A variable specifier keeps tsc (and Node) from resolving `bun:sqlite`.
    const specifier = 'bun:sqlite';
    const { Database } = (await import(specifier)) as BunSqliteModule;
    const db = new Database(dbPath, { readonly: true });
    try {
      return db.query(sql).all() as CredentialRow[];
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/** The slice of `node:sqlite` used here; it is newer than this project's Node types. */
interface NodeSqliteModule {
  DatabaseSync: new (
    filename: string,
    options: { readOnly: boolean }
  ) => {
    prepare(sql: string): { all(): unknown[] };
    close(): void;
  };
}

/**
 * Run a read-only query through Node's built-in SQLite driver (`node:sqlite`,
 * without a flag since Node 22.13). This is what OpenCode Desktop's main
 * process runs the plugin on: no Bun there, and often no `sqlite3` CLI.
 * Returns null when the module is not there or the query fails, so the
 * caller can fall back to the CLI.
 */
async function queryWithNodeSqlite(dbPath: string, sql: string): Promise<CredentialRow[] | null> {
  try {
    // A variable specifier keeps tsc from resolving a module its Node types do not have.
    const specifier = 'node:sqlite';
    const { DatabaseSync } = (await import(specifier)) as NodeSqliteModule;
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return db.prepare(sql).all() as CredentialRow[];
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/** Rows of a query, or why none of the readers could run it. */
type SqliteResult = { rows: CredentialRow[] } | { problem: StoreProblem };

/**
 * Run a read-only query against a SQLite database: Bun's built-in driver,
 * then Node's, then the sqlite3 CLI. When all of them fail, says why, so
 * the caller can tell the user instead of showing no keys.
 */
async function querySqlite(dbPath: string, sql: string): Promise<SqliteResult> {
  const rows = (await queryWithBunSqlite(dbPath, sql)) ?? (await queryWithNodeSqlite(dbPath, sql));
  return rows ? { rows } : querySqliteCli(dbPath, sql);
}

/**
 * Run a read-only query via the sqlite3 CLI (3.33+, for `-json`) and parse
 * its output. The last resort, when no built-in driver is there.
 */
function querySqliteCli(dbPath: string, sql: string): Promise<SqliteResult> {
  const problem = (kind: StoreProblem['kind'], detail: string | null = null): SqliteResult => ({
    problem: { kind, dbPath, detail }
  });
  return new Promise((resolve) => {
    try {
      execFile(
        'sqlite3',
        ['-readonly', '-json', dbPath, sql],
        { timeout: SQLITE_TIMEOUT_MS },
        (error: (Error & { code?: unknown }) | null, stdout: string, stderr: string) => {
          if (error) {
            if (error.code === 'ENOENT') resolve(problem('no-cli'));
            // Before 3.33: `sqlite3: Error: unknown option: -json`.
            else if (/unknown option/i.test(stderr) && /json/i.test(stderr)) resolve(problem('old-cli'));
            else resolve(problem('failed', (stderr || error.message).trim().split('\n')[0] || null));
            return;
          }
          // No matching rows: the CLI prints nothing at all.
          if (!stdout.trim()) {
            resolve({ rows: [] });
            return;
          }
          try {
            const parsed = JSON.parse(stdout) as unknown;
            resolve({ rows: Array.isArray(parsed) ? (parsed as CredentialRow[]) : [] });
          } catch {
            resolve(problem('failed', 'sqlite3 printed something that is not JSON'));
          }
        }
      );
    } catch (error) {
      resolve(problem('failed', error instanceof Error ? error.message : String(error)));
    }
  });
}

/**
 * Read credentials from the OpenCode v2 credential store (SQLite).
 *
 * OpenCode v2 replaced auth.json with `<data>/opencode/opencode.db`; keys
 * live in the `credential` table where `value` is JSON (for example
 * {"type":"key","key":"…"}) and `integration_id` is the provider id.
 * Rows are ordered active-first, then most recently updated, so the current
 * key comes before stale or inactive copies.
 * @returns One entry per usable row ([] when there is no database), or why
 *   the database exists and could not be read
 */
export async function getCredentialsFromOpenCodeDb(): Promise<StoreRead> {
  const dbPath = path.join(opencodeDataDir(), 'opencode', 'opencode.db');
  if (!fs.existsSync(dbPath)) {
    return { keys: [], problem: null };
  }

  const idList = CANDIDATE_PROVIDER_IDS.map((id) => `'${id.replace(/'/g, "''")}'`).join(',');
  const sql = `SELECT integration_id, label, value FROM credential WHERE integration_id IN (${idList}) ORDER BY active DESC, time_updated DESC`;
  const result = await querySqlite(dbPath, sql);
  if ('problem' in result) {
    return { keys: [], problem: result.problem };
  }

  const keys: Credentials[] = [];
  for (const row of result.rows) {
    try {
      if (typeof row.value !== 'string') continue;
      const token = extractKeyFromEntry(JSON.parse(row.value));
      const providerId = typeof row.integration_id === 'string' ? row.integration_id : '';
      if (token) {
        const platform = detectPlatform(providerId);
        if (platform) {
          keys.push({
            token,
            platform,
            source: 'opencode.db',
            label: typeof row.label === 'string' && row.label ? row.label : providerId
          });
        }
      }
    } catch {
      // Skip malformed rows and keep probing
    }
  }
  return { keys, problem: null };
}

/**
 * Read credentials from the OpenCode v1 auth.json.
 * Probes EVERY candidate path so a stale or partial file at one location
 * does not mask valid credentials at another.
 * @returns One entry per provider found, or [] if not found
 */
export function getCredentialsFromAuthJson(): Credentials[] {
  const keys: Credentials[] = [];
  for (const authPath of getAuthFilePathCandidates()) {
    if (!fs.existsSync(authPath)) continue;
    try {
      const content = fs.readFileSync(authPath, 'utf-8');
      const authData = JSON.parse(content) as Record<string, unknown>;

      for (const providerId of CANDIDATE_PROVIDER_IDS) {
        const entry = authData[providerId];
        if (entry) {
          const token = extractKeyFromEntry(entry);
          const platform = detectPlatform(providerId);
          if (token && platform) {
            keys.push({ token, platform, source: 'auth.json', label: providerId });
          }
        }
      }
    } catch {
      // Silent fail, try next candidate / fallback method
    }
  }
  return keys;
}

/**
 * Read credentials from environment variables (development/testing).
 * @returns One entry per variable set, or [] if not found
 */
export function getCredentialsFromEnv(): Credentials[] {
  const keys: Credentials[] = [];
  const zai = process.env.ZAI_API_KEY;
  if (zai) {
    keys.push({ token: zai, platform: 'ZAI', source: 'environment', label: 'env:ZAI_API_KEY' });
  }
  const zhipu = process.env.ZHIPU_API_KEY || process.env.ZHIPUAI_API_KEY;
  if (zhipu) {
    keys.push({ token: zhipu, platform: 'ZHIPU', source: 'environment', label: 'env:ZHIPU_API_KEY' });
  }
  return keys;
}

/**
 * Read credentials: opencode.db → auth.json → environment.
 * Every distinct key is listed once, by the source that has it first; the
 * first entry is the key OpenCode is using. `problem` says why opencode.db
 * could not be read, so its keys may be missing from the list.
 */
export async function readCredentials(): Promise<StoreRead> {
  const store = await getCredentialsFromOpenCodeDb();
  const keys = [...store.keys, ...getCredentialsFromAuthJson(), ...getCredentialsFromEnv()];
  return {
    keys: keys.filter((key, index) => keys.findIndex((other) => other.token === key.token) === index),
    problem: store.problem
  };
}

/**
 * List credentials: the keys of {@link readCredentials}.
 * @returns Credentials, or [] if not found anywhere
 */
export async function listCredentials(): Promise<Credentials[]> {
  return (await readCredentials()).keys;
}

/**
 * Get the key OpenCode is using: the first of {@link listCredentials}.
 * @returns Credentials or null if not found anywhere
 */
export async function getCredentials(): Promise<Credentials | null> {
  return (await listCredentials())[0] ?? null;
}
