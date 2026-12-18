import { ERROR_FORMAT } from './markdown-constants.js'

/**
 * Sanitizes error messages by replacing authentication tokens with ***
 * to prevent token exposure in logs and error outputs.
 *
 * @param message - The error message that may contain a token
 * @param token - Optional authentication token to sanitize from the message
 * @returns The sanitized message with tokens replaced by ***
 */
export function sanitizeToken(message: string, token?: string): string {
  if (!token || token === '') {
    return message
  }

  return message.replaceAll(token, '***')
}

/**
 * What went wrong, decided once where the answer is read (`api/client.ts`):
 * - `auth`: the API does not accept the key (HTTP 401, or `code` 1000 / 401 in a 200 envelope)
 * - `forbidden`: the key is known, the account may not do this (403)
 * - `rate-limit`: too many requests (429)
 * - `server`: a 5xx, or any other failure the API reported
 * - `network`: no answer (timeout, refused connection, DNS)
 * - `response`: an answer that is not the JSON expected
 * Callers branch on this, never on the title or the code of the message.
 */
export type ErrorKind = 'auth' | 'forbidden' | 'rate-limit' | 'server' | 'network' | 'response'

/**
 * An error whose message is a ready-to-show, token-sanitized Markdown block
 * (built with {@link createMarkdownError}). Callers check it with
 * `instanceof` and show `message` as is; any other error is wrapped first.
 */
export class GlmReportError extends Error {
  readonly kind: ErrorKind
  /** The code the API answered with (HTTP status, or the `code` of an error envelope), when there was one. */
  readonly status: number | undefined

  constructor(markdown: string, kind: ErrorKind, status?: number) {
    super(markdown)
    this.name = 'GlmReportError'
    this.kind = kind
    this.status = status
  }
}

/** The kind of any failure: a {@link GlmReportError}'s own, `server` for anything else. */
export function errorKind(error: unknown): ErrorKind {
  return error instanceof GlmReportError ? error.kind : 'server'
}

/**
 * One-line summary of a report error, e.g. "Authentication Failed (401)".
 */
export function summarizeError(error: unknown): string {
  if (error instanceof GlmReportError) {
    const title = error.message.split('\n')[0].replace(ERROR_FORMAT.TITLE_PREFIX, '').trim()
    return error.status ? `${title} (${error.status})` : title
  }
  return 'Request failed'
}

/**
 * Create a Markdown-formatted error message for Glamour TUI rendering.
 *
 * Format:
 * ```
 * ### ⚠️ {title}
 *
 * - **key**: value
 *
 * {description}
 *
 * **How to fix:**
 * 1. step
 * ```
 *
 * @param title - Error title (appended after ⚠️ emoji)
 * @param metadata - Key-value pairs shown as bold-labeled bullet items
 * @param description - Plain text description of the error
 * @param steps - Optional numbered fix steps
 * @returns Markdown-formatted error string
 */
export function createMarkdownError(
  title: string,
  metadata: Record<string, string>,
  description: string,
  steps?: string[]
): string {
  const parts: string[] = []

  // Title: ### ⚠️ {title}
  parts.push(`${ERROR_FORMAT.TITLE_PREFIX}${title}`)

  // Metadata bullets (if any)
  const metaEntries = Object.entries(metadata)
  if (metaEntries.length > 0) {
    parts.push('')
    for (const [key, value] of metaEntries) {
      parts.push(`- **${key}**: ${value}`)
    }
  }

  // Description
  parts.push('')
  parts.push(description)

  // Fix steps (if any)
  if (steps && steps.length > 0) {
    parts.push('')
    parts.push(ERROR_FORMAT.FIX_HEADER)
    for (let i = 0; i < steps.length; i++) {
      parts.push(`${i + 1}. ${steps[i]}`)
    }
  }

  return parts.join('\n')
}
