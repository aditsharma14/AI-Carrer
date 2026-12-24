import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const transaction = require('../src/lib/transaction');
const applicationRepository = require('../src/modules/jobs/application.repository');
const jobRepository = require('../src/modules/jobs/job.repository');
const matchingRepository = require('../src/modules/matching/matching.repository');
const outboxRepository = require('../src/modules/outbox/outbox.repository');
const auditService = require('../src/modules/audit/audit.service');
const applicationService = require('../src/modules/jobs/application.service');
const organizationRepository = require('../src/modules/identity/organization.repository');
const orgInviteRepository = require('../src/modules/identity/orgInvite.repository');
const membershipRepository = require('../src/modules/identity/membership.repository');
const identityTeam = require('../src/modules/identity/identityTeam');
const notificationRepository = require('../src/modules/notifications/notification.repository');
const notificationController = require('../src/modules/notifications/notification.controller');
const notificationService = require('../src/modules/notifications/notification.service');
const handlers = require('../src/modules/outbox/outbox.handlers');

// The candidate's own applications, removing a member, the notification routes and the outbox handlers, with the database replaced:
// the branches the integration tests cover against real MongoDB, checked here without it (ADR 0038, 0039, 0040).
afterEach(() => vi.restoreAllMocks());
const session = { id: 's' };
const runs = () => vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(session));
const response = () => {
  const res = { statusCode: 0, body: undefined, ended: false };
  res.status = (c) => ((res.statusCode = c), res);
  res.json = (b) => ((res.body = b), res);
  res.end = () => ((res.ended = true), res);
  return res;
};

describe('the candidate\'s own applications', () => {
  const application = (extra = {}) => ({ _id: 'a1', orgId: 'o1', jobId: 'j1', status: 'withdrawn', createdAt: new Date('2026-12-01'), statusHistory: [{ from: null, to: 'applied', at: new Date('2026-12-01'), by: 'u9' }, { from: 'applied', to: 'withdrawn', at: new Date('2026-12-02') }], ...extra });

  it('lists them with the job and without who made each move, and says so when the job is gone', async () => {
    vi.spyOn(applicationRepository, 'listByCandidate').mockResolvedValue({ items: [application(), application({ _id: 'a2', jobId: 'j2', status: 'applied' })], nextCursor: 'next' });
    vi.spyOn(jobRepository, 'findSummariesAnyOrg').mockResolvedValue([{ _id: 'j1', title: 'Engineer', location: 'Berlin', status: 'open' }]);
    const page = await applicationService.listMine('u1', {});
    expect(page.nextCursor).toBe('next');
    expect(page.items[0]).toMatchObject({ id: 'a1', jobTitle: 'Engineer', location: 'Berlin', jobStatus: 'open', status: 'withdrawn', canWithdraw: false });
    expect(page.items[0].statusHistory[0]).toEqual({ from: null, to: 'applied', at: expect.any(Date) });
    expect(page.items[1]).toMatchObject({ jobTitle: 'This job is no longer listed', location: null, jobStatus: null, canWithdraw: true });
  });

  it('lists nothing without asking for jobs', async () => {
    vi.spyOn(applicationRepository, 'listByCandidate').mockResolvedValue({ items: [], nextCursor: null });
    const jobs = vi.spyOn(jobRepository, 'findSummariesAnyOrg');
    expect(await applicationService.listMine('u1', {})).toEqual({ items: [], nextCursor: null });
    expect(jobs).not.toHaveBeenCalled();
  });

  it('withdraws in one transaction: count, score, event for the job creator, audit', async () => {
    runs();
    vi.spyOn(applicationRepository, 'withdraw').mockResolvedValue(application());
    const decrement = vi.spyOn(jobRepository, 'decrementApplicantCount').mockResolvedValue({});
    const removeScore = vi.spyOn(matchingRepository, 'deleteByApplication').mockResolvedValue({});
    vi.spyOn(jobRepository, 'findByIdScoped').mockResolvedValue({ createdBy: 'rec1' });
    const add = vi.spyOn(outboxRepository, 'add').mockResolvedValue({});
    vi.spyOn(jobRepository, 'findSummariesAnyOrg').mockResolvedValue([{ _id: 'j1', title: 'Engineer', status: 'open' }]);
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    const result = await applicationService.withdraw('u1', 'a1');
    expect(decrement).toHaveBeenCalledWith('o1', 'j1', { session });
    expect(removeScore).toHaveBeenCalledWith('o1', 'a1', { session });
    expect(add).toHaveBeenCalledWith('o1', 'application.withdrawn', { applicationId: 'a1', jobId: 'j1', recruiterUserId: 'rec1', round: 2 }, { session });
    expect(record).toHaveBeenCalledWith('o1', 'u1', 'application.withdrawn', expect.objectContaining({ targetId: 'a1' }));
    expect(result.status).toBe('withdrawn');
  });

  it('writes no event when the job has gone', async () => {
    runs();
    vi.spyOn(applicationRepository, 'withdraw').mockResolvedValue(application());
    vi.spyOn(jobRepository, 'decrementApplicantCount').mockResolvedValue({});
    vi.spyOn(matchingRepository, 'deleteByApplication').mockResolvedValue({});
    vi.spyOn(jobRepository, 'findByIdScoped').mockResolvedValue(null);
    const add = vi.spyOn(outboxRepository, 'add');
    vi.spyOn(jobRepository, 'findSummariesAnyOrg').mockResolvedValue([]);
    vi.spyOn(auditService, 'record').mockResolvedValue();
    expect((await applicationService.withdraw('u1', 'a1')).jobTitle).toBe('This job is no longer listed');
    expect(add).not.toHaveBeenCalled();
  });

  it('is 404 when it is not theirs and 409 when it is final', async () => {
    runs();
    vi.spyOn(applicationRepository, 'withdraw').mockResolvedValue(null);
    const own = vi.spyOn(applicationRepository, 'findOwn').mockResolvedValueOnce(null).mockResolvedValueOnce({ status: 'hired' });
    await expect(applicationService.withdraw('u1', 'a1')).rejects.toMatchObject({ statusCode: 404 });
    await expect(applicationService.withdraw('u1', 'a1')).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("'hired'") });
    expect(own).toHaveBeenCalledTimes(2);
  });
});

