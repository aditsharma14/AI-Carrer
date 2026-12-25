'use strict';
// Measures what password hashing does to OTHER requests. The server is this process; the client is a
// separate process (so its own timers are not blocked). N sign-ins are sent at once, and a cheap
// GET /ping is sent every 50 ms meanwhile. Usage:
//   node scripts/bench-hash.js bcryptjs 15      (library: bcryptjs | bcrypt | module path; concurrent sign-ins)
// Prints sign-ins per second and the ping latency (median and worst).
const http = require('http');
const { fork } = require('child_process');
const path = require('path');

const COST = 12;
const [, , lib = 'bcryptjs', countArg = '15'] = process.argv;

if (process.env.BENCH_ROLE === 'client') {
  const port = Number(process.env.BENCH_PORT);
  const n = Number(process.env.BENCH_N);
  const get = (/** @type {string} */ p) =>
    new Promise((resolve) => {
      const t = process.hrtime.bigint();
      http.get({ port, path: p, agent: false }, (res) => {
        res.resume();
        res.on('end', () => resolve(Number(process.hrtime.bigint() - t) / 1e6));
      });
    });
  (async () => {
    const pings = /** @type {Promise<number>[]} */ ([]);
    const timer = setInterval(() => pings.push(get('/ping')), 50);
    const t0 = Date.now();
    await Promise.all(Array.from({ length: n }, () => get('/signin')));
    const seconds = (Date.now() - t0) / 1000;
    clearInterval(timer);
    const lat = (await Promise.all(pings)).sort((a, b) => a - b);
    process.send?.({
      signinsPerSecond: +(n / seconds).toFixed(2),
      totalSeconds: +seconds.toFixed(2),
      pingMedianMs: +lat[Math.floor(lat.length / 2)].toFixed(1),
      pingWorstMs: +lat[lat.length - 1].toFixed(1),
      pings: lat.length,
    });
    process.exit(0);
  })();
} else {
  const impl = lib === 'password' ? require('../src/modules/identity/passwordHash') : require(lib);
  impl.hash('warm-up', COST).then((hash) => {
    const server = http.createServer(async (req, res) => {
      if (req.url === '/signin') await impl.compare('a password', hash);
      res.end('ok');
    });
    server.listen(0, () => {
      const child = fork(__filename, [], {
        env: {
          ...process.env,
          BENCH_ROLE: 'client',
          BENCH_PORT: String(/** @type {any} */ (server.address()).port),
          BENCH_N: countArg,
        },
      });
      child.on('message', (m) => {
        console.log(JSON.stringify({ lib, concurrentSignins: Number(countArg), ...m }));
        server.close();
        process.exit(0);
      });
    });
  });
}
void path;
