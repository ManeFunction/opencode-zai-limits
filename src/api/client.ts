/**
 * HTTP client module
 * Makes HTTPS requests to Z.ai API endpoints
 */

import * as https from 'node:https';
import type { Endpoints } from './endpoints.js';
import { sanitizeToken, createMarkdownError, GlmReportError } from '../utils/error-formatter.js';
import type { ErrorKind } from '../utils/error-formatter.js';

/**
 * HTTP request timeout in milliseconds (10 seconds)
 */
const REQUEST_TIMEOUT_MS = 10000;

/**
 * Maximum length for response body in parse errors before truncation
 */
const MAX_PARSE_ERROR_BODY_LENGTH = 200;

const AUTH_401_DEFAULT_BODY = 'Unauthorized';
/** How the monitor API rejects a key inside an HTTP 200 envelope: code 1000, `msg` "身份验证失败" (authentication failed). */
const ENVELOPE_AUTH_FAILED = 1000;
const ENVELOPE_AUTH_FAILED_MSG = /身份验证失败/;
const AUTH_403_DEFAULT_BODY = 'Forbidden';
const API_429_DEFAULT_BODY = 'Too Many Requests';
const API_5XX_DEFAULT_BODIES = [
  'Internal Server Error',
  'Bad Gateway',
  'Service Unavailable',
  'Gateway Timeout'
] as const;

/**
 * API response type
 */
