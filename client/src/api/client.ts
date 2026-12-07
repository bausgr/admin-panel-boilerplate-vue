// fetch() wrapper for the JSON API. Tokens live in httpOnly cookies; this code never sees them.
import type { ApiErrorBody } from '@shared/api-types';
import type { FieldErrors } from '@shared/schemas';

/** A non-2xx API answer: the server's message plus per-field errors (400/409 from forms). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: FieldErrors = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Text to show for any error thrown by `api()`. */
export function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Could not reach the server. Please try again.';
}

/** CSRF double-submit: the server sets a readable csrf_token cookie; echo it in a header. */
export function csrfToken(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/** Fallback: Express sets the csrf_token cookie on every response, but if it is missing (cleared, or a cached page), any API response sets it. */
export async function ensureCsrfCookie(): Promise<void> {
  if (!csrfToken()) await fetch('/api/auth/me').catch(() => undefined);
}

function withCsrf(init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  const token = csrfToken();
  if (token) headers.set('X-CSRF-Token', token);
  return { ...init, headers, credentials: 'same-origin' };
}

let refreshing: Promise<boolean> | null = null;

/** POST /api/auth/refresh once, even if several requests hit 401 at the same time. */
function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/api/auth/refresh', withCsrf({ method: 'POST' }))
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

let onUnauthorized: () => void = () => {};

/** Called when a request is still 401 after the refresh attempt (main.ts redirects to sign-in). */
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as JSON. */
  body?: unknown;
  signal?: AbortSignal;
  /** false: no refresh/retry on 401 (sign-in, logout). Default true. */
  refresh?: boolean;
  /** false: a final 401 only throws, without calling the unauthorized handler. Default true. */
  redirectOn401?: boolean;
}

async function readError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as ApiErrorBody;
  return new ApiError(body.error || `Request failed (${res.status}).`, res.status, body.fields ?? {});
}

/** Calls the API and returns the parsed JSON (undefined for 204). Throws ApiError for non-2xx answers. */
export async function api<T>(url: string, options: ApiOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, refresh = true, redirectOn401 = true } = options;
  const init: RequestInit = { method, signal };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json' };
  }

  let res = await fetch(url, withCsrf(init));
  if (res.status === 401 && refresh) {
    // Retry even if this tab's refresh lost: another tab sharing the cookies may have just renewed them.
    await refreshSession();
    res = await fetch(url, withCsrf(init));
  }
  if (!res.ok) {
    const error = await readError(res);
    if (res.status === 401 && refresh && redirectOn401) onUnauthorized();
    throw error;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
