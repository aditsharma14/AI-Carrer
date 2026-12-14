// node scripts/replay-failed.js --org <orgId> [--type <aiJobType>] [--limit 20] [--apply]
// Lists (dry run, the default) or re-queues (--apply) one organization's final-failed AI jobs. See src/queue/replay.js.
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const mongoose = require('mongoose');
const env = require('../src/config/env');
const logger = require('../src/config/logger');
const repository = require('../src/modules/aiJobs/aiJob.repository');
const { queues, AI_JOB_ROUTES, addBounded, bullJobId } = require('../src/queue/queues');
const { createReplay } = require('../src/queue/replay');

(async () => {
  const orgId = arg('org');
  if (!orgId) { console.error('usage: node scripts/replay-failed.js --org <orgId> [--type T] [--limit N] [--apply]'); process.exit(2); }
  await mongoose.connect(env.mongoUri);
  const replay = createReplay({ repository, queues, routes: AI_JOB_ROUTES, addBounded, bullJobId, markFailed: repository.markFailed, logger });
  const summary = await replay({ orgId, type: arg('type'), limit: arg('limit'), apply: process.argv.includes('--apply') });
  console.log(JSON.stringify(summary, null, 2));
  if (summary.dryRun && summary.found) console.log('dry run: nothing changed; add --apply to replay these');
  await mongoose.disconnect();
  process.exit(summary.failed ? 1 : 0);
})().catch((e) => { console.error(`replay failed: ${e.message}`); process.exit(1); });
