// Setup for the Phase 3 re-walk: one open job made by the administrator, a parsed resume for the seeker, one application.
const fs = require('fs');
const { launch, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const { buildPdf, syntheticResume } = require('C:/MyCode/AI-Carrer/e2e/tests/support.js');
(async () => {
  const a = await launch({ label: 'setup-admin' }); await loginAs(a, 'admin');
  await a.page.goto(BASE + '/app/jobs/new'); await settle(a.page, 600);
  await a.page.getByLabel('Job title').fill('Backend Engineer (Node.js)'); await a.page.getByLabel('Location').fill('Remote');
  await a.page.getByLabel('Description').fill('We need a backend engineer with node.js, mongodb, express and react experience to build and run our APIs.');
  await a.page.getByRole('button', { name: 'Publish' }).click(); await settle(a.page, 1500);
  const jobId = a.page.url().split('/').pop(); console.log('job', a.page.url());
  const s = await launch({ label: 'setup-seeker' }); await loginAs(s, 'seeker');
  const r = syntheticResume(); fs.writeFileSync('resume.pdf', buildPdf(r.text));
  await s.page.goto(BASE + '/app/resumes'); await settle(s.page, 600);
  await s.page.locator('input[type=file]').setInputFiles('resume.pdf'); await s.page.waitForTimeout(9000);
  await s.page.reload(); await settle(s.page, 800); console.log('resumes:', (await s.page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200));
  await s.page.goto(BASE + '/app/job-matching'); await settle(s.page, 1500);
  console.log('matching:', (await s.page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  await s.page.getByText('Backend Engineer (Node.js)').first().click(); await settle(s.page, 800);
  await s.page.getByRole('button', { name: 'Apply' }).click(); await settle(s.page, 1200);
  console.log('apply toasts:', (await s.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  fs.writeFileSync('job.json', JSON.stringify({ jobId }));
  await a.close(); await s.close();
})();
