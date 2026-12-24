const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const T = (p) => p.locator('main').innerText().then((t) => t.replace(/\s+/g, ' ').slice(0, 420));
(async () => {
  const s = await launch({ label: 'seeker-ai' }); const { page } = s;
  await loginAs(s, 'seeker');
  // ATS score / AI review on the resume
  await page.goto(BASE + '/app/resumes'); await settle(page, 800); await page.getByText('resume.pdf').first().click(); await settle(page, 1000);
  await page.getByRole('button', { name: 'ATS Score' }).click(); await settle(page, 800);
  console.log('ATS tab:', await T(page), JSON.stringify((await dump(page)).buttons.slice(4)));
  const run = page.getByRole('button', { name: /run|score|analy|check|get/i }).first(); if (await run.count()) { await run.click(); await page.waitForTimeout(4500); await s.shot('1-ats'); console.log('ATS after run:', await T(page)); }
  await page.getByRole('button', { name: 'AI Review' }).click(); await settle(page, 600);
  const rev = page.getByRole('button', { name: /review|run|analy|get/i }).first(); if (await rev.count()) { await rev.click(); await page.waitForTimeout(4500); await s.shot('2-review'); console.log('AI Review after run:', await T(page)); }
  // skill gap
  await page.goto(BASE + '/app/skill-gap'); await settle(page, 700); await page.getByPlaceholder(/Target role/).fill('Senior Frontend Engineer');
  await page.getByRole('button', { name: /analy|run|find|get/i }).first().click(); await page.waitForTimeout(4500); await s.shot('3-skillgap'); console.log('skill gap:', await T(page));
  await page.goto(BASE + '/app/learning'); await settle(page, 700); await page.getByRole('button', { name: /recommend/i }).first().click(); await page.waitForTimeout(4500); await s.shot('4-learning'); console.log('learning:', await T(page));
  await page.goto(BASE + '/app/career-roadmap'); await settle(page, 700); console.log('roadmap:', await T(page), JSON.stringify((await dump(page)).buttons.slice(4)), JSON.stringify((await dump(page)).fields));
  // coach
  await page.goto(BASE + '/app/coach'); await settle(page, 700); console.log('coach:', await T(page), JSON.stringify((await dump(page)).fields));
  const box = page.getByRole('textbox').first(); await box.fill('How do I prepare for a backend interview?'); await page.keyboard.press('Enter'); await page.waitForTimeout(5000); await s.shot('5-coach'); console.log('coach reply:', await T(page));
  // mock interview
  await page.goto(BASE + '/app/interview/mock'); await settle(page, 700); await page.getByPlaceholder(/Target role/).fill('Product Manager'); await page.getByRole('button', { name: /start/i }).first().click(); await page.waitForTimeout(4000); await s.shot('6-mock');
  console.log('mock start: url', page.url(), await T(page));
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n').slice(0, 600));
  await s.close();
})();
