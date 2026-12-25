import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';

// A flood of wrong passwords from many addresses (about 100 a second, each for a different account, so no per-account or per-address
// limit can stop it) against the real app, while 10 people who have signed in before sign in again from their usual address.
// Run as `PASSWORD_HASH_RESERVED=0` it measures the line without the reserved share (the report is written, nothing is asserted).
// FLOOD_REPORT=<file> appends the numbers.
const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const passwordHash = require('../../src/modules/identity/passwordHash');

const FLOOD_SECONDS = Number(process.env.FLOOD_SECONDS) || 8;
const PER_SECOND = 100;
const PEOPLE = 10;

// Nothing here depends on the AI service, so it runs in the first pass of CI only (the passes with the AI service flags on repeat the same suite;
// three copies of a test that takes minutes would push the job past its time limit).
const describeOnce = describe.skipIf(Boolean(process.env.AI_SERVICE_URL));

describeOnce('honest sign-ins during a flood from many addresses', () => {
  let harness;
  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });

  const login = (ip, email, password) =>
    harness.request('POST', '/auth/login', { body: { email, password }, headers: { 'x-forwarded-for': ip } });

  it(`${PEOPLE} returning people get in while ${PER_SECOND} wrong passwords a second arrive from other addresses`, async () => {
    await harness.reset();
    const people = [];
    for (let i = 0; i < PEOPLE; i += 1) {
      const email = `honest${i}-${crypto.randomUUID().slice(0, 6)}@example.test`;
      const password = 'Honest-Pass-123!';
      const now = new Date();
      await harness.mongoose.connection.collection('users').insertOne({ name: `Honest ${i}`, email, passwordHash: await passwordHash.hash(password, 12), createdAt: now, updatedAt: now });
      const ip = `203.0.113.${i + 1}`;
      expect((await login(ip, email, password)).status).toBe(200); // signs in once: this device is now known to the account
      people.push({ email, password, ip });
    }

    let sent = 0;
    const flood = { 401: 0, 503: 0, 429: 0, other: 0 };
    const pending = [];
    const ticker = setInterval(() => {
      sent += 1;
      const ip = `${(Math.random() * 200 + 20) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;
      pending.push(
        login(ip, `stranger-${crypto.randomUUID()}@example.test`, 'wrong-password-1').then((r) => {
          flood[r.status] = (flood[r.status] || 0) + 1;
          if (![401, 503, 429].includes(r.status)) flood.other += 1;
        })
      );
    }, 1000 / PER_SECOND);

    const honest = [];
    const started = Date.now();
    await Promise.all(
      people.map(async (p, i) => {
        await new Promise((r) => setTimeout(r, 500 + (i * (FLOOD_SECONDS * 1000 - 1500)) / PEOPLE));
        const t0 = Date.now();
        const res = await login(p.ip, p.email, p.password);
        honest.push({ status: res.status, ms: Date.now() - t0 });
      })
    );
    await new Promise((r) => setTimeout(r, Math.max(0, FLOOD_SECONDS * 1000 - (Date.now() - started))));
    clearInterval(ticker);
    await Promise.all(pending);

    const ok = honest.filter((h) => h.status === 200).length;
    const slowest = Math.max(...honest.map((h) => h.ms));
    const line = `reserved=${passwordHash.RESERVED} line=${passwordHash.MAX_WAITING} flood=${sent} (401: ${flood[401]}, 503: ${flood[503]}, other: ${flood.other}) honest signed in: ${ok} of ${PEOPLE}, statuses ${honest.map((h) => h.status).join(',')}, slowest ${slowest} ms`;
    console.log(line);
    if (process.env.FLOOD_REPORT) fs.appendFileSync(process.env.FLOOD_REPORT, `${line}\n`);
    if (passwordHash.RESERVED > 0) {
      expect(ok).toBe(PEOPLE);
      expect(flood[503]).toBeGreaterThan(0); // the flood really did fill the line
    }
  }, 120_000);
});
