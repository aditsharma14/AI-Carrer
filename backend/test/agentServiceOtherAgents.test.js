import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const env = require('../src/config/env');
const aiClient = require('../src/ai/client/aiClient');
const { runAgent, resumeRun } = require('../src/ai/runtime/runtime');
const { createMemoryStore } = require('../src/ai/runtime/memoryStore');
const serviceClient = require('../src/ai/serviceClient');
const { verifyRunToken } = require('../src/ai/agentCallback/runToken');
const { validate } = require('../src/lib/jsonSchema');
const { agent: hiring } = require('../src/ai/agents/hiringAgent');
const { agent: interview } = require('../src/ai/agents/interviewAgent');
const { agent: learning, planAgent: learningPlan } = require('../src/ai/agents/learningAgent');
const REQUEST_SCHEMA = require('../src/ai/contracts/agent.run.request.schema.json');

// ADR 0013 (task E, part a): the hiring, interview and learning agents run their step loop in the AI service like the career coach.
// What is pinned here: what each one sends (only the fields its prompt reads), what stays in Node (the run record, the write, the bindings),
// that a structured reply is checked with the prompt's Zod schema before anything is recorded, and that whatever the service cannot serve
// is finished by the JavaScript loop.
const ctx = { orgId: 'org-1', userId: 'user-1', role: 'seeker' }; // the interview and learning agents are a seeker's
const recruiter = { orgId: 'org-1', userId: 'user-1', role: 'recruiter' }; // the hiring agent is a recruiter's

const PROFILE = { id: 'cand-1', name: 'Asha Verma', email: 'asha.private@example.test', phone: '555-0100', orgId: 'org-C', userId: 'user-C' };
const MATCH = { score: 82, matchedSkills: ['Node.js'], gapSkills: ['Kubernetes'], explanation: 'internal note that must stay in Node' };
const TRANSCRIPT = [{ role: 'assistant', text: 'Tell me about a service you scaled.', id: 'q1' }, { role: 'user', text: 'I moved a monolith to queues.', id: 'a1' }];
const GAPS = [{ skill: 'Kubernetes', priority: 'high', reportId: 'rep-1' }];
const GRADE = { strengths: ['Concrete'], improvements: ['Add tests'], scorePerQuestion: [{ question: 'Tell me about a service you scaled.', score: 70 }] };
const PLAN = { items: [{ title: 'Kubernetes Basics', provider: 'kubernetes.io', skill: 'Kubernetes', url: null }] };

const served = (over = {}) => JSON.parse(JSON.stringify({
  ok: true, status: 'completed', reason: 'answered', degraded: false, reply: 'from the service',
  usage: { steps: 1, toolCalls: 0, tokensIn: 100, tokensOut: 10, activeMs: 20 },
  steps: [{ index: 0, type: 'model', promptVersion: 'x', provider: 'groq', model: 'm', tokensIn: 100, tokensOut: 10, latencyMs: 5, output: { kind: 'reply', preview: 'from the service' } }],
  state: { results: [], calls: [], toolErrors: {}, untrusted: false },
  ...over,
}));

