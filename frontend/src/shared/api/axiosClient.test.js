import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import { axiosClient } from './axiosClient';
import { getAccessToken, setAccessToken, clearAccessToken } from '../../features/auth/tokenStore';

// The API refuses /auth/refresh and /auth/logout without a custom header (CSRF defence,
// AUTH-03), so the client must always send one.
describe('axiosClient', () => {
  it('sends X-Requested-With on every request', () => {
    expect(axiosClient.defaults.headers['X-Requested-With']).toBe('XMLHttpRequest');
  });

  it('sends cookies (the refresh token travels as an httpOnly cookie)', () => {
    expect(axiosClient.defaults.withCredentials).toBe(true);
  });
});

// P2-01: a filter that is not set is not sent. `status=` is not a status the API accepts, so the Jobs list answered 400 on every visit.
describe('axiosClient: empty query values', () => {
  it('drops empty strings, null and undefined, and keeps real values (including 0 and false)', async () => {
    let seen = /** @type {any} */ (null);
    const original = axiosClient.defaults.adapter;
    axiosClient.defaults.adapter = async (config) => {
      seen = config;
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    };
    try {
      await axiosClient.get('/jobs', {
        params: {
          cursor: undefined,
          search: '',
          status: '',
          page: 0,
          flag: false,
          q: null,
          keep: 'x',
        },
      });
    } finally {
      axiosClient.defaults.adapter = original;
    }
    expect(seen.params).toEqual({ page: 0, flag: false, keep: 'x' });
  });
});

