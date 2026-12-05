'use strict';
// Runs a child process and kills it if it does not finish in time. Unlike spawnSync this does not block the event loop, so a test's own
// timeout can fire, and a stalled child is killed and reported (timedOut: true) instead of holding the run for minutes.
const { spawn } = require('node:child_process');

function spawnWithTimeout(command, args, { timeoutMs, cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr, timedOut, pid: child.pid });
    });
  });
}

module.exports = { spawnWithTimeout };
