import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const queuesModule = require('../src/queue/queues');
const aiJobRepository = require('../src/modules/aiJobs/aiJob.repository');
const { sweepOnce } = require('../src/queue/sweeper');

afterEach(() => vi.restoreAllMocks());

describe('AI_JOB_ROUTES', () => {
  it('has a route for every AiJob type', () => {
    const { schema } = require('../src/modules/aiJobs/aiJob.model');
    expect(Object.keys(queuesModule.AI_JOB_ROUTES).sort()).toEqual([...schema.path('type').enumValues].sort());
  });

  it("uses the same job names the services pass to enqueueAiJob, so a swept job lands where the original would have", () => {
    const read = (p) => fs.readFileSync(path.resolve(__dirname, '..', 'src', p), 'utf8');
    const callers = {
      'resume-parse': 'modules/resumes/resume.service.js',
      'ats-score': 'modules/resumes/resume.service.js',
      'job-matching': 'modules/matching/matching.service.js',
      'candidate-ranking': 'queue/processors/jobMatching.processor.js',
    };
    for (const [type, file] of Object.entries(callers)) {
      expect(read(file), type).toContain(`jobName: '${queuesModule.AI_JOB_ROUTES[type].jobName}'`);
    }
  });

  it('bullJobId is never an integer-looking id, which BullMQ rejects', () => {
    expect(queuesModule.bullJobId('1234567890123456789012')).toBe('ai-1234567890123456789012');
  });
});

describe('sweepOnce', () => {
  it('counts an unknown type and a failing enqueue as failed and keeps going', async () => {
    vi.spyOn(aiJobRepository, 'findStaleQueued').mockResolvedValue([
      { _id: 'a1', orgId: 'o1', type: 'nonsense', payload: {} },
      { _id: 'a2', orgId: 'o1', type: 'ats-score', payload: {} },
    ]);
    vi.spyOn(aiJobRepository, 'findExpiredProcessing').mockResolvedValue([]);
    vi.spyOn(queuesModule.queues['ats-score'], 'getJob').mockRejectedValue(new Error('redis down'));

    await expect(sweepOnce()).resolves.toEqual({ found: 2, requeued: 0, alreadyQueued: 0, failed: 2, reclaimed: 0, stopped: 0 });
  });

  it('counts a lost job of an unknown type, or one whose queue is down, as failed and keeps going', async () => {
    vi.spyOn(aiJobRepository, 'findStaleQueued').mockResolvedValue([]);
    vi.spyOn(aiJobRepository, 'findExpiredProcessing').mockResolvedValue([
      { _id: 'a1', orgId: 'o1', type: 'nonsense', payload: {} },
      { _id: 'a2', orgId: 'o1', type: 'ats-score', payload: {} },
    ]);
    vi.spyOn(aiJobRepository, 'reclaimExpired').mockRejectedValue(new Error('mongo down'));

    await expect(sweepOnce()).resolves.toEqual({ found: 0, requeued: 0, alreadyQueued: 0, failed: 2, reclaimed: 0, stopped: 0 });
  });

  it('a lost job that was lost too often is stopped, not queued again', async () => {
    vi.spyOn(aiJobRepository, 'findStaleQueued').mockResolvedValue([]);
    vi.spyOn(aiJobRepository, 'findExpiredProcessing').mockResolvedValue([{ _id: 'a3', orgId: 'o1', type: 'ats-score', payload: {} }]);
    vi.spyOn(aiJobRepository, 'reclaimExpired').mockResolvedValue(null);
    const stop = vi.spyOn(aiJobRepository, 'failExhausted').mockResolvedValue({ reclaims: 3 });
    vi.spyOn(queuesModule.queues['ats-score'], 'getJob').mockResolvedValue(null);

    await expect(sweepOnce({ maxReclaims: 3 })).resolves.toMatchObject({ reclaimed: 0, stopped: 1 });
    expect(stop).toHaveBeenCalledWith('o1', 'a3', expect.any(Date), 3);
  });

  it('a lost job another sweeper already took is left alone', async () => {
    vi.spyOn(aiJobRepository, 'findStaleQueued').mockResolvedValue([]);
    vi.spyOn(aiJobRepository, 'findExpiredProcessing').mockResolvedValue([{ _id: 'a4', orgId: 'o1', type: 'ats-score', payload: {} }]);
    vi.spyOn(aiJobRepository, 'reclaimExpired').mockResolvedValue(null);
    vi.spyOn(aiJobRepository, 'failExhausted').mockResolvedValue(null);
    await expect(sweepOnce({ maxReclaims: 3 })).resolves.toMatchObject({ reclaimed: 0, stopped: 0, failed: 0 });
  });
});