// A 401 from a request that carries a session means "the access token expired": refresh once and retry, or send the user to /login.
// A 401 from the auth calls themselves means something else (no session yet, wrong password) and must NOT start that: an anonymous
// visitor's first refresh answers 401, and treating it as an expired session reloaded /login, which refreshed, which answered 401 ...
// until the auth rate limit (20 per 15 minutes) stopped it, 20 refreshes in one second, found by the end-to-end run on 2026-12-07.
describe('axiosClient: what a 401 does', () => {
  const originalAdapter = axiosClient.defaults.adapter;
  const originalLocation = window.location;
  /** @type {any} */
  let assign;

  // what axios throws when the refresh call is answered with this status
  const refusal = (
    /** @type {number} */ status,
    /** @type {Record<string, string>} */ headers = {}
  ) =>
    new axios.AxiosError('failed', 'ERR_BAD_RESPONSE', undefined, null, {
      status,
      data: {},
      headers,
      statusText: '',
      config: /** @type {any} */ ({}),
    });

  const reply =
    (/** @type {any} */ status, data = {}) =>
    async (/** @type {any} */ config) => {
      const response = { status, data, config, headers: {}, statusText: '' };
      if (status >= 400)
        throw new axios.AxiosError('failed', 'ERR_BAD_REQUEST', config, null, response);
      return response;
    };

  beforeEach(() => {
    assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign },
    });
    sessionStorage.clear();
    clearAccessToken();
  });
  afterEach(() => {
    axiosClient.defaults.adapter = originalAdapter;
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    vi.restoreAllMocks();
    clearAccessToken();
  });

  it.each([
    '/auth/refresh',
    '/auth/login',
    '/auth/signup',
    '/auth/forgot-password',
    '/auth/reset-password',
    '/auth/verify-email',
  ])('a 401 from %s is returned as an error: no second refresh, no redirect', async (path) => {
    const refresh = vi.spyOn(axios, 'post');
    axiosClient.defaults.adapter = reply(401, { message: 'no session' });
    await expect(axiosClient.post(path)).rejects.toMatchObject({ status: 401 });
    expect(refresh).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('a 401 from an ordinary request refreshes once and sends the user to /login when that fails', async () => {
    const refresh = vi.spyOn(axios, 'post').mockRejectedValue(refusal(401));
    axiosClient.defaults.adapter = reply(401);
    await expect(axiosClient.get('/resumes')).rejects.toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith('/login');
  });

  // Only a real 401 from the refresh call ends the session. Anything else says nothing about it: the person keeps the page and what they
  // typed, the client waits for Retry-After and asks again.
  describe('when the refresh itself fails for another reason', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it.each([
      ['429 with Retry-After', () => refusal(429, { 'retry-after': '7' }), 7000],
      ['503 with Retry-After', () => refusal(503, { 'retry-after': '3' }), 3000],
      ['500 without it', () => refusal(500), 2000],
      [
        'no answer at all (offline)',
        () => new axios.AxiosError('Network Error', 'ERR_NETWORK'),
        2000,
      ],
    ])(
      '%s: stays on the page, waits, tries again and carries on',
      async (_name, makeError, waitMs) => {
        const refresh = vi
          .spyOn(axios, 'post')
          .mockRejectedValueOnce(makeError())
          .mockResolvedValue({ data: { accessToken: 'fresh-token' } });
        axiosClient.defaults.adapter = async (config) =>
          config.headers.Authorization === 'Bearer fresh-token'
            ? reply(200, { ok: true })(config)
            : reply(401)(config);
        setAccessToken('stale-token');
        const pending = axiosClient.get('/resumes');
        await vi.advanceTimersByTimeAsync(waitMs - 1);
        expect(refresh).toHaveBeenCalledTimes(1); // still waiting: not asked early
        await vi.advanceTimersByTimeAsync(1);
        expect((await pending).data).toEqual({ ok: true });
        expect(refresh).toHaveBeenCalledTimes(2);
        expect(assign).not.toHaveBeenCalled();
        expect(getAccessToken()).toBe('fresh-token');
      }
    );

    it('after four refused tries the request reports its error; the page and the session are left alone', async () => {
      const refresh = vi
        .spyOn(axios, 'post')
        .mockRejectedValue(refusal(429, { 'retry-after': '5' }));
      axiosClient.defaults.adapter = reply(401);
      setAccessToken('stale-token');
      const pending = axiosClient.get('/resumes');
      const outcome = pending.then(
        () => 'resolved',
        (error) => error
      );
      await vi.advanceTimersByTimeAsync(20000);
      expect(await outcome).toMatchObject({ status: 429 });
      expect(refresh).toHaveBeenCalledTimes(4);
      expect(assign).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('signedOut')).toBeNull();
      expect(getAccessToken()).toBe('stale-token'); // not cleared: the next request may try again
    });

    it('a 401 on a later try still ends the session', async () => {
      const refresh = vi
        .spyOn(axios, 'post')
        .mockRejectedValueOnce(refusal(503))
        .mockRejectedValue(refusal(401));
      axiosClient.defaults.adapter = reply(401);
      const outcome = axiosClient.get('/resumes').catch((error) => error);
      await vi.advanceTimersByTimeAsync(5000);
      await outcome;
      expect(refresh).toHaveBeenCalledTimes(2);
      expect(assign).toHaveBeenCalledWith('/login');
    });

    it('ten requests that fail together share one refresh and one wait', async () => {
      const refresh = vi
        .spyOn(axios, 'post')
        .mockRejectedValueOnce(refusal(429, { 'retry-after': '4' }))
        .mockResolvedValue({ data: { accessToken: 'fresh-token' } });
      axiosClient.defaults.adapter = async (config) =>
        config.headers.Authorization === 'Bearer fresh-token'
          ? reply(200, {})(config)
          : reply(401)(config);
      setAccessToken('stale-token');
      const all = Promise.all(Array.from({ length: 10 }, () => axiosClient.get('/resumes')));
      await vi.advanceTimersByTimeAsync(4000);
      await all;
      expect(refresh).toHaveBeenCalledTimes(2);
    });
  });

  it('a 401 from an ordinary request is retried with the new token when the refresh works', async () => {
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { accessToken: 'fresh-token' } });
    /** @type {any[]} */
    const seen = [];
    axiosClient.defaults.adapter = async (config) => {
      seen.push(config.headers.Authorization);
      return config.headers.Authorization === 'Bearer fresh-token'
        ? reply(200, { ok: true })(config)
        : reply(401)(config);
    };
    setAccessToken('stale-token');
    const res = await axiosClient.get('/resumes');
    expect(res.data).toEqual({ ok: true });
    expect(seen).toEqual(['Bearer stale-token', 'Bearer fresh-token']);
    expect(getAccessToken()).toBe('fresh-token');
    expect(assign).not.toHaveBeenCalled();
  });

  it('the authenticated resend call is NOT an auth-exempt path: its 401 still refreshes', async () => {
    const refresh = vi.spyOn(axios, 'post').mockRejectedValue(refusal(401));
    axiosClient.defaults.adapter = reply(401);
    await expect(axiosClient.post('/auth/verify-email/resend')).rejects.toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
