// LOCAL load script. Numbers it prints are from THIS machine, in one process, against the liveness route: NOT production.
//   node scripts/load-local.js [--path /health] [--concurrency 32] [--seconds 5] [--url http://host:port]
// Without --url it starts the API in-process on an ephemeral port (no database is touched by /health). With --url it
// drives a server you started yourself (use that for routes that need MongoDB and Redis).
for (const k of ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[k] = process.env[k] || 'load-placeholder';
const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

(async () => {
  const path = arg('path', '/health');
  const concurrency = Number(arg('concurrency', 32));
  const seconds = Number(arg('seconds', 5));
  let server;
  let base = arg('url', '');
  if (!base) {
    server = require('../src/app').listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;
  }
  const lat = [];
  const statuses = {};
  const end = Date.now() + seconds * 1000;
  const started = process.hrtime.bigint();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (Date.now() < end) {
        const s = process.hrtime.bigint();
        try {
          const res = await fetch(base + path);
          await res.arrayBuffer();
          statuses[res.status] = (statuses[res.status] || 0) + 1;
        } catch {
          statuses.error = (statuses.error || 0) + 1;
        }
        lat.push(Number(process.hrtime.bigint() - s) / 1e6);
      }
    }),
  );
  const wall = Number(process.hrtime.bigint() - started) / 1e9;
  lat.sort((a, b) => a - b);
  console.log(JSON.stringify({ label: 'LOCAL, NOT PRODUCTION', path, concurrency, seconds: Number(wall.toFixed(2)), requests: lat.length, rps: Math.round(lat.length / wall), p50ms: pct(lat, 50), p95ms: pct(lat, 95), p99ms: pct(lat, 99), statuses, node: process.version, platform: process.platform }, null, 1));
  if (server) server.close();
  process.exit(0);
})();
