// What Node sends the Python AI service for a chat completion (contract: ai_service/contracts/llm.complete.*).
// The output schema is the prompt's Zod schema as JSON Schema; the service tightens it for constrained decoding and validates
// the model's JSON against it, and Node re-validates the answer with Zod, which stays the authority.
const { z } = require('zod');
const { getSchema, isStructured } = require('../schemas');

const REAL_PROVIDERS = new Set(['groq', 'huggingface', 'ollama']);

function outputJsonSchema(promptVersion) {
  const json = z.toJSONSchema(getSchema(promptVersion));
  delete json.$schema;
  return json;
}

// The leading run of real providers in the chain. The stub needs a JavaScript mock() and cannot go to Python, so a chain
// is served by the service only up to the first stub; anything after (or a chain that starts with it) stays in Node.
function serviceChain(chain) {
  const out = [];
  for (const name of chain) {
    if (!REAL_PROVIDERS.has(name)) break;
    out.push(name);
  }
  return out;
}

function buildRequest({ promptVersion, messages, tools = [], agent = false }, chain) {
  const structured = isStructured(promptVersion);
  return {
    promptVersion,
    messages: messages.map((m) => ({ role: String(m.role), content: String(m.content ?? '') })),
    chain,
    ...(structured ? { structured: true, schema: outputJsonSchema(promptVersion) } : {}),
    ...(tools.length
      ? { tools: tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description } : {}), ...(t.parameters ? { parameters: t.parameters } : {}) })) }
      : {}),
    ...(agent ? { agent: true } : {}),
  };
}

const buildResumeRequest = (text, chain) => ({ text, chain });

// One career-coach turn: the service builds the careerCoach.v2 prompt from these fields (it owns the prompt text and the data-block defense).
function buildCoachRequest(turn, tools, chain) {
  return {
    message: String(turn.message),
    ...(turn.history?.length ? { history: turn.history.map((m) => ({ role: String(m.role), text: String(m.text ?? '') })) } : {}),
    ...(turn.retrievedContext?.length ? { retrievedContext: turn.retrievedContext.map((c) => ({ text: String(c.text ?? '') })) } : {}),
    ...(turn.toolResult !== undefined && turn.toolResult !== null ? { toolResult: turn.toolResult } : {}),
    ...(turn.earlierSummary !== undefined && turn.earlierSummary !== null ? { earlierSummary: turn.earlierSummary } : {}),
    ...(tools.length
      ? { tools: tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description } : {}), ...(t.parameters ? { parameters: t.parameters } : {}) })) }
      : {}),
    chain,
  };
}

module.exports = { outputJsonSchema, serviceChain, buildRequest, buildResumeRequest, buildCoachRequest, REAL_PROVIDERS };
