import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const aiClient = require('../src/ai/client/aiClient');
const { cacheConnection } = require('../src/config/redis');
const { embedQuery } = require('../src/modules/retrieval/queryEmbedding');

afterEach(() => vi.restoreAllMocks());

describe('query embedding', () => {
  it('embeds a distinct query once and serves the repeat (any casing or spacing) from the cache', async () => {
    const store = new Map();
    vi.spyOn(cacheConnection, 'get').mockImplementation(async (key) => store.get(key) ?? null);
    vi.spyOn(cacheConnection, 'set').mockImplementation(async (key, value) => store.set(key, value));
    const embed = vi.spyOn(aiClient, 'embed').mockResolvedValue([0.1, 0.2, 0.3]);

    const first = await embedQuery('React   Developer');
    const second = await embedQuery('react developer');

    expect(first).toEqual([0.1, 0.2, 0.3]);
    expect(second).toEqual(first);
    expect(embed).toHaveBeenCalledTimes(1);
    expect(embed.mock.calls[0][1]).toEqual({ inputType: 'query' });
  });

  it('still answers when the cache is down', async () => {
    vi.spyOn(cacheConnection, 'get').mockRejectedValue(new Error('redis down'));
    vi.spyOn(cacheConnection, 'set').mockRejectedValue(new Error('redis down'));
    vi.spyOn(aiClient, 'embed').mockResolvedValue([1, 2]);
    expect(await embedQuery('anything')).toEqual([1, 2]);
  });
});
