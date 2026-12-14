// R2 for the Python AI service: SIGTERM mid-request must let the request finish (gunicorn graceful shutdown), then exit 0.
// Starts a slow fake "Groq" on loopback, starts the real service under gunicorn pointed at it, sends one signed llm.complete call,
// and sends SIGTERM while the provider is still thinking. Linux only (gunicorn needs fcntl); run in CI by the AI service job:
//   node backend/scripts/ai-service-lifecycle.js        (cwd anywhere; needs python with ai_service/requirements.txt installed)
// Exit code 0 only if the in-flight request answered 200 with the provider's content and the service exited 0.
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { serviceChain, buildRequest } = require('../src/ai/client/llmWire');
const { sign } = require('../src/ai/serviceClient');

const SECRET = 'lifecycle-script-secret-value-123456';
const FAKE_PORT = 5988;
const SERVICE_PORT = 5981;
const SLOW_MS = 4000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const VALID = { questions: [{ question: 'Describe an outage you debugged.', rationale: 'Operational maturity.' }] };

async function main() {
  if (process.platform === 'win32') throw new Error('gunicorn needs a POSIX system; run this in CI (Linux)');
  let providerStartedAt = null;
  const fake = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      providerStartedAt = Date.now();
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(VALID) }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 6 } }));
      }, SLOW_MS);
    });
  });
  await new Promise((resolve) => fake.listen(FAKE_PORT, '127.0.0.1', resolve));

  const service = spawn('python', ['-m', 'gunicorn', '--bind', `127.0.0.1:${SERVICE_PORT}`, '--workers', '1', '--worker-class', 'gthread', '--threads', '8', '--graceful-timeout', '20', 'ai_service.service.app:create_wsgi_app()'], {
    cwd: path.resolve(__dirname, '../../ai_service'),
    env: { ...process.env, PYTHONPATH: 'src', AI_SERVICE_SECRET: SECRET, AI_PROVIDER: 'groq', GROQ_API_KEY: 'lifecycle-fake-key-0123456789', GROQ_BASE_URL: `http://127.0.0.1:${FAKE_PORT}/v1` },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const exited = new Promise((resolve) => service.on('exit', (code, signal) => resolve({ code, signal })));

  try {
    for (let i = 0; ; i += 1) {
      if (i > 40) throw new Error('the AI service did not become ready');
      try {
        if ((await fetch(`http://127.0.0.1:${SERVICE_PORT}/ready`)).ok) break;
      } catch { /* not up yet */ }
      await sleep(500);
    }
    const body = JSON.stringify(buildRequest({ promptVersion: 'interviewGenerator.v1', messages: [{ role: 'system', content: 'You write interview questions.' }, { role: 'user', content: 'Role: backend engineer.' }] }, serviceChain(['groq'])));
    const requestPath = '/v1/llm/complete';
    const inFlight = fetch(`http://127.0.0.1:${SERVICE_PORT}${requestPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Service-Auth': sign(SECRET, 'POST', requestPath, body) },
      body,
    });
    for (let i = 0; i < 100 && !providerStartedAt; i += 1) await sleep(50);
    if (!providerStartedAt) throw new Error('the provider was never called, so the request was not in flight');
    const termAt = Date.now();
    service.kill('SIGTERM');

    const response = await inFlight;
    const json = await response.json();
    const finishedAfterMs = Date.now() - termAt;
    const exit = await exited;
    const answered = response.status === 200 && JSON.stringify(json).includes('Describe an outage');
    const result = { label: 'CI runner, SIMULATED', status: response.status, answeredWithProviderContent: answered, requestFinishedMsAfterSigterm: finishedAfterMs, serviceExit: exit };
    console.log(JSON.stringify(result));
    if (!answered || exit.code !== 0) throw new Error('the in-flight request was lost or the service did not exit cleanly');
  } finally {
    if (service.exitCode === null) service.kill('SIGKILL');
    fake.close();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
