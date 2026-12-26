// The email port through a REAL SMTP server (Mailpit), end to end: the API queues the reset mail, the email processor sends it over SMTP with
// the real nodemailer transport, Mailpit receives it, the test reads the message from Mailpit's HTTP API, and the link in it works.
// Mailpit comes from docker-compose.integration.yml (host ports 1125 SMTP, 8125 API) and from a `services:` entry in the CI integration job.
// This file switches the transport to SMTP BEFORE the app's config is loaded; every other integration file keeps the in-memory 'dev' transport.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const SMTP_PORT = process.env.MAILPIT_SMTP_PORT || '1125';
const API = `http://127.0.0.1:${process.env.MAILPIT_API_PORT || '8125'}/api/v1`;
process.env.EMAIL_PROVIDER = 'smtp';
process.env.SMTP_URL = `smtp://127.0.0.1:${SMTP_PORT}`;

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');

const PASSWORD = 'a-long-enough-password';
const NEW_PASSWORD = 'another-long-enough-password';

async function inbox(to) {
  const res = await fetch(`${API}/messages?limit=100`);
  const { messages = [] } = await res.json();
  return messages.filter((m) => (m.To || []).some((t) => t.Address === to));
}
async function waitForMail(to, subject) {
  for (let i = 0; i < 40; i += 1) {
    const found = (await inbox(to)).find((m) => m.Subject === subject);
    if (found) {
      const full = await (await fetch(`${API}/message/${found.ID}`)).json();
      return { id: found.ID, subject: full.Subject, from: full.From?.Address, to: full.To?.map((t) => t.Address), text: full.Text || '', html: full.HTML || '' };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

describe('email through Mailpit (real SMTP)', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let processEmail;

  // Runs the queued email for `to` the way a worker would: the real processor, over the real SMTP transport.
  async function deliver(to, subject) {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mine = jobs.filter((j) => j.data.to === to && j.data.subject === subject);
    expect(mine.length, `a queued "${subject}" mail for ${to}`).toBeGreaterThan(0);
    await processEmail(mine[0]);
    await mine[0].remove();
  }

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    processEmail = require('../../src/queue/processors/email.processor');
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    for (const queue of Object.values(queues)) await queue.obliterate({ force: true });
    await fetch(`${API}/messages`, { method: 'DELETE' });
  });

  it('is configured for real SMTP in this file (not the in-memory dev transport)', () => {
    expect(require('../../src/config/env').email.provider).toBe('smtp');
  });

  it('a password reset mail arrives at the SMTP server and its link resets the password', async () => {
    const email = 'mailpit-user@mailpit.test';
    const signup = await harness.request('POST', '/auth/signup', { body: { name: 'Mail Pit', email, password: PASSWORD, organizationName: 'Mailpit Org', role: 'org_admin' } });
    expect(signup.status).toBe(202); // real email is connected: a new address is told to check its mail, and no session starts (CAR-4, ADR 0047)

    expect((await harness.request('POST', '/auth/forgot-password', { body: { email } })).status).toBe(202);
    await deliver(email, 'Reset your password');

    const mail = await waitForMail(email, 'Reset your password');
    expect(mail, 'the message reached Mailpit').not.toBeNull();
    expect(mail.to).toEqual([email]);
    expect(mail.from).toBeTruthy();
    expect(mail.text).toMatch(/\/reset-password#token=/);
    expect(mail.html).toMatch(/reset-password#token=/);

    const token = decodeURIComponent(/#token=([^\s"<]+)/.exec(mail.text)[1]);
    expect((await harness.request('POST', '/auth/reset-password', { body: { token, password: NEW_PASSWORD } })).status).toBe(200);
    expect((await harness.request('POST', '/auth/login', { body: { email, password: PASSWORD } })).status).toBe(401);
    expect((await harness.request('POST', '/auth/login', { body: { email, password: NEW_PASSWORD } })).status).toBe(200);
  });

  it('nothing is delivered for an address that has no account (no enumeration through mail)', async () => {
    expect((await harness.request('POST', '/auth/forgot-password', { body: { email: 'nobody@mailpit.test' } })).status).toBe(202);
    await new Promise((r) => setTimeout(r, 500));
    expect(await inbox('nobody@mailpit.test')).toEqual([]);
  });
});