let fetchMock;
let saved;
beforeEach(() => {
  saved = { url: env.aiService.url, secret: env.aiService.secret, agent: env.aiService.flags.agent };
  Object.assign(env.aiService, { url: 'http://ai-service.test', secret: 'other-agents-test-secret' });
  env.aiService.flags.agent = true;
  serviceClient.getClient().breaker.recordSuccess(); // a test that makes the service fail must not leave the shared breaker open for the next one
  vi.spyOn(aiClient, 'providerChain').mockReturnValue(['groq']);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  Object.assign(env.aiService, { url: saved.url, secret: saved.secret });
  env.aiService.flags.agent = saved.agent;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const answers = (...bodies) => bodies.forEach((b) => fetchMock.mockResolvedValueOnce({ status: 200, json: async () => b }));
const sentBody = (n = 0) => JSON.parse(fetchMock.mock.calls[n][1].body);
const start = (agent, input, c = ctx, options = {}) => {
  const store = createMemoryStore();
  return runAgent({ agent, input, ctx: c, options: { store, ...options } }).then((result) => ({ result, store }));
};
const CASES = {
  hiring: () => start(hiring, { candidateProfile: PROFILE, matchResult: MATCH }, { ...recruiter, bindings: { candidateOrgId: 'org-C', resumeId: 'res-9' } }),
  interview: () => start(interview, { targetRole: 'Backend Engineer', transcript: TRANSCRIPT }),
  learning: () => start(learning, { targetRole: 'Backend Engineer', gaps: GAPS }),
};
// A deterministic local answer, so a fallback to the JavaScript loop is visible without a model.
const localModel = () => vi.spyOn(aiClient, 'complete').mockResolvedValue({ reply: null, toolCall: null });

describe('what each agent sends the service', () => {
  it.each([
    ['hiring', { candidateProfile: { name: 'Asha Verma' }, matchResult: { score: 82, matchedSkills: ['Node.js'], gapSkills: ['Kubernetes'] } }],
    ['interview', { targetRole: 'Backend Engineer', transcript: [{ role: 'assistant', text: 'Tell me about a service you scaled.' }, { role: 'user', text: 'I moved a monolith to queues.' }] }],
    ['learning', { targetRole: 'Backend Engineer', gaps: [{ skill: 'Kubernetes', priority: 'high' }] }],
  ])('%s: exactly the fields its prompt reads, validated against the shared contract', async (name, expected) => {
    answers(served({ reply: name === 'interview' ? GRADE : name === 'learning' ? PLAN : 'Strong fit.' }));
    await CASES[name]();
    const body = sentBody();
    expect(body.agent).toBe(name);
    expect(body.input).toEqual(expected);
    expect(validate(REQUEST_SCHEMA, body)).toEqual([]);
    // runId and callbackToken are random/opaque strings; a two-character leak marker such as 'q1' occurs in them by chance (a flake seen in CI), so they are not scanned.
    const { runId: _runId, callbackToken: _token, ...scanned } = body;
    const text = JSON.stringify(scanned);
    for (const leak of ['asha.private', '555-0100', 'org-C', 'user-C', 'internal note', 'rep-1', 'q1', 'a1', 'org-1', 'user-1', 'res-9']) expect(text).not.toContain(leak);
  });

  it('asks for the reply shape only when the prompt has one (interview and learning), never for the text agents', async () => {
    answers(served({ reply: 'Strong fit.' }), served({ reply: GRADE }), served({ reply: PLAN }));
    await CASES.hiring();
    await CASES.interview();
    await CASES.learning();
    expect(sentBody(0).outputSchema).toBeUndefined();
    expect(sentBody(1).outputSchema.required).toEqual(['strengths', 'improvements', 'scorePerQuestion']);
    expect(sentBody(2).outputSchema.required).toEqual(['items']);
  });

  it('a turn that is not the shape the contract asks for stays on the JavaScript loop and costs no call', async () => {
    const model = localModel();
    const { result } = await start(learning, { targetRole: 'Backend Engineer', gaps: [{ skill: 'Kubernetes' }] }); // a gap with no priority
    expect(fetchMock).not.toHaveBeenCalled();
    expect(model).toHaveBeenCalled();
    expect(result.status).toBeDefined();
  });
});

describe('what stays in Node', () => {
  it("the hiring agent's bindings travel in the signed token, not the body; the other agents carry none", async () => {
    answers(served({ reply: 'Strong fit.' }), served({ reply: GRADE }));
    await CASES.hiring();
    await CASES.interview();
    const hiringBody = sentBody(0);
    expect(JSON.stringify(hiringBody)).not.toContain('res-9');
    expect(verifyRunToken(hiringBody.callbackToken)).toMatchObject({ agent: 'hiring', org: 'org-1', usr: 'user-1', bnd: { candidateOrgId: 'org-C', resumeId: 'res-9' } });
    expect(verifyRunToken(sentBody(1).callbackToken).bnd).toBeUndefined();
  });

  it('the learning plan pauses with a description Node builds, and nothing is written', async () => {
    answers(served({ status: 'awaiting_approval', reason: null, reply: undefined, steps: [], pending: { tool: 'saveLearningPlan', args: PLAN }, state: { results: [], calls: ['saveLearningPlan:{}'], toolErrors: {}, untrusted: false } }));
    const { result, store } = await start(learningPlan, { targetRole: 'Backend Engineer', gaps: GAPS, skillGapReportId: 'rep-1' }, ctx, { allowWrites: true });
    expect(result).toMatchObject({ status: 'awaiting_approval', pending: { tool: 'saveLearningPlan', description: 'Save a learning plan with 1 resource: Kubernetes Basics', args: PLAN } });
    const body = sentBody();
    expect(body.agent).toBe('learningPlan');
    expect(body.allowWrites).toBe(true);
    expect(JSON.stringify(body)).not.toContain('rep-1'); // the report the plan belongs to is a server-side binding
    expect(store.runs.get(result.runId).status).toBe('awaiting_approval');
  });

  it('every step the service reports is recorded by Node on the stored run', async () => {
    answers(served({ reply: GRADE }));
    const { result, store } = await CASES.interview();
    expect(store.runs.get(result.runId).steps.map((s) => s.type)).toEqual(['model']);
    expect(result.reply).toEqual(GRADE);
  });
});

describe('a structured reply is checked with the prompt\'s Zod schema before it is used', () => {
  it('a valid reply is returned as Zod parses it (unknown keys dropped)', async () => {
    answers(served({ reply: { ...GRADE, hidden: 'not in the schema' } }));
    const { result } = await CASES.interview();
    expect(result.reply).toEqual(GRADE);
  });

  it.each([
    ['interview', { strengths: 'many' }],
    ['interview', 'just text'],
    ['learning', { items: [{ title: 'x' }] }],
  ])('an invalid %s reply (%j) leaves the run to the JavaScript loop, with nothing of the service recorded', async (name, reply) => {
    answers(served({ reply }));
    const model = localModel();
    const { result, store } = await CASES[name]();
    expect(model).toHaveBeenCalled(); // the JavaScript loop took over from the same starting state
    expect(store.runs.get(result.runId).steps.every((s) => s.provider !== 'groq')).toBe(true);
  });

  it('a text agent\'s reply must be text', async () => {
    answers(served({ reply: { not: 'text' } }));
    const model = localModel();
    await CASES.hiring();
    expect(model).toHaveBeenCalled();
  });
});

describe('what the service cannot serve is finished by the JavaScript loop, for each agent', () => {
  it.each(['hiring', 'interview', 'learning'])('%s: a 500 from the service', async (name) => {
    fetchMock.mockResolvedValue({ status: 500, json: async () => ({}) });
    const model = localModel();
    await CASES[name]();
    expect(model).toHaveBeenCalled();
  });

  it.each(['hiring', 'interview', 'learning'])('%s: the flag off never calls the service', async (name) => {
    env.aiService.flags.agent = false;
    localModel();
    await CASES[name]();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['hiring', 'interview', 'learning'])('%s: a chain that is only the stub never leaves Node', async (name) => {
    aiClient.providerChain.mockReturnValue(['stub']);
    await CASES[name]();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('resuming the learning plan after approval', () => {
  it('sends the same agent and input, with the state and usage Node holds, and the write ran in Node', async () => {
    answers(served({ status: 'awaiting_approval', reason: null, reply: undefined, steps: [], pending: { tool: 'saveLearningPlan', args: PLAN }, state: { results: [], calls: ['saveLearningPlan:{}'], toolErrors: {}, untrusted: false } }));
    const store = createMemoryStore();
    const input = { targetRole: 'Backend Engineer', gaps: GAPS, skillGapReportId: 'rep-1' };
    const result = await runAgent({ agent: learningPlan, input, ctx, options: { store, allowWrites: true } });
    const claimed = store.runs.get(result.runId);
    const learningRepository = require('../src/modules/learning/learning.repository');
    vi.spyOn(learningRepository, 'create').mockResolvedValue({ _id: 'plan-1' });
    answers(served({ reply: PLAN, usage: { steps: 2, toolCalls: 1, tokensIn: 150, tokensOut: 15, activeMs: 5 }, steps: [] }));
    const resumed = await resumeRun({ agent: learningPlan, run: { ...claimed, _id: result.runId }, decision: 'approve', ctx, options: { store } });
    expect(resumed).toMatchObject({ status: 'completed', reply: PLAN });
    const body = sentBody(1);
    expect(body.agent).toBe('learningPlan');
    expect(body.input).toEqual({ targetRole: 'Backend Engineer', gaps: [{ skill: 'Kubernetes', priority: 'high' }] });
    expect(body.resume.state.results[0]).toMatchObject({ tool: 'saveLearningPlan', ok: true });
    expect(learningRepository.create).toHaveBeenCalledTimes(1); // the approved write ran once, in Node
  });
});
