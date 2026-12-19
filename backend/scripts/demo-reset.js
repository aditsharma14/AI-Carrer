#!/usr/bin/env node
// Seeds (or, with --reset, erases and re-seeds) the public demo accounts. Needs DEMO_MODE=true and DEMO_PASSWORD in the environment.
//   node scripts/demo-reset.js            seed what is missing
//   node scripts/demo-reset.js --reset    erase the demo accounts through account erasure, then seed fresh ones
const { connectDb, disconnectDb } = require('../src/config/db');
const demo = require('../src/modules/demo/demo.service');

(async () => {
  if (!demo.isEnabled()) {
    console.error('DEMO_MODE is not true: nothing to do. Set DEMO_MODE=true and DEMO_PASSWORD (12+ characters).');
    process.exit(1);
  }
  await connectDb();
  const result = process.argv.includes('--reset') ? await demo.reset() : { seeded: await demo.seed() };
  console.log(JSON.stringify(result));
  await disconnectDb();
  process.exit(0);
})().catch((err) => {
  console.error(`demo script failed: ${err.message}`);
  process.exit(1);
});
