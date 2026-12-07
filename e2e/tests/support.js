// Helpers shared by the specs. Everything is synthetic: names, addresses and resumes come from backend/eval/data or are made up here.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const API = process.env.E2E_API_URL || 'http://localhost:4000/api/v1';
const PASSWORD = 'Correct-Horse-Battery-9';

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

// Wait for the dashboard layout's page transition to finish. The layout keys its content by pathname inside AnimatePresence
// (mode="wait"): while the old page leaves, the new page is already on screen inside the leaving wrapper, and when the animation
// ends a second copy of it mounts and the first is dropped. Text typed and sent in that window is lost with its state (found on
// 2026-12-07: the chat reply arrived, and the conversation vanished). A person cannot act that fast; a test can.
async function settled(page) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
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

// A hiring account made through the API, with one OPEN job taken from the synthetic set. The product has no screen that opens a draft
// (the job form always saves a draft), so a spec that needs an open job opens it here.
async function seedOpenJob(request, titleSuffix) {
  const job = syntheticJob();
  const email = uniqueEmail('recruiter-seed');
  const signup = unwrap(await call(request, 'POST', '/auth/signup', { data: { name: 'Seed Recruiter', email, password: PASSWORD, organizationName: `Seed Org ${tag()}`, role: 'org_admin' } }));
  const title = `${job.title} ${titleSuffix}`;
  const created = unwrap(await call(request, 'POST', '/jobs', { token: signup.accessToken, data: { title, description: job.description, status: 'open' } }));
  return { title, id: created.id, token: signup.accessToken };
}

module.exports = { settled, API, PASSWORD, tag, uniqueEmail, syntheticResume, syntheticJob, buildPdf, call, unwrap, seedOpenJob };
