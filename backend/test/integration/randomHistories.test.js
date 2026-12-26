import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { tokenFor } = require('./support/session');
const { createRng } = require('../../eval/lib/rng');

// RANDOM HISTORIES (master plan item 12). Many seeded random sequences of what people really do to jobs and applications, through the real
// routes and a real database, each step compared with a small model of the rules written here from the ADRs (0036 job lifecycle, 0038
// withdrawing, 0039 the pipeline). The model does not import the code's own transition tables: it states the rules again, so a guard taken
// out of the code makes the two disagree. After every step the stored rows must agree with the model: the status, the history (one entry
// per move, each starting where the last ended), the job's applicant count, and nothing in another organization or on another job changed.
// A failure prints the seed and the steps so far; SEED=<n> replays one history.
const PASSWORD = 'correct-horse-battery';
const DESCRIPTION = 'We build a backend platform with Node.js and MongoDB. You will design APIs, review code and mentor engineers on a small team.';
const HISTORIES = Number(process.env.HISTORIES) || 12;
const STEPS = Number(process.env.STEPS) || 60;
const SEED = Number(process.env.SEED) || 20261226;

// The rules, stated again.
const JOB_MOVES = { draft: ['open'], open: ['closed'], closed: ['open'] };
const PIPELINE = { applied: ['screening', 'rejected'], screening: ['interviewing', 'rejected'], interviewing: ['offered', 'rejected'], offered: ['hired', 'rejected'] };
const CAN_WITHDRAW = ['applied', 'screening', 'interviewing', 'offered'];
const TARGETS = ['applied', 'screening', 'interviewing', 'offered', 'hired', 'rejected'];

