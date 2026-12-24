const { launch, dump, BASE, PASSWORD } = require('./lib');
const P = require('./personas.json');
async function loginAs(s, who, { switchOrg = true } = {}) {
  const { page } = s;
  await page.goto(BASE + '/login'); await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(P[who].email); await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /log in/i }).click();
  await page.waitForURL(/\/app/); await page.waitForLoadState('networkidle'); await page.waitForTimeout(400);
  if (switchOrg && who !== 'seeker' && who !== 'admin') { await page.locator('header button:visible').first().click(); await page.getByText(/Walk Org/).first().click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(800); }
}
const settle = async (page, ms = 600) => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(ms); };
module.exports = { loginAs, settle, P };
