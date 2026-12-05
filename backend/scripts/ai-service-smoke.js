#!/usr/bin/env node
// Smoke check for the Node <-> AI service boundary, used by the compose smoke job. It calls the pilot capability
// through the real client with a JavaScript fallback and prints which path answered:
//   node scripts/ai-service-smoke.js up     expects the SERVICE to answer
//   node scripts/ai-service-smoke.js down   expects the FALLBACK to answer (the service is stopped)
// Env: AI_SERVICE_URL, AI_SERVICE_SECRET. Exits 0 only when the expectation holds and the result is correct.
process.env.MONGODB_URI ||= 'mongodb://ai-service-smoke.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'smoke';
process.env.JWT_REFRESH_SECRET ||= 'smoke';
process.env.LOG_LEVEL ||= 'error';

const assert = require('node:assert');
const { getClient } = require('../src/ai/serviceClient');
const { diffSkills } = require('../src/ai/services/jobMatcher.service');

function isEqual(a, b) {
  try {
    assert.deepStrictEqual(a, b); // key order is irrelevant (the service sorts keys)
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const expected = process.argv[2] === 'down' ? 'fallback' : 'service';
  const payload = { resumeSkills: ['Node.js', 'react'], jobSkills: ['NodeJS', 'React', 'Docker'] };
  const out = await getClient().run('match.skills', { enabled: true, payload, requestId: 'smoke-1', fallback: async () => diffSkills(payload.resumeSkills, payload.jobSkills) });
  const correct = isEqual(out.result, { matchedSkills: ['NodeJS', 'React'], gapSkills: ['Docker'] });
  console.log(JSON.stringify({ expected, source: out.source, correct }));
  process.exit(out.source === expected && correct ? 0 : 1);
}

main().catch((err) => {
  console.error(`ai-service-smoke: ${err.message}`);
  process.exit(1);
});
