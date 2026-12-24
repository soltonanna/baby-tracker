import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAccessToken, resetSession, setAccessToken } from '../../services/session.js';
import { resetRefreshState } from '../../services/apiClient.js';
import {
  fetchCurrentUser,
  loginAccount,
  logoutAccount,
  registerAccount,
  restoreSession,
} from './api.js';

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const noContent = (): Response => new Response(null, { status: 204 });

/** 304 has no body and, from Express, no Content-Type either. */
const notModified = (): Response => new Response(null, { status: 304 });

const errorBody = (code: string) => ({ error: { code, message: code } });

const USER = { id: 'u1', email: 'anahit@example.com', displayName: 'Anahit' };

let fetchMock: ReturnType<typeof vi.fn>;
const requestedPaths = (): string[] => fetchMock.mock.calls.map((call) => String(call[0]));

/** The answer to the health check that sign-in and registration wait for. */
const serverIsUp = () => fetchMock.mockResolvedValueOnce(json(200, { status: 'ok' }));

beforeEach(() => {
  resetSession();
  resetRefreshState();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('registerAccount / loginAccount', () => {
  it('keeps the access token in memory and returns the user', async () => {
    serverIsUp();
    fetchMock.mockResolvedValueOnce(json(201, { user: USER, accessToken: 'a1', expiresIn: 900 }));

    await expect(registerAccount({} as never)).resolves.toEqual(USER);
    expect(getAccessToken()).toBe('a1');
  });

  it('signs in and stores the token', async () => {
    serverIsUp();
    fetchMock.mockResolvedValueOnce(json(200, { user: USER, accessToken: 'a2', expiresIn: 900 }));

    await expect(loginAccount({} as never)).resolves.toEqual(USER);
    expect(getAccessToken()).toBe('a2');
  });

  it('leaves no token behind when the credentials are rejected', async () => {
    serverIsUp();
    fetchMock.mockResolvedValueOnce(json(401, errorBody('INVALID_CREDENTIALS')));

    await expect(loginAccount({} as never)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(getAccessToken()).toBeNull();
  });

  it('rejects an unusable success body rather than pretending to be signed in', async () => {
    serverIsUp();
    fetchMock.mockResolvedValueOnce(json(200, { nonsense: true }));

    await expect(loginAccount({} as never)).rejects.toMatchObject({
      code: 'UNEXPECTED_RESPONSE',
    });
    expect(getAccessToken()).toBeNull();
  });

  it('waits for a sleeping server, then sends the password exactly once', async () => {
    vi.useFakeTimers();
    const readyAt = Date.now() + 60_000;
    fetchMock.mockImplementation((input: unknown) => {
      if (Date.now() < readyAt) {
        // What the host shows while it starts the server.
        return Promise.resolve(
          new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }),
        );
      }
      return Promise.resolve(
        String(input).endsWith('/health')
          ? json(200, { status: 'ok' })
          : json(200, { user: USER, accessToken: 'a3', expiresIn: 900 }),
      );
    });

    const signedIn = loginAccount({} as never);
    await vi.runAllTimersAsync();

    await expect(signedIn).resolves.toEqual(USER);
    expect(requestedPaths().filter((path) => path.endsWith('/auth/login'))).toHaveLength(1);
  });

  it('never sends the password when the server stays unreachable', async () => {
    vi.useFakeTimers();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    const outcome = expect(loginAccount({} as never)).rejects.toThrow('Failed to fetch');
    await vi.runAllTimersAsync();

    await outcome;
    expect(requestedPaths().every((path) => path.endsWith('/health'))).toBe(true);
  });

  it('does not repeat a registration whose answer was lost', async () => {
    serverIsUp();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(registerAccount({} as never)).rejects.toThrow('Failed to fetch');
    expect(requestedPaths()).toEqual(['/api/v1/health', '/api/v1/auth/register']);
  });
});

describe('fetchCurrentUser', () => {
  it('rejects a /auth/me body without a usable user', async () => {
    setAccessToken('a1');
    fetchMock.mockResolvedValueOnce(json(200, { user: null }));

    await expect(fetchCurrentUser()).rejects.toMatchObject({ code: 'UNEXPECTED_RESPONSE' });
  });

  it('reads the user out of the /auth/me envelope', async () => {
    setAccessToken('a1');
    fetchMock.mockResolvedValueOnce(json(200, { user: USER }));

    await expect(fetchCurrentUser()).resolves.toEqual(USER);
    expect(requestedPaths()).toEqual(['/api/v1/auth/me']);
  });
});

describe('restoreSession', () => {
  it('exchanges the refresh cookie first, then loads the user', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { accessToken: 'fresh', expiresIn: 900 }))
      .mockResolvedValueOnce(json(200, { user: USER }));

    await expect(restoreSession()).resolves.toEqual(USER);

    // Refresh before /auth/me: after a reload there is no access token, and
    // /auth/me would answer UNAUTHORIZED, which is not refreshable.
    expect(requestedPaths()).toEqual(['/api/v1/auth/refresh', '/api/v1/auth/me']);
    expect(getAccessToken()).toBe('fresh');
  });

  it('reaches a concrete state when /auth/me answers 304 Not Modified', async () => {
    // Regression: a cached /auth/me revalidated to 304 after a successful
    // refresh. A 304 has no body, so it cannot answer "who am I" — restoration
    // must still settle rather than hang, which is what left the provider on
    // "Restoring your session…" for ever.
    fetchMock
      .mockResolvedValueOnce(json(200, { accessToken: 'fresh', expiresIn: 900 }))
      .mockResolvedValueOnce(notModified());

    await expect(restoreSession()).resolves.toBeNull();

    expect(requestedPaths()).toEqual(['/api/v1/auth/refresh', '/api/v1/auth/me']);
    expect(getAccessToken()).toBeNull();
  });

  it('settles even if the refresh itself answers 304', async () => {
    fetchMock.mockResolvedValueOnce(notModified());

    await expect(restoreSession()).resolves.toBeNull();
    expect(getAccessToken()).toBeNull();
  });

  it('waits for a server that is still starting instead of signing out', async () => {
    vi.useFakeTimers();
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('starting', { status: 503 }))
      .mockResolvedValueOnce(json(200, { accessToken: 'fresh', expiresIn: 900 }))
      .mockResolvedValueOnce(json(200, { user: USER }));

    const restored = restoreSession();
    await vi.runAllTimersAsync();

    await expect(restored).resolves.toEqual(USER);
    expect(getAccessToken()).toBe('fresh');
  });

  it('still restores the session when the server needs a minute to start', async () => {
    vi.useFakeTimers();
    const readyAt = Date.now() + 60_000;
    fetchMock.mockImplementation((input: unknown) => {
      if (Date.now() < readyAt) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return Promise.resolve(
        String(input).endsWith('/auth/refresh')
          ? json(200, { accessToken: 'fresh', expiresIn: 900 })
          : json(200, { user: USER }),
      );
    });

    const restored = restoreSession();
    await vi.runAllTimersAsync();

    await expect(restored).resolves.toEqual(USER);
  });

  it('gives up after a few attempts when the server stays unreachable', async () => {
    vi.useFakeTimers();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    const restored = restoreSession();
    await vi.runAllTimersAsync();

    await expect(restored).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(9);
  });

  it('returns null and stays signed out when there is no valid cookie', async () => {
    fetchMock.mockResolvedValueOnce(json(401, errorBody('UNAUTHORIZED')));

    await expect(restoreSession()).resolves.toBeNull();
    expect(getAccessToken()).toBeNull();
    expect(requestedPaths()).toEqual(['/api/v1/auth/refresh']);
  });
});

describe('logoutAccount', () => {
  it('calls the API and clears the token', async () => {
    setAccessToken('a1');
    fetchMock.mockResolvedValueOnce(noContent());

    await logoutAccount();

    expect(requestedPaths()).toEqual(['/api/v1/auth/logout']);
    expect(getAccessToken()).toBeNull();
  });

  it('still clears the token when the request fails', async () => {
    setAccessToken('a1');
    fetchMock.mockRejectedValueOnce(new Error('network down'));

    await expect(logoutAccount()).rejects.toThrow('network down');
    expect(getAccessToken()).toBeNull();
  });
});
