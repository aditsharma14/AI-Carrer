import { describe, it, expect, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

const require = createRequire(import.meta.url);
const mongoose = () => require('mongoose'); // lazily, like the harness

// The unique indexes (one email per user, one application per job and candidate, one job-result per job ...) are what stop a duplicate under
// a race. Mongoose builds them in the background after connecting, so on an EMPTY database the first requests could arrive before they exist.
// server.js and worker.js now wait for every build, and refuse to start (non-zero exit, a log line naming the model) if one fails.
// These tests start the real entry files against a database that does not exist yet.
const base = process.env.INTEGRATION_MONGODB_URI;
const backend = path.resolve(__dirname, '../..');
const dbUri = (name) => base.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
const made = [];
const freshName = () => { const n = `startup_${process.pid}_${made.length}_integration`; made.push(n); return n; };

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

function start(script, dbName, port) {
  const env = {
    ...process.env, NODE_ENV: 'development', PORT: String(port), LOG_LEVEL: 'info', MONGODB_URI: dbUri(dbName),
    JWT_ACCESS_SECRET: 'startup-access-secret-0123456789abcdef', JWT_REFRESH_SECRET: 'startup-refresh-secret-0123456789abcdef',
    AI_PROVIDER: 'stub', EMBEDDING_PROVIDER: 'stub', EMAIL_PROVIDER: 'dev', RUN_WORKER_IN_API: 'false',
  };
  const child = spawn(process.execPath, [path.join(backend, 'src', script)], { cwd: backend, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = { text: '', exit: null };
  child.stdout.on('data', (d) => { out.text += d; });
  child.stderr.on('data', (d) => { out.text += d; });
  child.once('exit', (code) => { out.exit = code; });
  return { child, out };
}

const until = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 50)); } };

async function indexNames(dbName, coll) {
  const conn = await mongoose().createConnection(dbUri(dbName)).asPromise();
  try { return (await conn.db.collection(coll).indexes()).map((i) => i.name); } catch { return []; } finally { await conn.close(); }
}
async function dropAll() {
  const conn = await mongoose().createConnection(base).asPromise();
  for (const n of made) await conn.getClient().db(n).dropDatabase();
  await conn.close();
}

const stopChild = (child) => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill('SIGKILL'); });

describe('startup waits for the unique indexes', { timeout: 90000 }, () => {
  afterAll(dropAll);

  it('server.js: when it first answers on an empty database, the unique indexes already exist', async () => {
    const name = freshName();
    const port = await freePort();
    const { child, out } = start('server.js', name, port);
    try {
      await until(async () => { try { return (await fetch(`http://127.0.0.1:${port}/health`)).ok; } catch { return false; } });
      expect(await indexNames(name, 'users')).toContain('email_1');
      expect(await indexNames(name, 'applications')).toContain('jobId_1_candidateUserId_1');
      expect(out.text).toMatch(/mongodb indexes ready/);
    } finally { await stopChild(child); }
  });

  it('server.js: a failed unique-index build stops the start, with the model named, and never listens', async () => {
    const name = freshName();
    const conn = await mongoose().createConnection(dbUri(name)).asPromise();
    const now = new Date();
    await conn.db.collection('users').insertMany([{ email: 'dup@x.test', createdAt: now }, { email: 'dup@x.test', createdAt: now }]);
    await conn.close();
    const port = await freePort();
    const { child, out } = start('server.js', name, port);
    try {
      await until(() => out.exit !== null, 30000);
      expect(out.exit).toBe(1);
      expect(out.text).toMatch(/failed to start server/);
      expect(out.text).toMatch(/index/i);
      expect(out.text).toMatch(/User/);
      expect(out.text).not.toMatch(/server started/);
    } finally { await stopChild(child); }
  });

  it('worker.js: workers start only after the indexes exist, and a failed build stops it', async () => {
    const okName = freshName();
    const ok = start('worker.js', okName, await freePort());
    try {
      await until(() => /worker process started/.test(ok.out.text));
      expect(await indexNames(okName, 'users')).toContain('email_1');
    } finally { await stopChild(ok.child); }

    const badName = freshName();
    const conn = await mongoose().createConnection(dbUri(badName)).asPromise();
    await conn.db.collection('users').insertMany([{ email: 'dup@x.test' }, { email: 'dup@x.test' }]);
    await conn.close();
    const bad = start('worker.js', badName, await freePort());
    try {
      await until(() => bad.out.exit !== null, 30000);
      expect(bad.out.exit).toBe(1);
      expect(bad.out.text).toMatch(/failed to start worker process/);
      expect(bad.out.text).toMatch(/User/);
      expect(bad.out.text).not.toMatch(/worker process started/);
    } finally { await stopChild(bad.child); }
  });
});
