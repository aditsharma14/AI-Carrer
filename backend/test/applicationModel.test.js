// D1: model-based test of the application state machine. Random operation sequences (fixed seeds, replayable from the failure
// message) run against the real service with an in-memory repository, and are compared with a REFERENCE MODEL written separately
// here from the written rules (not imported from application.transitions.js).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const repo = require('../src/modules/jobs/application.repository');
const audit = require('../src/modules/audit/audit.service');
const service = require('../src/modules/jobs/application.service');
const transaction = require('../src/lib/transaction');
const jobRepo = require('../src/modules/jobs/job.repository');
const outbox = require('../src/modules/outbox/outbox.repository');
const { createRng } = require('../eval/lib/rng');

const ALL = ['applied', 'screening', 'interviewing', 'offered', 'hired', 'rejected'];
// the reference model: forward one step at a time; rejection from any stage that is not final
const modelAllows = (from, to) => (to === 'rejected' ? !['hired', 'rejected'].includes(from) : ALL.indexOf(to) === ALL.indexOf(from) + 1 && to !== 'rejected' && from !== 'rejected');

let store;
let audits;
let interfere; // a hook that runs between the read and the compare-and-set, to simulate another recruiter
const saved = { find: repo.findByIdScoped, cas: repo.transitionStatus, record: audit.record, run: transaction.run, job: jobRepo.findByIdScoped, add: outbox.add };

beforeEach(() => {
  store = new Map();
  audits = [];
  interfere = null;
  repo.findByIdScoped = async (orgId, id) => { const a = store.get(id); return a && a.orgId === orgId ? { ...a, statusHistory: [...a.statusHistory] } : null; };
  repo.transitionStatus = async (orgId, id, { from, to, by }) => {
    if (interfere) { const f = interfere; interfere = null; f(); }
    const a = store.get(id);
    if (!a || a.orgId !== orgId || a.status !== from) return null;
    a.status = to;
    a.statusHistory.push({ from, to, by, at: new Date() });
    return { ...a, _id: id, statusHistory: [...a.statusHistory] };
  };
  audit.record = async (orgId, actor, action, extra) => { audits.push({ orgId, action, extra }); };
  // The move and its event share one transaction (ADR 0039); no database here, so the transaction just runs the function.
  transaction.run = (fn) => fn({});
  jobRepo.findByIdScoped = async () => ({ title: 'A job' });
  outbox.add = async () => ({});
});
afterEach(() => { repo.findByIdScoped = saved.find; repo.transitionStatus = saved.cas; audit.record = saved.record; transaction.run = saved.run; jobRepo.findByIdScoped = saved.job; outbox.add = saved.add; });

const seed = (id, orgId = 'org1', jobId = 'job1') => store.set(id, { _id: id, orgId, jobId, status: 'applied', statusHistory: [] });

describe('application state machine against a reference model', () => {
  for (const seedValue of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`seed ${seedValue}: 300 random operations agree with the model after every step`, async () => {
      const rng = createRng(seedValue);
      const ids = ['a1', 'a2', 'a3'];
      const model = Object.fromEntries(ids.map((i) => [i, { status: 'applied', history: 0 }]));
      ids.forEach((i) => seed(i));
      let successes = 0;
      for (let step = 0; step < 300; step += 1) {
        const id = rng.pick(ids);
        const to = rng.pick(ALL);
        const kind = rng.pick(['normal', 'normal', 'normal', 'wrongJob', 'wrongOrg', 'raced']);
        const where = `seed ${seedValue} step ${step} ${id} ${model[id].status} -> ${to} (${kind})`;
        const orgId = kind === 'wrongOrg' ? 'org2' : 'org1';
        const jobId = kind === 'wrongJob' ? 'job2' : 'job1';
        // "raced": another recruiter moves it to the next legal state between our read and our write
        if (kind === 'raced') {
          const nexts = ALL.filter((s) => modelAllows(model[id].status, s));
          if (nexts.length) { const other = rng.pick(nexts); interfere = () => { const a = store.get(id); a.status = other; a.statusHistory.push({ from: model[id].status, to: other, by: 'u2', at: new Date() }); model[id] = { status: other, history: model[id].history + 1 }; }; }
        }
        const before = { ...model[id] };
        let outcome;
        try { await service.changeStatus(orgId, 'u1', jobId, id, to); outcome = 'ok'; } catch (e) { outcome = e.statusCode; }
        interfere = null; // an illegal target is refused before the write, so the interference never ran
        if (kind === 'wrongJob' || kind === 'wrongOrg') {
          expect(outcome, where).toBe(404);
        } else if (kind === 'raced' && before.status !== model[id].status) {
          expect(outcome, where).toBe(409); // illegal, or it lost the race: refused, nothing overwritten
        } else if (modelAllows(model[id].status, to)) {
          expect(outcome, where).toBe('ok');
          model[id] = { status: to, history: model[id].history + 1 };
          successes += 1;
        } else {
          expect(outcome, where).toBe(409);
        }
        expect(store.get(id).status, where).toBe(model[id].status);
        expect(store.get(id).statusHistory.length, where).toBe(model[id].history);
      }
      // every history is a chain from 'applied', and final states never moved again
      for (const id of ids) {
        const h = store.get(id).statusHistory;
        h.forEach((e, i) => expect(e.from).toBe(i === 0 ? 'applied' : h[i - 1].to));
        h.forEach((e) => expect(modelAllows(e.from, e.to)).toBe(true));
        if (['hired', 'rejected'].includes(store.get(id).status)) expect(h.at(-1).to).toBe(store.get(id).status);
      }
      expect(audits.length).toBe(successes); // one audit event per successful change made through the service, none for refusals
      expect(audits.every((a) => a.action === 'application.status_changed' && a.orgId === 'org1')).toBe(true);
    });
  }

  it('the reference model and the implementation agree on all 36 (from, to) pairs', async () => {
    for (const from of ALL) for (const to of ALL) {
      seed('p', 'org1', 'job1'); store.get('p').status = from;
      let outcome; try { await service.changeStatus('org1', 'u1', 'job1', 'p', to); outcome = 'ok'; } catch (e) { outcome = e.statusCode; }
      expect(outcome, `${from} -> ${to}`).toBe(modelAllows(from, to) ? 'ok' : 409);
    }
  });
});
