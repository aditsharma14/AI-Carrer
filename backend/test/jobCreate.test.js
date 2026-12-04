import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Job = require('../src/modules/jobs/job.model');
const jobRepository = require('../src/modules/jobs/job.repository');
const jobService = require('../src/modules/jobs/job.service');
const { createJobSchema } = require('../src/modules/jobs/job.validation');

afterEach(() => vi.restoreAllMocks());

// Found while writing the golden-path test: the validator and the job form both
// accept a status, but createJob dropped it, so a job was always a draft.
describe('createJob keeps the status the recruiter chose', () => {
  const base = { title: 'Engineer', description: 'Build things with react and node.js every day' };
  const create = (payload) => {
    const spy = vi.spyOn(Job, 'create').mockResolvedValue({ _id: 'j1', ...payload });
    return jobService.createJob('org1', 'user1', createJobSchema.parse({ body: payload }).body).then(() => spy.mock.calls[0][0]);
  };

  it("passes status 'open' through to the document", async () => {
    expect((await create({ ...base, status: 'open' })).status).toBe('open');
  });

  it("passes status 'draft' through", async () => {
    expect((await create({ ...base, status: 'draft' })).status).toBe('draft');
  });

  it('leaves status unset when none was sent, so the schema default (draft) applies', async () => {
    expect((await create(base)).status).toBeUndefined();
    expect(Job.schema.path('status').defaultValue).toBe('draft');
  });

  it('still reads the required skills from the description', async () => {
    const doc = await create({ ...base, status: 'open' });
    expect(doc.requirements.skills).toEqual(expect.arrayContaining(['react', 'node.js']));
    expect(jobRepository.createJob).toBeTypeOf('function');
  });
});
