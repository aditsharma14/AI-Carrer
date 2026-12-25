#!/usr/bin/env node
// The part of a deployment check that check-deployment.js does not do: a person really signs up, signs in, is told who they are, refreshes,
// signs out, and then DELETES their own account, so the deployment is left as it was. It proves the database, the token secrets, the cookie
// and the account deletion work together on the real host.
//
//   node scripts/smoke-deployment.js https://api.example.com --yes
//
// It writes to the target (one throwaway account, removed at the end), so it refuses to run without --yes. It uses a made-up address on
// the reserved domain example.test and a random password, and prints neither. Exit code 1 if any step fails; if a step after sign-up fails
// the account is still deleted when possible, and the address is printed so it can be removed by hand.
const crypto = require('crypto');

/** @param {{ apiUrl: string, fetchFn?: typeof fetch }} options */
async function smoke({ apiUrl, fetchFn = fetch }) {
  const api = apiUrl.replace(/\/$/, '');
  const stamp = `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  const email = `smoke-${stamp}@example.test`;
  const password = `${crypto.randomBytes(12).toString('base64url')}-Aa1`;
  const steps = [];
  let token = '';
  let cookie = '';
  let created = false;

  const call = async (/** @type {string} */ method, /** @type {string} */ path, /** @type {any} */ { body, auth = true, withCookie = false } = {}) => {
    const headers = /** @type {Record<string, string>} */ ({ 'x-requested-with': 'smoke' });
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && token) headers.authorization = `Bearer ${token}`;
    if (withCookie && cookie) headers.cookie = cookie;
    const res = await fetchFn(`${api}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const json = await res.json().catch(() => null);
    return { status: res.status, json, setCookie: res.headers.getSetCookie?.() ?? [] };
  };
  const step = async (/** @type {string} */ name, /** @type {() => Promise<string | void>} */ run) => {
    try {
      const detail = await run();
      steps.push({ name, ok: true, detail: detail || '' });
      return true;
    } catch (error) {
      steps.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
      return false;
    }
  };
  const expectStatus = (/** @type {{ status: number }} */ res, /** @type {number} */ want) => {
    if (res.status !== want) throw new Error(`HTTP ${res.status}, expected ${want}`);
  };

  await step('sign up', async () => {
    const res = await call('POST', '/auth/signup', { auth: false, body: { name: 'Smoke Test', email, password, organizationName: `Smoke ${stamp}`, role: 'seeker' } });
    expectStatus(res, 201);
    created = true;
    token = res.json?.accessToken || '';
    cookie = (res.setCookie.find((/** @type {string} */ c) => c.startsWith('refreshToken=')) || '').split(';')[0];
    if (!token) throw new Error('no access token in the answer');
    if (!cookie) throw new Error('no refresh cookie in the answer');
  });
  if (created) {
    await step('who am I', async () => {
      const res = await call('GET', '/auth/me');
      expectStatus(res, 200);
      if (res.json?.email !== email) throw new Error('the answer names another person');
    });
    await step('my organization', async () => {
      const res = await call('GET', '/organizations/my-memberships');
      expectStatus(res, 200);
      if (!Array.isArray(res.json) || res.json.length < 1) throw new Error('no membership');
    });
    await step('sign in again with the password', async () => {
      const res = await call('POST', '/auth/login', { auth: false, body: { email, password } });
      expectStatus(res, 200);
      token = res.json?.accessToken || token;
      cookie = (res.setCookie.find((/** @type {string} */ c) => c.startsWith('refreshToken=')) || '').split(';')[0] || cookie;
    });
    await step('refresh the session', async () => {
      const res = await call('POST', '/auth/refresh', { auth: false, withCookie: true });
      expectStatus(res, 200);
      token = res.json?.accessToken || token;
    });
    await step('a wrong password is refused', async () => {
      const res = await call('POST', '/auth/login', { auth: false, body: { email, password: `${password}x` } });
      expectStatus(res, 401);
    });
    await step('delete the account', async () => {
      const res = await call('DELETE', '/users/me', { body: { password, confirm: 'DELETE' } });
      expectStatus(res, 200);
    });
    await step('the deleted account can no longer sign in', async () => {
      const res = await call('POST', '/auth/login', { auth: false, body: { email, password } });
      expectStatus(res, 401);
    });
  }
  const leftBehind = created && !steps.some((s) => s.name === 'delete the account' && s.ok);
  return { ok: steps.every((s) => s.ok), steps, leftBehind: leftBehind ? email : null };
}

async function main() {
  const [apiUrl] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!apiUrl || !process.argv.includes('--yes')) {
    console.error('usage: node scripts/smoke-deployment.js <api-url> --yes\n--yes is required: the script signs up a throwaway account on that server and deletes it again.');
    process.exit(2);
  }
  const result = await smoke({ apiUrl });
  for (const s of result.steps) console.log(`${s.ok ? 'ok  ' : 'FAIL'} ${s.name}${s.detail ? ` (${s.detail})` : ''}`);
  if (result.leftBehind) console.error(`A throwaway account may remain: ${result.leftBehind}. Delete it by hand.`);
  console.log(result.ok ? 'smoke: all steps passed' : 'smoke: FAILED');
  process.exit(result.ok ? 0 : 1);
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
module.exports = { smoke };
