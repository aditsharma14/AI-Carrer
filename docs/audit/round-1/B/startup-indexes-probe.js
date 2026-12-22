// Round 1 audit: waitForIndexes probes. Needs the integration Mongo on 27117 (docker-compose.integration.yml).
// Run: node docs/audit/round-1/B/startup-indexes-probe.js
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const backend = path.resolve(__dirname, '../../../../backend');
const mongoose = require(path.join(backend, 'node_modules/mongoose'));
const BASE = 'mongodb://localhost:27117';
const q = '?directConnection=true';
const uri = (n) => `${BASE}/${n}${q}`;
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
function start(script, db, port) {
  const env = { ...process.env, NODE_ENV: 'development', PORT: String(port), LOG_LEVEL: 'info', MONGODB_URI: uri(db),
    JWT_ACCESS_SECRET: 'probe-access-secret-0123456789abcdef', JWT_REFRESH_SECRET: 'probe-refresh-secret-0123456789abcdef',
    AI_PROVIDER: 'stub', EMBEDDING_PROVIDER: 'stub', EMAIL_PROVIDER: 'dev', RUN_WORKER_IN_API: 'false', REDIS_HOST: 'localhost', REDIS_PORT: '6380' };
  const child = spawn(process.execPath, [path.join(backend, 'src', script)], { cwd: backend, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const o = { text: '', exit: null, t0: Date.now(), ready: null };
  const on = (d) => { o.text += d; if (!o.ready && /server started|worker process started/.test(o.text)) o.ready = Date.now() - o.t0; };
  child.stdout.on('data', on); child.stderr.on('data', on); child.once('exit', (c) => { o.exit = c; });
  return { child, o };
}
const wait = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const kill = (c) => new Promise((r) => { if (c.exitCode !== null) return r(); c.once('exit', r); c.kill('SIGKILL'); });
const lines = (t, re) => t.split('\n').filter((l) => re.test(l)).map((l) => l.slice(0, 260)).join('\n    ');

(async () => {
  const names = [];
  const fresh = (p) => { const n = `audit_${p}_${process.pid}`; names.push(n); return n; };
  const admin = await mongoose.createConnection(BASE + '/admin' + q).asPromise();

  // P1: two API processes and one worker start together on an empty database.
  { const db = fresh('together');
    const ps = [start('server.js', db, await freePort()), start('server.js', db, await freePort()), start('worker.js', db, await freePort())];
    await wait(() => ps.every((p) => p.o.ready || p.o.exit !== null), 60000);
    console.log('P1 three processes together on an empty DB:');
    ps.forEach((p, i) => console.log(`  proc ${i}: ready after ${p.o.ready} ms, exit=${p.o.exit}`, p.o.exit !== null ? '\n    ' + lines(p.o.text, /error|fail/i) : ''));
    for (const p of ps) await kill(p.child); }

  // P2: slow build. 1,000,000 users without indexes, then start.
  { const db = fresh('slow');
    const c = admin.getClient().db(db).collection('users');
    const now = new Date(); let batch = [];
    const t0 = Date.now();
    for (let i = 0; i < 1_000_000; i++) { batch.push({ email: `u${i}@x.test`, name: 'n', createdAt: now, updatedAt: now }); if (batch.length === 10000) { await c.insertMany(batch, { ordered: false }); batch = []; } }
    console.log(`P2 seeded 1,000,000 users in ${Date.now() - t0} ms`);
    const port = await freePort();
    const p = start('server.js', db, port);
    let healthAt = null; const t1 = Date.now();
    while (Date.now() - t1 < 180000 && p.o.exit === null) { try { const r = await fetch(`http://127.0.0.1:${port}/health`); if (r.ok) { healthAt = Date.now() - t1; break; } } catch {} await new Promise((r) => setTimeout(r, 200)); }
    console.log(`P2 slow build: /health answered after ${healthAt} ms (exit=${p.o.exit}); port not listening until then`);
    await kill(p.child); }

  // P3: an index that exists with other options than the model declares (a rolling upgrade or a hand-made index).
  { const db = fresh('conflict');
    const c = admin.getClient().db(db).collection('users');
    await c.createIndex({ email: 1 }, { name: 'email_1' }); // not unique
    const p = start('server.js', db, await freePort());
    await wait(() => p.o.exit !== null || p.o.ready, 30000);
    console.log(`P3 non-unique email_1 already present: exit=${p.o.exit} ready=${p.o.ready}\n    ` + lines(p.o.text, /fail|conflict|index/i));
    await kill(p.child); }

  // P4: a second, DIFFERENT model's duplicate blocks the start of the worker too (blast radius).
  { const db = fresh('dupapp');
    const c = admin.getClient().db(db).collection('applications');
    const j = new mongoose.Types.ObjectId(), u = new mongoose.Types.ObjectId();
    await c.insertMany([{ jobId: j, candidateUserId: u }, { jobId: j, candidateUserId: u }]);
    const p = start('worker.js', db, await freePort());
    await wait(() => p.o.exit !== null || p.o.ready, 30000);
    console.log(`P4 duplicate application rows: worker exit=${p.o.exit}\n    ` + lines(p.o.text, /fail/i));
    await kill(p.child); }

  for (const n of names) await admin.getClient().db(n).dropDatabase();
  await admin.close();
})().catch((e) => { console.error(e); process.exit(1); });
