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
const { buildRequest, buildResumeRequest, buildCoachRequest } = require('../src/ai/client/llmWire');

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

  // The provider chain through the same boundary. The compose service has no provider key, so with the service UP the answer is
  // "ok: false, auth" (the endpoint, the signature and the contract all worked and no provider was called); with it DOWN the call fails.
  let llm;
  try {
    const res = await getClient().invoke('llm.complete', buildRequest({ promptVersion: 'free.text.v1', messages: [{ role: 'user', content: 'hello' }] }, ['groq']), { requestId: 'smoke-2' });
    llm = res.ok === false && res.error.code === 'auth' ? 'service' : `unexpected:${JSON.stringify(res)}`;
  } catch (err) {
    llm = err.name === 'AiServiceError' ? 'fallback' : `error:${err.message}`;
  }
  console.log(JSON.stringify({ capability: 'llm.complete', expected, source: llm }));

  // Parse and coach: the same shape of check (endpoint, signature and contract work; no provider key, so "auth" with the service up).
  const probe = async (capability, request, requestId) => {
    try {
      const res = await getClient().invoke(capability, request, { requestId });
      return res.ok === false && res.error.code === 'auth' ? 'service' : `unexpected:${JSON.stringify(res)}`;
    } catch (err) {
      return err.name === 'AiServiceError' ? 'fallback' : `error:${err.message}`;
    }
  };
  const resume = await probe('resume.structure', buildResumeRequest('Node.js developer.', ['groq']), 'smoke-3');
  console.log(JSON.stringify({ capability: 'resume.structure', expected, source: resume }));
  const coach = await probe('coach.complete', buildCoachRequest({ kind: 'careerCoach', message: 'hello', history: [], retrievedContext: [], toolResult: null, earlierSummary: null }, [], ['groq']), 'smoke-4');
  console.log(JSON.stringify({ capability: 'coach.complete', expected, source: coach }));
  // The agent loop: with the service UP and its call-back address configured (compose sets AI_NODE_CALLBACK_URL), the loop starts and its
  // first model call is refused for lack of a key, so "auth"; no tool call-back is made. With it DOWN the call fails and Node's own loop runs.
  const agentRequest = {
    agent: 'careerCoach',
    input: { message: 'hello' },
    tools: [],
    budget: { maxSteps: 2, maxTotalTokens: 1000, maxWallMs: 10000, maxToolCallsPerStep: 1, maxToolErrors: 1 },
    chain: ['groq'],
    runId: 'smoke-run',
    callbackToken: 'smoke-token',
  };
  const agent = await probe('agent.run', agentRequest, 'smoke-5');
  console.log(JSON.stringify({ capability: 'agent.run', expected, source: agent }));
  process.exit(out.source === expected && correct && llm === expected && resume === expected && coach === expected && agent === expected ? 0 : 1);
}

main().catch((err) => {
  console.error(`ai-service-smoke: ${err.message}`);
  process.exit(1);
});
