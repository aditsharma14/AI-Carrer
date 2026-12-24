const fs = require('fs');
const { launch, dump, BASE, PASSWORD } = require('./lib');
(async () => {
  const k = await launch({ label: 'p-seeker' });
  const email = `sam-0b15dc@p2.example.com`;
  await k.page.goto(BASE + '/signup');
  await k.page.getByLabel('Full name').fill('Sam Seeker');
  await k.page.getByLabel('Email').fill(email);
  await k.page.getByLabel('Password').fill(PASSWORD);
  await k.page.getByRole('button', { name: 'Create account' }).click();
  await k.page.waitForTimeout(1500);
  await k.shot('1b-submit-without-workspace');
  console.log('error text:', (await k.page.locator('form').innerText()).replace(/\n+/g, ' / '));
  await k.page.getByLabel(/workspace/i).fill('Sam space');
  await k.page.getByRole('button', { name: 'Create account' }).click();
  await k.page.waitForURL(/\/app/); await k.page.waitForLoadState('networkidle');
  await k.shot('2-landed');
  console.log(JSON.stringify(await dump(k.page)).slice(0, 1200));
  await k.context.storageState({ path: 'st-seeker.json' });
  fs.writeFileSync('personas.json', JSON.stringify({
    admin: { email: 'ada-0b15dc@p2.example.com', name: 'Ada Admin' }, recruiter: { email: 'recruiter-0b15dc@p2.example.com', name: 'Rae Recruiter' },
    hiring_manager: { email: 'hiringmanager-0b15dc@p2.example.com', name: 'Hugo Manager' }, interviewer: { email: 'interviewer-0b15dc@p2.example.com', name: 'Ines Interviewer' },
    seeker: { email, name: 'Sam Seeker' } }, null, 1));
  console.log(k.log.join(' | '));
  await k.close();
})();
