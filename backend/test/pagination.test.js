import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { encodeCursor, decodeCursor } = require('../src/lib/pagination');

describe('API-05: a malformed cursor is a 400', () => {
  const good = encodeCursor({ createdAt: new Date('2026-01-02T03:04:05Z'), _id: '64b000000000000000000001' });

  it('round-trips a cursor it produced', () => {
    const decoded = decodeCursor(good);
    expect(decoded.id).toBe('64b000000000000000000001');
    expect(decoded.createdAt.toISOString()).toBe('2026-01-02T03:04:05.000Z');
  });

  it('treats an empty cursor as no cursor', () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor('')).toBeNull();
  });

  it.each([
    ['not base64 json', '%%%not-a-cursor%%%'],
    ['valid base64, not json', Buffer.from('hello').toString('base64url')],
    ['json that is not an object', Buffer.from('123').toString('base64url')],
    ['json with a bad date', Buffer.from(JSON.stringify({ createdAt: 'nope', id: '64b000000000000000000001' })).toString('base64url')],
    ['json with a bad id', Buffer.from(JSON.stringify({ createdAt: '2026-01-02', id: { $gt: '' } })).toString('base64url')],
  ])('rejects %s with 400', (_label, cursor) => {
    expect(() => decodeCursor(cursor)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'BAD_REQUEST' }));
  });
});
