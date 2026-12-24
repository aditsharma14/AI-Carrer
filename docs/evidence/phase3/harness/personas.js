const fs = require('fs');
const { launch, dump, BASE, PASSWORD, tag } = require('./lib');
const MAIL = 'http://localhost:8125/api/v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function mailTo(addr, subj) {
  const end = Date.now() + 40000;
  while (Date.now() < end) {
    const list = await (await fetch(`${MAIL}/messages?limit=200`)).json();
    const m = (list.messages || []).find((x) => (x.To || []).some((t) => t.Address === addr) && String(x.Subject).includes(subj));
    if (m) { const full = await (await fetch(`${MAIL}/message/${m.ID}`)).json(); return full; }
    await sleep(1000);
  }
  throw new Error('no mail to ' + addr);
}
module.exports = { mailTo, sleep };
if (require.main === module) (async () => {
  const out = {};
  const run = tag();
  // ---- admin
  const a = await launch({ label: 'p-admin' });
  const adminEmail = `ada-${run}@p2.example.com`;
  await a.page.goto(BASE + '/signup');
  await a.page.getByRole('button', { name: "I'm hiring" }).click();
  await a.page.getByLabel('Full name').fill('Ada Admin');
  await a.page.getByLabel('Email').fill(adminEmail);
  await a.page.getByLabel('Company name').fill('Walk Org ' + run);
  await a.page.getByLabel('Password').fill(PASSWORD);
  await a.page.getByRole('button', { name: 'Create account' }).click();
  await a.page.waitForURL(/\/app/); await a.page.waitForLoadState('networkidle');
  await a.context.storageState({ path: 'st-admin.json' });
  out.admin = { email: adminEmail, name: 'Ada Admin' };
  // ---- invite three roles through the Team page
  await a.page.goto(BASE + '/app/team'); await a.page.waitForLoadState('networkidle');
  for (const [role, name] of [['recruiter', 'Rae Recruiter'], ['hiring_manager', 'Hugo Manager'], ['recruiter2', 'Ines Interviewer']]) {
    const email = `${role.replace('_', '')}-${run}@p2.example.com`;
    const inviteInput = a.page.locator('input[name=email]');
    await inviteInput.fill(email);
    await a.page.locator('select').first().selectOption(role.replace('2',''));
    await a.page.getByRole('button', { name: 'Send invite' }).click();
    await a.page.waitForTimeout(1200);
    await a.shot(`invite-${role}`);
    console.log(role, 'toast/body:', (await a.page.locator('[role=status],[role=alert]').allInnerTexts()).join(' | '));
    const mail = await mailTo(email, '');
    const link = /https?:\/\/\S+#invite=\S+/.exec(mail.Text)?.[0];
    console.log(role, 'mail subject:', mail.Subject, '| link:', link ? link.replace(/#invite=.*/, '#invite=…') : 'NONE');
    const p = await launch({ label: `p-${role}` });
    await p.page.goto(link.replace(/^https?:\/\/[^/]+/, BASE)); await p.page.waitForLoadState('networkidle');
    console.log(role, 'signup-link page:', JSON.stringify(await dump(p.page)));
    await p.shot('1-link');
    console.log(role, 'banner:', (await p.page.locator('form').innerText()).replace(/\s+/g, ' ').slice(0, 220), '| email field:', await p.page.getByLabel('Email').inputValue(), '| workspace/role fields:', await p.page.getByLabel(/workspace|company name/i).count(), await p.page.getByRole('button', { name: /I'm hiring/ }).count());
    await p.page.getByLabel('Full name').fill(name);
    if (await p.page.getByLabel('Password').count()) await p.page.getByLabel('Password').fill(PASSWORD);
    await p.shot('2-filled');
    await p.page.getByRole('button', { name: /create account|join|sign up/i }).click();
    await p.page.waitForURL(/\/app/, { timeout: 20000 }); await p.page.waitForLoadState('networkidle');
    await p.shot('3-landed');
    console.log(role, 'landed:', JSON.stringify(await dump(p.page)).slice(0, 700));
    await p.context.storageState({ path: `st-${role}.json` });
    out[role] = { email, name };
    console.log(role, p.log.join(' | '));
    await p.close();
  }
  // ---- seeker
  const k = await launch({ label: 'p-seeker' });
  const seekerEmail = `sam-${run}@p2.example.com`;
  await k.page.goto(BASE + '/signup');
  await k.page.getByLabel('Full name').fill('Sam Seeker');
  await k.page.getByLabel('Email').fill(seekerEmail);
  await k.page.getByLabel('Password').fill(PASSWORD);
  console.log('seeker form fields:', JSON.stringify((await dump(k.page)).fields));
  await k.shot('1-filled');
  await k.page.getByRole('button', { name: 'Create account' }).click();
  await k.page.waitForURL(/\/app/); await k.page.waitForLoadState('networkidle');
  await k.shot('2-landed');
  console.log('seeker landed:', JSON.stringify(await dump(k.page)).slice(0, 900));
  await k.context.storageState({ path: 'st-seeker.json' });
  out.seeker = { email: seekerEmail, name: 'Sam Seeker' };
  fs.writeFileSync('personas.json', JSON.stringify(out, null, 1));
  console.log('admin log:', a.log.join(' | '), '| seeker log:', k.log.join(' | '));
  await a.close(); await k.close();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
