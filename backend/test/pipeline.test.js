import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { STATUSES, TRANSITIONS, canTransition, allowedNext } = require('../src/modules/jobs/application.transitions');
const applicationService = require('../src/modules/jobs/application.service');
const applicationRepository = require('../src/modules/jobs/application.repository');
const jobRepository = require('../src/modules/jobs/job.repository');
const auditService = require('../src/modules/audit/audit.service');
const matchingService = require('../src/modules/matching/matching.service');
const matchingRepository = require('../src/modules/matching/matching.repository');
const transaction = require('../src/lib/transaction');
const outboxRepository = require('../src/modules/outbox/outbox.repository');
const userRepository = require('../src/modules/identity/user.repository');
const Application = require('../src/modules/jobs/application.model');
const { updateApplicationStatusSchema } = require('../src/modules/jobs/job.validation');

afterEach(() => vi.restoreAllMocks());

describe('the pipeline transition map', () => {
  it('covers exactly the existing Application.status enum', () => {
    expect([...STATUSES].sort()).toEqual([...Application.schema.path('status').enumValues].sort());
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...STATUSES].sort());
  });

  const LEGAL = [
    ['applied', 'screening'], ['applied', 'rejected'],
    ['screening', 'interviewing'], ['screening', 'rejected'],
    ['interviewing', 'offered'], ['interviewing', 'rejected'],
    ['offered', 'hired'], ['offered', 'rejected'],
  ];

  it('allows exactly the legal moves and refuses every other pair', () => {
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        const expected = LEGAL.some(([a, b]) => a === from && b === to);
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(expected);
      }
    }
  });

  it('hired and rejected are final; nobody skips a stage; same-state is not a move', () => {
    expect(allowedNext('hired')).toEqual([]);
    expect(allowedNext('rejected')).toEqual([]);
    expect(canTransition('applied', 'hired')).toBe(false);
    expect(canTransition('applied', 'offered')).toBe(false);
    expect(canTransition('screening', 'screening')).toBe(false);
    expect(canTransition('screening', 'applied')).toBe(false); // no going backwards
    expect(canTransition('nonsense', 'screening')).toBe(false);
  });
});

describe('changeStatus', () => {
  const orgId = 'org-r';
  const actor = 'recruiter-1';
  const app = (overrides = {}) => ({ _id: 'app-1', jobId: 'job-1', status: 'applied', statusHistory: [], ...overrides });
  const session = { id: 'session-1' };
  // The move and its event share one transaction (ADR 0039); no database here, so the transaction just runs the function.
  beforeEach(() => {
    vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(session));
    vi.spyOn(jobRepository, 'findByIdScoped').mockResolvedValue({ title: 'Backend engineer' });
    vi.spyOn(outboxRepository, 'add').mockResolvedValue({});
  });

  it('moves the application, records who and why in the audit log, and returns the history', async () => {
    vi.spyOn(applicationRepository, 'findByIdScoped').mockResolvedValue(app());
    const transition = vi.spyOn(applicationRepository, 'transitionStatus').mockResolvedValue(
      app({ status: 'screening', statusHistory: [{ from: 'applied', to: 'screening', by: actor, at: new Date('2026-01-01') }] })
    );
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();

    const result = await applicationService.changeStatus(orgId, actor, 'job-1', 'app-1', 'screening');

    expect(transition).toHaveBeenCalledWith(orgId, 'app-1', { from: 'applied', to: 'screening', by: actor }, { session });
    expect(record).toHaveBeenCalledWith(orgId, actor, 'application.status_changed', {
      targetType: 'Application',
      targetId: 'app-1',
      metadata: { jobId: 'job-1', from: 'applied', to: 'screening' },
    });
    expect(result).toMatchObject({ id: 'app-1', jobId: 'job-1', status: 'screening' });
    expect(result.statusHistory).toEqual([{ from: 'applied', to: 'screening', by: actor, at: new Date('2026-01-01') }]);
  });

  it('refuses an illegal move with 409, naming the allowed ones, and writes nothing', async () => {
    vi.spyOn(applicationRepository, 'findByIdScoped').mockResolvedValue(app({ status: 'applied' }));
    const transition = vi.spyOn(applicationRepository, 'transitionStatus');
    const record = vi.spyOn(auditService, 'record');

    await expect(applicationService.changeStatus(orgId, actor, 'job-1', 'app-1', 'hired')).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('screening, rejected'),
    });
    expect(transition).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('refuses any change to a final application', async () => {
    vi.spyOn(applicationRepository, 'findByIdScoped').mockResolvedValue(app({ status: 'rejected' }));
    await expect(applicationService.changeStatus(orgId, actor, 'job-1', 'app-1', 'screening')).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('final'),
    });
  });

  it('is 404 when the application is not in this organization (the scoped lookup found nothing)', async () => {
    vi.spyOn(applicationRepository, 'findByIdScoped').mockResolvedValue(null);
    const transition = vi.spyOn(applicationRepository, 'transitionStatus');
    await expect(applicationService.changeStatus(orgId, actor, 'job-1', 'app-1', 'screening')).rejects.toMatchObject({ statusCode: 404 });
    expect(transition).not.toHaveBeenCalled();
  });

  it('is 404 when the application belongs to a different job than the URL names', async () => {
    vi.spyOn(applicationRepository, 'findByIdScoped').mockResolvedValue(app({ jobId: 'job-OTHER' }));
    const transition = vi.spyOn(applicationRepository, 'transitionStatus');
    await expect(applicationService.changeStatus(orgId, actor, 'job-1', 'app-1', 'screening')).rejects.toMatchObject({ statusCode: 404 });
    expect(transition).not.toHaveBeenCalled();
  });

  it('is 409, with no audit entry, when someone else changed the status in between (compare-and-set lost)', async () => {
    vi.spyOn(applicationRepository, 'findByIdScoped').mockResolvedValue(app());
    vi.spyOn(applicationRepository, 'transitionStatus').mockResolvedValue(null);
    const record = vi.spyOn(auditService, 'record');
    await expect(applicationService.changeStatus(orgId, actor, 'job-1', 'app-1', 'screening')).rejects.toMatchObject({ statusCode: 409 });
    expect(record).not.toHaveBeenCalled();
  });
});

