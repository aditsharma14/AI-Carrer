// Helpers shared by the specs. Everything is synthetic: names, addresses and resumes come from backend/eval/data or are made up here.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const API = process.env.E2E_API_URL || 'http://localhost:4000/api/v1';
const PASSWORD = 'Correct-Horse-Battery-9';
// The mail the stack sends goes to a real SMTP server that keeps it (Mailpit, docker-compose.e2e.yml); this is its HTTP API.
const MAIL_API = process.env.E2E_MAIL_URL || 'http://localhost:8125/api/v1';

const data = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'backend', 'eval', 'data', name), 'utf8'));
const tag = () => randomBytes(4).toString('hex');
const uniqueEmail = (who) => `${who}-${tag()}@e2e.example.com`;

// The synthetic resume r001 and the job j01 are about the same thing (a Node.js backend), so the stub's keyword matching finds overlap.
const syntheticResume = () => data('resumes.json').find((r) => r.id === 'r001');
const syntheticJob = () => data('jobs.json').find((j) => j.id === 'j01');

// A minimal valid single-page PDF with a text layer, built here so no binary is committed (the same construction the backend's
// parser tests use, extended to several lines). Non-ASCII characters become '?'; PDF string syntax characters are escaped.
function buildPdf(text) {
  const esc = (s) => s.replace(/[^\x20-\x7e]/g, '?').replace(/[\()]/g, (c) => `\${c}`);
  const lines = text.split('\n').flatMap((l) => (l.length > 90 ? l.match(/.{1,90}(\s|$)/g) : [l]));
  const stream = `BT /F1 10 Tf 14 TL 40 760 Td ${lines.map((l) => `(${esc(l.trim())}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

async function call(request, method, url, { token, data: json, multipart } = {}) {
  const res = await request.fetch(`${API}${url}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    ...(json ? { data: json } : {}),
    ...(multipart ? { multipart } : {}),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!res.ok()) throw new Error(`${method} ${url} -> ${res.status()} ${text.slice(0, 300)}`);
  return body;
}
const unwrap = (b) => (b && b.data !== undefined ? b.data : b);

// A hiring account made through the API, with one OPEN job taken from the synthetic set, for a spec that is not about creating a job
// (journeys.spec.js creates and publishes one on screen).
// With real email connected a new address is answered 202 and no session (CAR-4, ADR 0047), and it cannot sign in until its owner opens the link
// in the mail, which confirms the address AND lets them choose the password. A person does exactly that; so do these helpers.
async function signUpAndLogIn(request, body) {
  await call(request, 'POST', '/auth/signup', { data: body });
  const mail = await waitForMail(request, body.email, 'Confirm your email address');
  await call(request, 'POST', '/auth/reset-password', { data: { token: mail.token, password: body.password } });
  return unwrap(await call(request, 'POST', '/auth/login', { data: { email: body.email, password: body.password } }));
}

// The same on screen: the sign-up page says to check the email, the person opens the link, chooses their password, and signs in.
async function logInAfterSignUp(page, expect, email) {
  await expect(page.getByText('Check your email')).toBeVisible();
  const mail = await waitForMail(page.request, email, 'Confirm your email address');
  await page.goto(`/reset-password#token=${encodeURIComponent(mail.token)}`);
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm new password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to log in' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
}

async function seedOpenJob(request, titleSuffix) {
  const job = syntheticJob();
  const email = uniqueEmail('recruiter-seed');
  const signup = await signUpAndLogIn(request, { name: 'Seed Recruiter', email, password: PASSWORD, organizationName: `Seed Org ${tag()}`, role: 'org_admin' });
  const title = `${job.title} ${titleSuffix}`;
  const created = unwrap(await call(request, 'POST', '/jobs', { token: signup.accessToken, data: { title, description: job.description, status: 'open' } }));
  return { title, id: created.id, token: signup.accessToken };
}

// The newest message to `to` whose subject contains `subject`, as { subject, text, token } where token is what follows #token= or #invite= in
// its link. Waits for the worker to send it. What a person would do is open the mail and click the link; this is how the test reads the mail.
async function waitForMail(request, to, subject, { timeoutMs = 45_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = await (await request.fetch(`${MAIL_API}/messages?limit=200`)).json();
    const found = (list.messages || []).find((m) => (m.To || []).some((t) => t.Address === to) && String(m.Subject).includes(subject));
    if (found) {
      const full = await (await request.fetch(`${MAIL_API}/message/${found.ID}`)).json();
      const match = /#(?:token|invite)=([^\s"<]+)/.exec(full.Text || '');
      return { subject: full.Subject, text: full.Text || '', token: match ? decodeURIComponent(match[1]) : null };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`no mail to ${to} with "${subject}" within ${timeoutMs} ms`);
}

// Remembers the bearer token the page's own requests carry, so a step that is not the subject of a journey can use the API as that person.
function captureToken(page) {
  const holder = { token: '' };
  page.on('request', (r) => {
    const auth = r.headers().authorization;
    if (auth && r.url().startsWith(API)) holder.token = auth.replace(/^Bearer /, '');
  });
  return holder;
}

module.exports = { API, MAIL_API, waitForMail, captureToken, PASSWORD, tag, uniqueEmail, syntheticResume, syntheticJob, buildPdf, call, unwrap, seedOpenJob, signUpAndLogIn, logInAfterSignUp };
