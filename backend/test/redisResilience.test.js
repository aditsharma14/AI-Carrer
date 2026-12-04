import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Redis = require('ioredis');
const env = require('../src/config/env');
const { buildOptions, CACHE_OPTIONS } = require('../src/config/redisOptions');
const { cacheConnection } = require('../src/config/redis');
const aiCache = require('../src/ai/cache/aiCache');
const aiJobRepository = require('../src/modules/aiJobs/aiJob.repository');
const queuesModule = require('../src/queue/queues');
const { queueConnection } = require('../src/queue/connection');

// OPS-01: a Redis outage must degrade, not hang. Nothing here needs a Redis
// server: port 1 refuses connections, and the queue is stubbed.

describe('cache connection options', () => {
  it('a command to an unreachable Redis rejects quickly instead of waiting forever', async () => {
    // The same options the app's cache connection uses, pointed at a closed port.
    const redis = new Redis(buildOptions({ ...CACHE_OPTIONS, host: '127.0.0.1', port: 1 }));
    redis.on('error', () => {});
    const started = Date.now();

    await expect(redis.get('some-key')).rejects.toThrow();

    expect(Date.now() - started).toBeLessThan(2000);
    redis.disconnect();
  });

  it('with ioredis defaults the same command would wait (the previous behaviour)', async () => {
    const redis = new Redis(buildOptions({ host: '127.0.0.1', port: 1 }));
    redis.on('error', () => {});

    const outcome = await Promise.race([
      redis.get('some-key').then(() => 'settled', () => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('still pending'), 600)),
    ]);

    expect(outcome).toBe('still pending');
    redis.disconnect();
  });

  it('the app cache connection uses the fail-fast options', () => {
    expect(cacheConnection.options.enableOfflineQueue).toBe(false);
    expect(cacheConnection.options.commandTimeout).toBe(CACHE_OPTIONS.commandTimeout);
  });

  it('queue connections keep the setting BullMQ requires', () => {
    expect(buildOptions().maxRetriesPerRequest).toBeNull();
  });
});

describe('AI cache is fail-open', () => {
  afterEach(() => vi.restoreAllMocks());

  it('computes and returns the answer when Redis reads and writes fail', async () => {
    vi.spyOn(cacheConnection, 'get').mockRejectedValue(new Error('Stream isn\'t writeable'));
    vi.spyOn(cacheConnection, 'set').mockRejectedValue(new Error('Stream isn\'t writeable'));
    const compute = vi.fn().mockResolvedValue({ answer: 42 });

    await expect(aiCache.withCache('k', 60, compute)).resolves.toEqual({ answer: 42 });
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('treats an unreadable cached value as a miss', async () => {
    vi.spyOn(cacheConnection, 'get').mockResolvedValue('{not json');
    vi.spyOn(cacheConnection, 'set').mockResolvedValue('OK');
    const compute = vi.fn().mockResolvedValue({ ok: true });

    await expect(aiCache.withCache('k', 60, compute)).resolves.toEqual({ ok: true });
  });

  it('still serves a cache hit when Redis is healthy', async () => {
    vi.spyOn(cacheConnection, 'get').mockResolvedValue(JSON.stringify({ cached: true }));
    const compute = vi.fn();

    await expect(aiCache.withCache('k', 60, compute)).resolves.toEqual({ cached: true });
    expect(compute).not.toHaveBeenCalled();
  });

  it('invalidate does not throw when Redis is down', async () => {
    vi.spyOn(cacheConnection, 'del').mockRejectedValue(new Error('down'));
    await expect(aiCache.invalidate('k')).resolves.toBeUndefined();
  });
});

describe('bounded enqueue returns 503', () => {
  const originalStatus = Object.getOwnPropertyDescriptor(queueConnection, 'status');
  const originalTimeout = env.queue.enqueueTimeoutMs;
  const queueName = queuesModule.QUEUE_NAMES.RESUME_PARSE;
  const args = { orgId: 'org1', type: 'resume-parse', queueName, jobName: 'parse', createdBy: 'u1', payload: { resumeId: 'r1' } };

  function setStatus(status) {
    Object.defineProperty(queueConnection, 'status', { value: status, configurable: true, writable: true });
  }

  afterEach(() => {
    vi.restoreAllMocks();
    env.queue.enqueueTimeoutMs = originalTimeout;
    if (originalStatus) Object.defineProperty(queueConnection, 'status', originalStatus);
  });

  function stubAiJob() {
    vi.spyOn(aiJobRepository, 'create').mockResolvedValue({ _id: 'job1' });
    return vi.spyOn(aiJobRepository, 'markFailed').mockResolvedValue({});
  }

  it('answers 503 at once, without touching the queue, when Redis is not connected', async () => {
    setStatus('reconnecting');
    const markFailed = stubAiJob();
    const add = vi.spyOn(queuesModule.queues[queueName], 'add');
    const started = Date.now();

    await expect(queuesModule.enqueueAiJob(args)).rejects.toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });

    expect(Date.now() - started).toBeLessThan(500);
    expect(add).not.toHaveBeenCalled();
    expect(markFailed).toHaveBeenCalledWith('org1', 'job1', expect.any(String)); // the client is not left polling a dead job
  });

  it('answers 503 after the timeout when the queue stalls', async () => {
    setStatus('ready');
    env.queue.enqueueTimeoutMs = 50;
    const markFailed = stubAiJob();
    vi.spyOn(queuesModule.queues[queueName], 'add').mockReturnValue(new Promise(() => {}));

    await expect(queuesModule.enqueueAiJob(args)).rejects.toMatchObject({ statusCode: 503 });
    expect(markFailed).toHaveBeenCalledTimes(1);
  });

  it('answers 503 when the queue rejects with a Redis error', async () => {
    setStatus('ready');
    stubAiJob();
    vi.spyOn(queuesModule.queues[queueName], 'add').mockRejectedValue(new Error('ECONNRESET'));

    await expect(queuesModule.enqueueAiJob(args)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('still enqueues normally when Redis is healthy', async () => {
    setStatus('ready');
    const markFailed = stubAiJob();
    const add = vi.spyOn(queuesModule.queues[queueName], 'add').mockResolvedValue({ id: 'bull1' });

    await expect(queuesModule.enqueueAiJob(args)).resolves.toEqual({ jobId: 'job1', status: 'queued' });
    expect(add).toHaveBeenCalledWith('parse', expect.objectContaining({ aiJobId: 'job1', orgId: 'org1', resumeId: 'r1' }), { jobId: 'ai-job1' });
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('applies the same bound to non-AI jobs', async () => {
    setStatus('reconnecting');
    await expect(queuesModule.enqueueJob(queuesModule.QUEUE_NAMES.EMAIL, 'send', {})).rejects.toMatchObject({ statusCode: 503 });
  });
});