describe('transitionStatus (repository)', () => {
  it('changes the status only from the expected one, and appends the history in the same write', async () => {
    const update = vi.spyOn(Application, 'findOneAndUpdate').mockResolvedValue({});
    await applicationRepository.transitionStatus('org-r', 'app-1', { from: 'applied', to: 'screening', by: 'u1' });

    const [filter, change, options] = update.mock.calls[0];
    expect(filter).toEqual({ _id: 'app-1', orgId: 'org-r', status: 'applied' });
    expect(change.$set).toEqual({ status: 'screening' });
    expect(change.$push.statusHistory).toMatchObject({ from: 'applied', to: 'screening', by: 'u1' });
    expect(change.$push.statusHistory.at).toBeInstanceOf(Date);
    expect(options).toEqual({ returnDocument: 'after' }); // the option `new` is deprecated in Mongoose (audit round 2, m10)
  });
});

describe('request validation', () => {
  const parse = (body) => updateApplicationStatusSchema.safeParse({ params: { jobId: '507f1f77bcf86cd799439011', applicationId: '507f1f77bcf86cd799439012' }, body });
  it('accepts each status a recruiter may set and refuses anything else, withdrawn included (only the candidate withdraws)', () => {
    for (const status of STATUSES.filter((s) => s !== 'withdrawn')) expect(parse({ status }).success).toBe(true);
    expect(parse({ status: 'withdrawn' }).success).toBe(false);
    expect(parse({ status: 'promoted' }).success).toBe(false);
    expect(parse({}).success).toBe(false);
  });
});

describe('ranked candidate list exposes the application id and status', () => {
  it('adds applicationId and status to every row', async () => {
    vi.spyOn(jobRepository, 'findByIdScoped').mockResolvedValue({ _id: 'job1' }); // the job exists in this org (a job that does not is a 404: isolation.test.js)
    vi.spyOn(matchingRepository, 'pageByScore').mockResolvedValue([
      { applicationId: 'app-a', candidateUserId: 'u1', score: 90, matchedSkills: ['react'] },
      { applicationId: 'app-b', candidateUserId: 'u2', score: 70, matchedSkills: [] },
    ]);
    vi.spyOn(matchingRepository, 'scoredApplicationIds').mockResolvedValue(['app-a', 'app-b']);
    vi.spyOn(matchingRepository, 'rankingStamp').mockResolvedValue('2.1.3');
    vi.spyOn(applicationRepository, 'countUnscored').mockResolvedValue(0);
    vi.spyOn(applicationRepository, 'pageUnscored').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(applicationRepository, 'statusesOf').mockResolvedValue(new Map([['app-a', 'screening'], ['app-b', 'applied']]));
    vi.spyOn(userRepository, 'findNamesByIds').mockResolvedValue([{ _id: 'u1', name: 'Someone' }, { _id: 'u2', name: 'Someone' }]);

    const { items: rows } = await matchingService.listCandidates('org1', 'job1');

    expect(rows.map((r) => [r.applicationId, r.status, r.rank])).toEqual([
      ['app-a', 'screening', 1],
      ['app-b', 'applied', 2],
    ]);
  });
});
