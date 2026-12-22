const { z } = require('zod');
const { redactInjection } = require('../security/injectionGuard');
const { roleHasCapability } = require('../../middleware/rbac.middleware');
const { summarize } = require('./redact');
const { maskForProvider } = require('../privacy/maskAttributes');

// A tool the model may ask for (AGT-01). The model supplies ARGUMENTS only. Who is asking, and
// which tenant, come from the run's context, which trusted server code built: a handler is
// called as handler(args, ctx) and has no way to receive orgId or userId from the model. Unknown
// argument keys are stripped by the input schema (and noted in the trace), so an argument named
// orgId never reaches the handler.
//
//   name         what the model calls it
//   description  what the model reads
//   input/output Zod schemas. Output is validated too, so a handler cannot leak fields it did
//                not declare, and a bad handler result is an error, not data
//   permission   a capability ('candidate:view'); the caller's role must hold it (the RBAC matcher)
//   write        true for a tool that changes data: it never runs without an approval
//   describe     for a write tool, a one-line description of the action shown to the approver
//   handler      async (args, ctx) => result
/**
 * @param {Record<string, any>} spec
 */
function defineTool(spec) {
  /** @type {Record<string, any>} */
  const tool = {
    timeoutMs: undefined,
    write: false,
    input: z.object({}),
    ...spec,
  };
  for (const key of ['name', 'description', 'output', 'permission', 'handler']) {
    if (!tool[key]) throw new Error(`defineTool: '${key}' is required (${spec.name || 'unnamed'})`);
  }
  if (tool.write && typeof tool.describe !== 'function') throw new Error(`defineTool: write tool '${tool.name}' needs describe(args)`);
  return Object.freeze(tool);
}

// What the provider is shown for a tool.
/**
 * @param {any} tool
 */
function toolForModel(tool) {
  const parameters = z.toJSONSchema(tool.input);
  delete parameters.$schema;
  return { name: tool.name, description: tool.description, parameters };
}

class ToolError extends Error {
  /**
   * @param {string} code
   * @param {string | undefined} message
   * @param {undefined} [details]
   */
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const withTimeout = (/** @type {Promise<any>} */ promise, /** @type {number | undefined} */ ms, /** @type {{ (): ToolError; (): any; }} */ onTimeout) => {
  /**
   * @type {string | number | NodeJS.Timeout | undefined}
   */
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// Outputs larger than this are replaced by a marker: a tool is a lookup, not a way to flood the prompt.
const MAX_OUTPUT_CHARS = 8000;

/**
 * @param {{ [s: string]: any; } | ArrayLike<any>} value
 * @param {{ (text: any): string; (arg0: string): any; }} fn
 * @returns {any}
 */
function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, fn));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  return value;
}

// Tool OUTPUT is untrusted data: it comes from stored user content (a resume, a transcript). Every
// string in it goes through the injection scanner before the model sees it; the prompts then wrap
// it as a data block. Returns the cleaned value and what was found.
/**
 * @param {any} value
 */
function sanitizeOutput(value) {
  const rules = new Set();
  let redactions = 0;
  const cleaned = mapStrings(value, (/** @type {any} */ text) => {
    const result = redactInjection(text);
    result.rules.forEach((rule) => rules.add(rule));
    redactions += result.redactions;
    return maskForProvider(result.text); // a tool result never needs a phone number or an address (audit M5)
  });
  return { value: cleaned, suspicious: redactions > 0, rules: [...rules].sort(), redactions };
}

// Runs ONE requested call. Never throws: every failure is a structured result the model can read,
// with a short code and a safe message (no stack, no internal error text, nothing from another
// tenant). `check` is the policy the loop applies before this is called.
//   returns { ok: true, data, trace }  or  { ok: false, error: { code, message }, trace }
/**
 * @param {{ name: any; input: { safeParse: (arg0: any) => any; }; handler: (arg0: any, arg1: any) => any; timeoutMs: any; output: { safeParse: (arg0: any) => any; }; }} tool
 * @param {{}} rawArgs
 * @param {any} ctx
 * @param {{ timeoutMs: any, retries: any }} param3
 * @returns {Promise<any>}
 */
async function executeTool(tool, rawArgs, ctx, { timeoutMs, retries }) {
  const started = Date.now();
  /** @type {Record<string, any>} */
  const trace = { tool: tool.name, args: summarize(rawArgs), attempts: 0 };
  const fail = (/** @type {string} */ code, /** @type {string} */ message, extra = {}) => ({ ok: false, error: { code, message }, trace: { ...trace, outcome: 'error', errorCode: code, latencyMs: Date.now() - started, ...extra } });

  const parsed = tool.input.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((/** @type {{ path: any[]; message: any; }} */ i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    return fail('invalid_arguments', `The arguments did not match the tool's input: ${issues.join('; ')}`);
  }
  const args = parsed.data;
  if (rawArgs && typeof rawArgs === 'object') {
    const stripped = Object.keys(rawArgs).filter((key) => !(key in args));
    if (stripped.length) trace.strippedArgs = stripped;
  }
  trace.validatedArgs = args;

  let lastCode = 'tool_failed';
  for (let attempt = 1; attempt <= 1 + retries; attempt++) {
    trace.attempts = attempt;
    try {
      const result = await withTimeout(Promise.resolve(tool.handler(args, ctx)), tool.timeoutMs || timeoutMs, () => new ToolError('timeout', 'timed out'));
      // Mongoose documents and ObjectIds become plain JSON before validation, so the schema sees data.
      const checked = tool.output.safeParse(result === undefined ? null : JSON.parse(JSON.stringify(result)));
      if (!checked.success) return fail('invalid_output', 'The tool returned data in an unexpected shape.');
      const clean = sanitizeOutput(checked.data);
      let data = clean.value;
      if (JSON.stringify(data).length > MAX_OUTPUT_CHARS) data = { truncated: true, text: JSON.stringify(data).slice(0, MAX_OUTPUT_CHARS) };
      return {
        ok: true,
        data,
        trace: { ...trace, outcome: 'ok', latencyMs: Date.now() - started, resultSummary: summarize(data), flagged: clean.suspicious, flagRules: clean.rules },
      };
    } catch (err) {
      lastCode = /** @type {any} */ (err).code === 'timeout' ? 'timeout' : 'tool_failed';
    }
  }
  return fail(lastCode, lastCode === 'timeout' ? 'The tool timed out.' : 'The tool failed.');
}

const permitted = (/** @type {any} */ role, /** @type {any} */ tool) => roleHasCapability(role, tool.permission);

module.exports = { defineTool, toolForModel, executeTool, sanitizeOutput, permitted, ToolError, MAX_OUTPUT_CHARS };