interface ApiResponse {
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Network error with code property
 */
interface NetworkError extends Error {
  code?: string;
}

/**
 * HTTP request options
 */
interface RequestOptions {
  url: string;
  authToken: string;
  queryParams?: string;
}

/**
 * Format network error with Markdown message
 * @param error - Network error object
 * @param authToken - Auth token to sanitize from error messages
 * @returns Formatted error with Markdown message
 */
function formatNetworkError(error: NetworkError, authToken: string): GlmReportError {
  const code = error.code;
  let message = '';

  if (code === 'ETIMEDOUT') {
    message = createMarkdownError(
      'Request Failed',
      { Code: code },
      'Connection timeout after 10 seconds.',
      ['Check your network connection.', 'Try again.']
    );
  } else if (code === 'ECONNREFUSED') {
    message = createMarkdownError(
      'Request Failed',
      { Code: code },
      'Unable to connect to server.',
      ['Check your network connection.', 'Try again.']
    );
  } else {
    // Other network errors - sanitize token from original message
    message = createMarkdownError(
      'Request Failed',
      code ? { Code: code } : {},
      sanitizeToken(error.message, authToken),
      ['Check your network connection.', 'Try again.']
    );
  }

  return new GlmReportError(message, 'network');
}

/** Where a failure code came from: the HTTP status line, or the `code` of an error envelope in a 200 answer. */
type CodeSource = 'http' | 'envelope';

function codeLabel(source: CodeSource): string {
  return source === 'http' ? 'Status' : 'Code';
}

function formatErrorWithDetails(
  title: string,
  baseMessage: string,
  statusCode: number,
  source: CodeSource,
  sanitizedBody: string,
  ignoredBodies: readonly string[],
  steps: string[]
): string {
  const metadata: Record<string, string> = {
    [codeLabel(source)]: String(statusCode)
  };

  if (sanitizedBody && !ignoredBodies.includes(sanitizedBody)) {
    metadata.Details = sanitizedBody;
  }

  return createMarkdownError(title, metadata, baseMessage, steps);
}

/**
 * Format authentication error with Markdown message
 * @param statusCode - HTTP status (401, 403) or envelope code (401, 403, 1000)
 * @param source - Where the code came from
 * @param responseBody - Response body from API
 * @param authToken - Auth token to sanitize from error messages
 * @returns Formatted error with Markdown message
 */
function formatAuthError(statusCode: number, source: CodeSource, responseBody: string, authToken: string): GlmReportError {
  // Sanitize response body first to prevent token exposure
  const sanitizedBody = sanitizeToken(responseBody, authToken);
  let message = '';
  let kind: ErrorKind = 'auth';

  // 401 over HTTP; 1000 in an envelope. The API answers in Chinese whatever
  // `Accept-Language` says, so the known rejection is not repeated as a detail.
  if (statusCode === 401 || statusCode === ENVELOPE_AUTH_FAILED) {
    message = formatErrorWithDetails(
      'Authentication Failed',
      'Authentication failed. Please check your credentials.',
      statusCode,
      source,
      sanitizedBody,
      [AUTH_401_DEFAULT_BODY],
      ['Run `/connect` to re-authenticate.', 'Check if your subscription has expired.']
    );
  } else if (statusCode === 403) {
    kind = 'forbidden';
    message = formatErrorWithDetails(
      'Access Denied',
      "Access denied. You don't have permission.",
      statusCode,
      source,
      sanitizedBody,
      [AUTH_403_DEFAULT_BODY],
      ['Check your account permissions.', 'Try again after access is restored.']
    );
  } else {
    message = createMarkdownError(
      'Authentication Error',
      { [codeLabel(source)]: String(statusCode) },
      sanitizedBody,
      ['Check your credentials and try again.']
    );
  }

  return new GlmReportError(message, kind, statusCode);
}

/**
 * Format API error with Markdown message
 * @param statusCode - HTTP status (429, 500, etc.) or envelope code
 * @param source - Where the code came from
 * @param responseBody - Response body from API
 * @param authToken - Auth token to sanitize from error messages
 * @returns Formatted error with Markdown message
 */
function formatApiError(statusCode: number, source: CodeSource, responseBody: string, authToken: string): GlmReportError {
  // Sanitize response body first to prevent token exposure
  const sanitizedBody = sanitizeToken(responseBody, authToken);
  let message = '';
  let kind: ErrorKind = 'server';

  if (statusCode === 429) {
    kind = 'rate-limit';
    message = formatErrorWithDetails(
      'Rate Limited',
      'Too many requests. Please try again later.',
      statusCode,
      source,
      sanitizedBody,
      [API_429_DEFAULT_BODY],
      ['Wait a moment and retry.']
    );
  } else if (statusCode >= 500) {
    message = formatErrorWithDetails(
      'Server Error',
      'Server error. Please try again later.',
      statusCode,
      source,
      sanitizedBody,
      API_5XX_DEFAULT_BODIES,
      ['Try again later.']
    );
  } else {
    message = createMarkdownError(
      'Request Failed',
      { [codeLabel(source)]: String(statusCode) },
      sanitizedBody,
      ['Try again.']
    );
  }

  return new GlmReportError(message, kind, statusCode);
}

/**
 * Format JSON parse error with Markdown message
 * @param responseBody - Response body that failed to parse
 * @param authToken - Auth token to sanitize from error messages
 * @returns Formatted error with Markdown message
 */
function formatParseError(responseBody: string, authToken: string): GlmReportError {
  // Sanitize response body first to prevent token exposure
  const sanitizedBody = sanitizeToken(responseBody, authToken);
  
  // Use simple message if body is empty
  if (!sanitizedBody) {
    return new GlmReportError(createMarkdownError(
      'Unexpected Response',
      {},
      'Invalid JSON response. The server returned malformed data.',
      ['Try again later.']
    ), 'response');
  }

  // Truncate extremely long response bodies to keep the Details section readable
  const bodyToDisplay = sanitizedBody.length > MAX_PARSE_ERROR_BODY_LENGTH 
    ? `${sanitizedBody.substring(0, MAX_PARSE_ERROR_BODY_LENGTH)}...` 
    : sanitizedBody;
  
  const message = createMarkdownError(
    'Unexpected Response',
    { Details: bodyToDisplay },
    'Invalid JSON response. The server returned malformed data.',
    ['Try again later.']
  );
  return new GlmReportError(message, 'response');
}

/**
 * Make HTTPS request to API endpoint
 * @param options - Request options
 * @returns Promise resolving to API response
 */
function makeRequest(options: RequestOptions): Promise<ApiResponse> {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(options.url);
    const fullPath = options.queryParams 
      ? `${parsedUrl.pathname}?${options.queryParams}` 
      : parsedUrl.pathname;

    const port = parsedUrl.port ? Number(parsedUrl.port) : 443;
    const httpsOptions: https.RequestOptions = {
      hostname: parsedUrl.hostname,
      port,
      path: fullPath,
      method: 'GET',
      headers: {
        'Authorization': options.authToken, // NO "Bearer" prefix
        'Accept-Language': 'en-US,en',
        'Content-Type': 'application/json'
      }
    };

    const req = https.request(httpsOptions, (res) => {
      let data = '';
      // Decode as a stream so multi-byte characters split across chunks
      // (Chinese model names, error bodies) are not garbled.
      res.setEncoding('utf8');

      res.on('data', (chunk: string) => {
        data += chunk;
      });

      res.on('end', () => {
        const statusCode = res.statusCode ?? 0;
        if (statusCode !== 200) {
          reject(
            statusCode === 401 || statusCode === 403
              ? formatAuthError(statusCode, 'http', data, options.authToken)
              : formatApiError(statusCode, 'http', data, options.authToken)
          );
          return;
        }

        let json: ApiResponse;
        try {
          json = JSON.parse(data) as ApiResponse;
        } catch {
          // Use formatParseError for invalid JSON responses
          reject(formatParseError(data, options.authToken));
          return;
        }
        // The monitor API reports most failures (a bad key included) as HTTP
        // 200 with an envelope: {"code":401,"msg":"…","success":false}.
        if (json.success === false) {
          const code = typeof json.code === 'number' ? json.code : 0;
          const msg = typeof json.msg === 'string' ? json.msg : '';
          // A key the API does not accept: code 1000 with "身份验证失败". It is an
          // authentication failure, whatever the status suggests, so it must not
          // read as a server error that goes away by itself.
          const rejectedKey = code === ENVELOPE_AUTH_FAILED && ENVELOPE_AUTH_FAILED_MSG.test(msg);
          reject(
            code === 401 || code === 403 || rejectedKey
              ? formatAuthError(code, 'envelope', rejectedKey ? '' : msg, options.authToken)
              : formatApiError(code, 'envelope', msg, options.authToken)
          );
          return;
        }
        resolve(json);
      });
    });

    // Set request timeout
    req.setTimeout(REQUEST_TIMEOUT_MS);

    req.on('timeout', () => {
      req.destroy();
      const timeoutError = new Error('Request timeout') as NetworkError;
      timeoutError.code = 'ETIMEDOUT';
      reject(formatNetworkError(timeoutError, options.authToken));
    });

    req.on('error', (error: NetworkError) => {
      reject(formatNetworkError(error, options.authToken));
    });

    req.end();
  });
}

/**
 * Query a single endpoint
 * @param endpoints - Endpoints configuration
 * @param authToken - Authentication token
 * @param endpointKey - Which endpoint to query ('modelUsage' | 'toolUsage' | 'quotaLimit' | 'creditsPack')
 * @param queryParams - Optional query parameters
 * @returns Promise resolving to API response
 */
async function queryEndpoint(
  endpoints: Endpoints,
  authToken: string,
  endpointKey: 'modelUsage' | 'toolUsage' | 'quotaLimit' | 'creditsPack',
  queryParams?: string
): Promise<ApiResponse> {
  // The Credits Pack has no endpoint on every platform; the caller leaves it out there.
  const url: string = endpoints[endpointKey] ?? '';
  return makeRequest({ url, authToken, queryParams });
}

export type { ApiResponse };
export { queryEndpoint };