describe('random histories of jobs and applications', () => {
  let harness;
  let db;
  const actors = {};
  const seen = new Set(); // which situations the random steps really reached: a history that never gets anywhere proves nothing

  beforeAll(async () => {
    harness = await startHarness();
    db = (name) => harness.mongoose.model(name).collection;
  });
  afterAll(async () => {
    await harness.stop();
  });

  const as = (actor, method, path, body) => harness.request(method, path, { token: actor.token, orgId: actor.orgId, ...(body ? { body } : {}) });

  async function world() {
    await harness.reset();
    const m = harness.mongoose;
    const make = async (role, name, resume) => {
      const seed = await createUserWithOrg(m, { role, password: PASSWORD, name });
      if (resume) await insertRaw(m, 'Resume', { orgId: seed.organization.id, userId: seed.user.id, title: 'CV', source: 'manual', status: 'parsed' });
      return { id: String(seed.user.id), orgId: String(seed.organization.id), token: await tokenFor(harness, seed.user.id) };
    };
    actors.recruiter = await make('org_admin', 'Recruiter', false);
    actors.outsider = await make('org_admin', 'Outsider', false);
    actors.seekers = [await make('seeker', 'S0', true), await make('seeker', 'S1', true), await make('seeker', 'S2', true)];
    const jobs = [];
    for (const status of ['open', 'draft', 'open']) {
      const res = await as(actors.recruiter, 'POST', '/jobs', { title: 'Backend engineer', location: 'Berlin', description: DESCRIPTION, status });
      expect(res.status).toBe(201);
      jobs.push({ id: res.body.id, status, count: 0 });
    }
    return jobs;
  }

  // One step: pick what to do, say what the rules predict, do it, compare.
  async function step(rng, jobs, apps, log) {
    const job = rng.pick(jobs);
    const seekerIndex = rng.int(0, actors.seekers.length - 1);
    const seeker = actors.seekers[seekerIndex];
    const key = (j, s) => `${j.id}:${s}`;
    const mine = (j, s) => apps.get(key(j, s));
    const live = [...apps.values()];
    const kind = rng.pick(['job', 'job', 'apply', 'apply', 'move', 'move', 'move', 'wrongJob', 'outsider', 'withdraw', 'strangerWithdraw']);

    if (kind === 'job') {
      const to = rng.pick(['draft', 'open', 'closed']);
      log.push(`job ${jobs.indexOf(job)} ${job.status} -> ${to}`);
      const res = await as(actors.recruiter, 'PATCH', `/jobs/${job.id}`, { status: to });
      if (to === job.status || JOB_MOVES[job.status].includes(to)) {
        expect(res.status, log.join('; ')).toBe(200);
        seen.add(`job ${job.status} -> ${to}`);
        job.status = to;
      } else {
        expect(res.status, log.join('; ')).toBe(409);
        seen.add('job move refused');
      }
    } else if (kind === 'apply') {
      log.push(`seeker ${seekerIndex} applies to job ${jobs.indexOf(job)} (${job.status})`);
      const res = await as(seeker, 'POST', `/jobs/${job.id}/apply`);
      const before = mine(job, seekerIndex);
      if (job.status !== 'open') {
        expect(res.status, log.join('; ')).toBe(404);
        seen.add(`apply to a ${job.status} job refused`);
      } else if (before && before.status !== 'withdrawn') {
        expect(res.status, log.join('; ')).toBe(409);
        seen.add('second application refused');
      } else {
        seen.add(before ? 'applied again after withdrawing' : 'first application');
        expect(res.status, log.join('; ')).toBe(201);
        expect(res.body.status).toBe('applied');
        if (before) Object.assign(before, { status: 'applied', history: before.history + 1, id: before.id });
        else apps.set(key(job, seekerIndex), { id: res.body.id, jobId: job.id, status: 'applied', history: 1, seeker: seekerIndex });
        job.count += 1;
      }
    } else if (kind === 'move' || kind === 'wrongJob' || kind === 'outsider') {
      if (!live.length) return;
      const app = rng.pick(live);
      const home = jobs.find((j) => j.id === app.jobId);
      // mostly the next step forward (a walk that picks any status at random is stopped by a rejection long before it reaches an offer), sometimes any
      const forward = PIPELINE[app.status]?.filter((s) => s !== 'rejected');
      const to = rng.chance(0.05) ? 'rejected' : forward?.length && rng.chance(0.65) ? rng.pick(forward) : rng.pick([...TARGETS, 'withdrawn', 'nonsense']);
      const expected = rng.pick([undefined, undefined, undefined, app.status, app.status, rng.pick(TARGETS)]);
      const body = { status: to, ...(expected ? { expectedStatus: expected } : {}) };
      if (kind === 'wrongJob') {
        log.push(`recruiter moves app ${app.id.slice(-4)} through the wrong job -> ${to}`);
        const other = rng.pick(jobs.filter((j) => j !== home)); // any job but the one it is on
        const res = await as(actors.recruiter, 'PATCH', `/jobs/${other.id}/applications/${app.id}/status`, body);
        expect([404, 400], log.join('; ')).toContain(res.status);
      } else if (kind === 'outsider') {
        log.push(`another organization's admin moves app ${app.id.slice(-4)} -> ${to}`);
        const res = await as(actors.outsider, 'PATCH', `/jobs/${home.id}/applications/${app.id}/status`, body);
        expect([404, 403, 400], log.join('; ')).toContain(res.status);
      } else {
        log.push(`recruiter moves app ${app.id.slice(-4)} ${app.status} -> ${to}${expected ? ` (saw ${expected})` : ''}`);
        const res = await as(actors.recruiter, 'PATCH', `/jobs/${home.id}/applications/${app.id}/status`, body);
        if (!TARGETS.includes(to)) {
          expect(res.status, log.join('; ')).toBe(400);
          seen.add('move to withdrawn or nonsense refused');
        } else if (expected && expected !== app.status) {
          seen.add('stale move refused');
          expect(res.status, log.join('; ')).toBe(409);
          expect(res.body.error?.code ?? res.body.code).toBe('STALE_EDIT');
        } else if ((PIPELINE[app.status] || []).includes(to)) {
          expect(res.status, log.join('; ')).toBe(200);
          seen.add(`moved to ${to}`);
          app.status = to;
          app.history += 1;
        } else {
          expect(res.status, log.join('; ')).toBe(409);
          seen.add(PIPELINE[app.status] ? 'skipping a stage refused' : `a ${app.status} application cannot move`);
        }
      }
    } else if (kind === 'withdraw' || kind === 'strangerWithdraw') {
      if (!live.length) return;
      const offered = live.filter((a) => a.status === 'offered'); // declining an offer is the withdrawal that matters most
      const app = offered.length && rng.chance(0.5) ? rng.pick(offered) : rng.pick(live);
      if (kind === 'strangerWithdraw') {
        const stranger = actors.seekers[(app.seeker + 1) % actors.seekers.length];
        log.push(`seeker ${(app.seeker + 1) % actors.seekers.length} withdraws seeker ${app.seeker}'s app ${app.id.slice(-4)}`);
        expect((await as(stranger, 'POST', `/applications/${app.id}/withdraw`)).status, log.join('; ')).toBe(404);
      } else {
        log.push(`seeker ${app.seeker} withdraws app ${app.id.slice(-4)} (${app.status})`);
        const res = await as(actors.seekers[app.seeker], 'POST', `/applications/${app.id}/withdraw`);
        if (CAN_WITHDRAW.includes(app.status)) {
          expect(res.status, log.join('; ')).toBe(200);
          seen.add(`withdrawn from ${app.status}`);
          app.status = 'withdrawn';
          app.history += 1;
          jobs.find((j) => j.id === app.jobId).count -= 1;
        } else {
          expect(res.status, log.join('; ')).toBe(409);
          seen.add(`a ${app.status} application cannot be withdrawn`);
        }
      }
    }
  }

  async function agree(jobs, apps, log) {
    const where = log.slice(-6).join('; ');
    for (const j of jobs) {
      const row = await db('Job').findOne({ _id: new harness.mongoose.Types.ObjectId(j.id) });
      expect(row.status, `job status after: ${where}`).toBe(j.status);
      expect(row.applicantCount, `job count after: ${where}`).toBe(j.count);
    }
    for (const a of apps.values()) {
      const row = await db('Application').findOne({ _id: new harness.mongoose.Types.ObjectId(a.id) });
      expect(row.status, `application status after: ${where}`).toBe(a.status);
      expect(row.statusHistory.length, `history length after: ${where}`).toBe(a.history);
      expect(row.statusHistory[0].from).toBeNull();
      row.statusHistory.forEach((h, i) => {
        if (i > 0) expect(h.from, `history chain after: ${where}`).toBe(row.statusHistory[i - 1].to);
      });
      expect(row.statusHistory.at(-1).to).toBe(row.status);
      expect(String(row.orgId)).toBe(actors.recruiter.orgId);
    }
    expect(await db('Application').countDocuments({}), `no application appeared or went after: ${where}`).toBe(apps.size);
  }

  it(`${HISTORIES} histories of ${STEPS} steps: every answer is what the rules say, and the rows agree with the model after every step`, async () => {
    let steps = 0;
    for (let h = 0; h < HISTORIES; h++) {
      const seed = SEED + h;
      const rng = createRng(seed);
      const jobs = await world();
      const apps = new Map();
      const log = [`seed ${seed}`];
      try {
        for (let s = 0; s < STEPS; s++) {
          await step(rng, jobs, apps, log);
          await agree(jobs, apps, log);
          steps += 1;
        }
      } catch (error) {
        error.message = `history failed (seed ${seed}; replay with SEED=${seed} HISTORIES=1): ${error.message}\nsteps: ${log.join('\n  ')}`;
        throw error;
      }
    }
    expect(steps).toBe(HISTORIES * STEPS);
    if (HISTORIES >= 12) {
      for (const reached of ['job open -> closed', 'job closed -> open', 'job draft -> open', 'job move refused', 'apply to a draft job refused', 'apply to a closed job refused', 'second application refused', 'applied again after withdrawing', 'moved to screening', 'moved to interviewing', 'moved to offered', 'moved to hired', 'moved to rejected', 'stale move refused', 'skipping a stage refused', 'a hired application cannot move', 'a rejected application cannot move', 'move to withdrawn or nonsense refused', 'withdrawn from offered', 'a hired application cannot be withdrawn']) expect([...seen], `the random histories never reached: ${reached}`).toContain(reached);
    }
  }, 280_000);
});
