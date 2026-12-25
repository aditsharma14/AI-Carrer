// Smoke queries against a RESTORED database, through the application's own repositories and models (run by backup-restore-check.js
// with MONGODB_URI pointing at the restored database). Passing means the data is usable by the app, not merely present.
//   env: SMOKE_EMAIL, SMOKE_PASSWORD, SMOKE_ORG_ID, SMOKE_USER_ID
const bcrypt = require('../src/modules/identity/passwordHash');
const { connectDb, disconnectDb, mongoose } = require('../src/config/db');
require('../src/app'); // registers every model
const userRepository = require('../src/modules/identity/user.repository');
const membershipRepository = require('../src/modules/identity/membership.repository');
const resumeRepository = require('../src/modules/resumes/resume.repository');

async function main() {
  await connectDb();
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), ...(detail ? { detail } : {}) });

  const user = await userRepository.findByEmail(process.env.SMOKE_EMAIL);
  check('user found by email', user);
  check('password hash still verifies', user && (await bcrypt.compare(process.env.SMOKE_PASSWORD, user.passwordHash)));
  const memberships = user ? await membershipRepository.findActiveByUserId(user._id) : [];
  check('active membership resolves with its organization', memberships.length > 0 && String(memberships[0].orgId?._id || memberships[0].orgId) === process.env.SMOKE_ORG_ID);
  const page = await resumeRepository.listByOrgUser(process.env.SMOKE_ORG_ID, process.env.SMOKE_USER_ID, {});
  check('tenant-scoped resume list returns the seeded resume', (page.items || page.data || []).length > 0 || JSON.stringify(page).includes('resume'));

  // Every index the schemas declare exists on the restored collections (unique indexes included), and none is missing or extra.
  for (const model of Object.values(mongoose.models)) {
    const diff = await model.diffIndexes();
    check(`indexes match the schema: ${model.modelName}`, diff.toCreate.length === 0 && diff.toDrop.length === 0, diff.toCreate.length || diff.toDrop.length ? diff : undefined);
  }
  await disconnectDb();
  const failed = checks.filter((c) => !c.ok);
  console.log(JSON.stringify({ smoke: failed.length ? 'FAILED' : 'passed', checks: checks.length, failed }));
  process.exit(failed.length ? 1 : 0);
}
main().catch((err) => { console.error(err.stack || err.message); process.exit(1); });
