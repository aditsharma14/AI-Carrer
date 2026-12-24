const fs = require('fs');
const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const E2E = 'C:/MyCode/AI-Carrer/e2e/tests/support.js';
(async () => {
  const s = await launch({ label: 'seeker-j2' }); const { page } = s;
  await loginAs(s, 'seeker');
  await page.goto(BASE + '/app/job-matching'); await settle(page, 800);
  await page.getByPlaceholder(/Search by title/).fill('Backend'); await settle(page, 1500); await s.shot('1-search-backend');
  console.log('search Backend:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 400));
  // upload resume (PDF built like the e2e suite does)
  const { buildPdf } = require(E2E); 
  const data = JSON.parse(fs.readFileSync('C:/MyCode/AI-Carrer/backend/eval/data/resumes.json', 'utf8')).find((r) => r.id === 'r001');
  const txt = typeof data.text === 'string' ? data.text : JSON.stringify(data).slice(0, 2000);
  fs.writeFileSync('resume.pdf', buildPdf ? buildPdf(txt) : Buffer.from(''));
  await page.goto(BASE + '/app/resumes'); await settle(page);
  await page.locator('input[type=file]').setInputFiles('resume.pdf'); await settle(page, 2500); await s.shot('2-after-upload');
  console.log('after upload:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 400));
  await page.waitForTimeout(6000); await page.reload(); await settle(page, 1000); await s.shot('3-resume-list');
  console.log('list:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 400));
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n'));
  await s.close();
})();