describe('removing a member', () => {
  const setup = (membership, others = 0) => {
    runs();
    vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue({});
    // the actor (u1) is an active administrator: it is checked under the lock before anything else (ADR 0040)
    vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValue({ role: 'org_admin', status: 'active' });
    vi.spyOn(orgInviteRepository, 'withdrawBy').mockResolvedValue([]); // what the removed person had sent: nothing here
    vi.spyOn(membershipRepository, 'withdrawInvitedBy').mockResolvedValue([]);
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue(membership);
    vi.spyOn(membershipRepository, 'countOtherActiveAdmins').mockResolvedValue(others);
    const del = vi.spyOn(membershipRepository, 'deleteById').mockResolvedValue({});
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    return { del, record };
  };

  it('removes a member who is not an administrator without counting administrators', async () => {
    const { del, record } = setup({ _id: 'm1', role: 'recruiter', status: 'active' });
    await identityTeam.removeMember('o1', 'u1', 'm1');
    expect(membershipRepository.countOtherActiveAdmins).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalledWith('m1', 'o1', { session });
    expect(record).toHaveBeenCalledWith('o1', 'u1', 'member.removed', { targetType: 'Membership', targetId: 'm1' });
  });

  it('removes an administrator while another active one is left, and an invited one without counting', async () => {
    const first = setup({ _id: 'm1', role: 'org_admin', status: 'active' }, 1);
    await identityTeam.removeMember('o1', 'u1', 'm1');
    expect(first.del).toHaveBeenCalled();
    vi.restoreAllMocks();
    const second = setup({ _id: 'm2', role: 'org_admin', status: 'invited' }, 0);
    await identityTeam.removeMember('o1', 'u1', 'm2');
    expect(second.del).toHaveBeenCalled();
  });

  it('refuses the last active administrator with 409 LAST_ADMIN and changes nothing', async () => {
    const { del, record } = setup({ _id: 'm1', role: 'org_admin', status: 'active' }, 0);
    await expect(identityTeam.removeMember('o1', 'u1', 'm1')).rejects.toMatchObject({ statusCode: 409, code: 'LAST_ADMIN' });
    expect(del).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('removes nothing and records nothing for a membership that is not in the organization', async () => {
    const { del, record } = setup(null);
    await identityTeam.removeMember('o1', 'u1', 'nope');
    expect(del).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe('the notification routes', () => {
  const req = (extra = {}) => ({ user: { id: 'u1' }, query: {}, params: { notificationId: 'n1' }, ...extra });

  it('lists the caller\'s notifications as read or unread, with a missing link as null', async () => {
    const list = vi.spyOn(notificationRepository, 'listForUser').mockResolvedValue({ items: [{ _id: 'n1', type: 't', message: 'm', link: '/x', readAt: new Date(), createdAt: new Date() }, { _id: 'n2', type: 't', message: 'm2', readAt: null, createdAt: new Date() }], nextCursor: 'c' });
    const res = response();
    await notificationController.list(req({ query: { cursor: 'abc' } }), res);
    expect(list).toHaveBeenCalledWith('u1', { cursor: 'abc' });
    expect(res.body.items.map((n) => [n.id, n.read, n.link])).toEqual([['n1', true, '/x'], ['n2', false, null]]);
    expect(res.body.nextCursor).toBe('c');
  });

  it('counts unread, marks one read (404 for someone else\'s) and marks all read', async () => {
    vi.spyOn(notificationRepository, 'countUnread').mockResolvedValue(3);
    const counted = response();
    await notificationController.unreadCount(req(), counted);
    expect(counted.body).toEqual({ count: 3 });

    vi.spyOn(notificationRepository, 'markRead').mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const ok = response();
    await notificationController.markRead(req(), ok);
    expect([ok.statusCode, ok.ended]).toEqual([204, true]);
    await expect(notificationController.markRead(req(), response())).rejects.toMatchObject({ statusCode: 404 });

    const all = vi.spyOn(notificationRepository, 'markAllRead').mockResolvedValue({});
    const done = response();
    await notificationController.markAllRead(req(), done);
    expect(all).toHaveBeenCalledWith('u1');
    expect(done.statusCode).toBe(204);
  });
});

describe('the outbox handlers', () => {
  it('tells the job creator once per application, and again for a re-application (round above 1)', async () => {
    const notify = vi.spyOn(notificationService, 'notify').mockResolvedValue({});
    await handlers['application.created']({ orgId: 'o1', payload: { applicationId: 'a1', jobId: 'j1', recruiterUserId: 'r1', round: 1 } });
    await handlers['application.created']({ orgId: 'o1', payload: { applicationId: 'a1', jobId: 'j1', recruiterUserId: 'r1', round: 3 } });
    expect(notify.mock.calls.map((c) => c[2].dedupeKey)).toEqual(['application:a1', 'application:a1:3']);
    expect(notify.mock.calls[0][2].link).toBe('/app/jobs/j1');
  });

  it('tells the recruiter about a withdrawal, with a key that holds the round (0 when absent)', async () => {
    const notify = vi.spyOn(notificationService, 'notify').mockResolvedValue({});
    await handlers['application.withdrawn']({ orgId: 'o1', payload: { applicationId: 'a1', jobId: 'j1', recruiterUserId: 'r1', round: 2 } });
    await handlers['application.withdrawn']({ orgId: 'o1', payload: { applicationId: 'a1', jobId: 'j1', recruiterUserId: 'r1' } });
    expect(notify.mock.calls.map((c) => c[2].dedupeKey)).toEqual(['application-withdrawn:a1:2', 'application-withdrawn:a1:0']);
  });

  it('tells the candidate in their own organization, naming the job and the status and nobody else', async () => {
    const notify = vi.spyOn(notificationService, 'notify').mockResolvedValue({});
    await handlers['application.status_changed']({ orgId: 'o1', payload: { applicationId: 'a1', jobTitle: 'Engineer', candidateUserId: 'c1', candidateOrgId: 'co1', status: 'interviewing', round: 3 } });
    expect(notify).toHaveBeenCalledWith('co1', 'c1', { type: 'application_status', message: 'Your application to Engineer is now Interviewing.', link: '/app/applications', dedupeKey: 'application-status:a1:3' });
  });
});

describe('removing a member: the actor is checked under the lock', () => {
  it.each([
    ['no longer a member', null],
    ['demoted to recruiter', { role: 'recruiter', status: 'active' }],
    ['suspended', { role: 'org_admin', status: 'suspended' }],
  ])('refuses with 403 and writes nothing when the actor is %s', async (_label, actor) => {
    runs();
    vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue({});
    vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValue(actor);
    const find = vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue({ _id: 'm1', role: 'recruiter', status: 'active' });
    const del = vi.spyOn(membershipRepository, 'deleteById').mockResolvedValue({});
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    await expect(identityTeam.removeMember('o1', 'u1', 'm1')).rejects.toMatchObject({ statusCode: 403 });
    expect(find).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});
