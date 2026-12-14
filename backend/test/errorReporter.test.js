import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { reportError, parseDsn, buildEvent, resetCounters } = require('../src/lib/errorReporter');
const errorHandler = require('../src/middleware/error.middleware');
const ApiError = require('../src/lib/ApiError');

const DSN = 'https://abc123@o1.ingest.example.test/42';
const ok = () => Promise.resolve({ ok: true });

describe('error reporter (R7)', () => {
  it('is off by default: no DSN, nothing is sent', () => {
    const fetchImpl = vi.fn(ok);
    expect(reportError(new Error('x'), {}, { dsn: '', fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(require('../src/config/env').errorReporting.dsn).toBe('');
  });

  it('parses a DSN into the store endpoint and key, and refuses one without a key or project', () => {
    expect(parseDsn(DSN)).toEqual({ endpoint: 'https://o1.ingest.example.test/api/42/store/', key: 'abc123' });
    expect(() => parseDsn('https://o1.ingest.example.test/42')).toThrow(/public key/);
    expect(reportError(new Error('x'), {}, { dsn: 'https://nokey.example.test/', fetchImpl: ok })).toBe(false); // bad DSN never throws
  });

  it('posts an event with the auth header, and the event carries the request id and tenant but no email address', async () => {
    const fetchImpl = vi.fn(ok);
    expect(reportError(new Error('boom for jane.doe@example.com'), { requestId: 'req-1', tenant: 'org-1', route: '/jobs/:id' }, { dsn: DSN, fetchImpl })).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://o1.ingest.example.test/api/42/store/');
    expect(init.headers['x-sentry-auth']).toContain('sentry_key=abc123');
    const body = JSON.parse(init.body);
    expect(body.tags).toEqual({ requestId: 'req-1', tenant: 'org-1', route: '/jobs/:id' });
    expect(init.body).not.toContain('jane.doe@example.com');
    expect(body.exception.values[0].type).toBe('Error');
  });

  it('never throws when the endpoint is down, and caps what is in flight', async () => {
    const hang = () => new Promise(() => {});
    const results = Array.from({ length: 8 }, () => reportError(new Error('x'), {}, { dsn: DSN, fetchImpl: hang }));
    expect(results.filter(Boolean)).toHaveLength(5); // MAX_IN_FLIGHT; the rest dropped
    expect(() => buildEvent(undefined)).not.toThrow();
  });

  it('the error handler reports server errors only, and the response is unchanged', async () => {
    resetCounters(); // the previous test left requests hanging on purpose
    const env = require('../src/config/env');
    const realFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = (...args) => { calls.push(args); return Promise.resolve({ ok: true }); };
    env.errorReporting.dsn = DSN;
    try {
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
      const req = { requestId: 'r', log: { error: () => {} }, route: { path: '/jobs' } };
      errorHandler(new Error('db down'), req, res, () => {});
      errorHandler(ApiError.notFound('Job'), req, res, () => {});
      await new Promise((r) => setTimeout(r, 20));
      expect(res.status.mock.calls.map((c) => c[0])).toEqual([500, 404]);
      expect(res.json.mock.calls[0][0].message).toBe('Internal server error'); // never the real text
      expect(calls).toHaveLength(1); // the 500 only
      expect(JSON.parse(calls[0][1].body).message).toBe('db down');
    } finally {
      env.errorReporting.dsn = '';
      globalThis.fetch = realFetch;
    }
  });
});
