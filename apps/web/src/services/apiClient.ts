import type { ApiErrorBody, RefreshResponse } from '@baby-tracker/shared';
import { clearAccessToken, getAccessToken, notifySessionEnded, setAccessToken } from './session.js';

/**
 * Thin typed wrapper over `fetch`, plus the two pieces of transport policy the
 * app needs: attach the access token, and recover from an expired one.
 *
 * No HTTP client dependency — the browser's fetch covers everything.
 */
export const API_BASE_URL: string = import.meta.env.VITE_API_URL ?? '/api/v1';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    'error' in value &&
    typeof (value as ApiErrorBody).error?.code === 'string'
  );
}

/**
 * Builds the outgoing headers.
 *
 * Uses `Headers` rather than a plain object so that all three shapes
 * `RequestInit.headers` accepts (a `Headers`, an entry array, a record) merge
 * correctly, and so a caller can deliberately override a default. Defaults are
 * only applied when the caller has not set that header — which is what makes
 * the `Authorization` header additive rather than destructive.
 */
function buildHeaders(init: RequestInit): Headers {
  const headers = new Headers(init.headers);

  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  // Only for a string body. A FormData or Blob body must keep the browser's
  // own Content-Type, which carries the multipart boundary.
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Centralised, so no individual call ever hand-writes an Authorization
  // header, and requests made while signed out simply carry none.
  const token = getAccessToken();
  if (token !== null && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  return headers;
}

interface Outcome {
  response: Response;
  payload: unknown;
}

const NOT_FROM_API = 'NOT_FROM_API';

/**
 * Reads the body when it is JSON.
 *
 * The API never answers with HTML. An HTML page comes from the hosting in front
 * of it, for example the loading page shown while a sleeping server starts, and
 * can even carry a 200, so it must not pass for a real answer.
 */
async function readPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('text/html')) {
    throw new ApiError(response.status, NOT_FROM_API, 'The API is not available right now');
  }
  return contentType.includes('application/json') ? await response.json() : null;
}

async function send(path: string, init: RequestInit): Promise<Outcome> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    // After the spread, deliberately: both are ours to decide. `credentials`
    // must always be 'include' so the httpOnly refresh cookie is sent
    // (decision D6), and the headers are merged with the caller's rather than
    // replaced by them.
    credentials: 'include',
    headers: buildHeaders(init),
  });

  return { response, payload: await readPayload(response) };
}

function toApiError({ response, payload }: Outcome): ApiError {
  // 304 carries no body by definition, so it can never satisfy a JSON call.
  // We never make a request conditional ourselves; one arriving here means a
  // cache in between revalidated on our behalf. Name it explicitly rather than
  // letting it surface as a bodyless "unexpected error", and never retry it —
  // the server sends `Cache-Control: no-store` on the routes where it would
  // matter, so this is the backstop, not the mechanism.
  if (response.status === 304) {
    return new ApiError(304, 'NOT_MODIFIED', 'The API answered 304 to a request that needs a body');
  }

  if (isApiErrorBody(payload)) {
    return new ApiError(
      response.status,
      payload.error.code,
      payload.error.message,
      payload.error.details,
    );
  }
  return new ApiError(response.status, 'UNEXPECTED_ERROR', response.statusText);
}

const isExpiredAccessToken = ({ response, payload }: Outcome): boolean =>
  response.status === 401 && isApiErrorBody(payload) && payload.error.code === 'TOKEN_EXPIRED';

/**
 * True for a failure that says nothing about the session: no connection, a
 * server that is starting or restarting, or a rate limit. The refresh cookie may
 * still be valid, so these must never sign the user out.
 */
export function isTemporaryFailure(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    // `fetch` rejects with a TypeError when no response arrived at all.
    return error instanceof TypeError;
  }
  if (error.code === NOT_FROM_API) {
    return true;
  }
  return (
    error.code !== 'UNEXPECTED_RESPONSE' &&
    (error.status >= 500 || error.status === 408 || error.status === 429)
  );
}

let inFlightRefresh: Promise<string> | null = null;

async function performRefresh(): Promise<string> {
  // Deliberately a raw fetch rather than `apiFetch`: refreshing must never be
  // able to trigger another refresh.
  const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });

  const payload = await readPayload(response);

  if (!response.ok) {
    const error = toApiError({ response, payload });
    if (!isTemporaryFailure(error)) {
      // The refresh cookie is gone, rotated away or revoked. There is no way
      // back to an authenticated state from here.
      clearAccessToken();
      notifySessionEnded();
    }
    throw error;
  }

  const token = (payload as Partial<RefreshResponse> | null)?.accessToken;
  if (typeof token !== 'string' || token.length === 0) {
    // A 200 without a usable token is not a session; treat it like a failure
    // rather than storing `undefined` and looping on it.
    clearAccessToken();
    notifySessionEnded();
    throw new ApiError(
      response.status,
      'UNEXPECTED_RESPONSE',
      'The refresh response did not contain an access token',
    );
  }

  setAccessToken(token);
  return token;
}

/**
 * Exchanges the refresh cookie for a new access token, at most once at a time.
 *
 * The single in-flight promise is not an optimisation. The API revokes an
 * entire login when an already-rotated refresh token is presented again, so two
 * concurrent refreshes would log the user out. Every caller waits on the same
 * request.
 */
export function refreshAccessToken(): Promise<string> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  const run = performRefresh();
  inFlightRefresh = run;
  run.then(
    () => {
      inFlightRefresh = null;
    },
    () => {
      inFlightRefresh = null;
    },
  );

  return run;
}

/** Test helper: forget any refresh that is in flight. */
export function resetRefreshState(): void {
  inFlightRefresh = null;
}

export async function apiFetch<TResponse>(
  path: string,
  init: RequestInit = {},
): Promise<TResponse> {
  let outcome = await send(path, init);

  if (isExpiredAccessToken(outcome)) {
    try {
      await refreshAccessToken();
    } catch (error) {
      // A temporary failure is reported as itself. Otherwise the session is
      // over, and the original expiry is the useful error.
      throw isTemporaryFailure(error) ? error : toApiError(outcome);
    }
    // Exactly one retry. The replayed request is never retried again, so an
    // endlessly expiring token cannot become an endless loop.
    outcome = await send(path, init);
  }

  if (!outcome.response.ok) {
    throw toApiError(outcome);
  }

  return outcome.payload as TResponse;
}

/**
 * Like `apiFetch`, for an endpoint that answers with a file rather than JSON —
 * the profile photo. It goes through the same `send`, so the access token is
 * attached and an expired one is refreshed and retried exactly once, which a
 * plain `<img src>` could not do (it cannot send the Authorization header).
 */
export async function apiFetchBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const request: RequestInit = {
    ...init,
    headers: { Accept: 'image/*, application/json', ...(init.headers as Record<string, string>) },
  };
  let outcome = await send(path, request);

  if (isExpiredAccessToken(outcome)) {
    try {
      await refreshAccessToken();
    } catch (error) {
      throw isTemporaryFailure(error) ? error : toApiError(outcome);
    }
    outcome = await send(path, request);
  }

  if (!outcome.response.ok) {
    throw toApiError(outcome);
  }

  return outcome.response.blob();
}
