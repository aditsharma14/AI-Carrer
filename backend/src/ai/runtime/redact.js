// What may be written to an AgentRun trace (AGT-01). Traces are for debugging and replay, so they
// keep the shape of every call but never a credential: values under secret-looking keys are
// masked, and token-shaped strings are masked wherever they appear.
// Token COUNTS (tokensIn) are not secrets; a token that authenticates is.
const SECRET_KEY = /(pass(word)?|secret|authorization|api[-_]?key|cookie|credential|(access|refresh|auth|bearer|session|id)[-_]?token|^token$)/i;
const SECRET_VALUE = /\b(Bearer\s+[A-Za-z0-9._~+/=-]{8,}|sk-[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9]{12,}|hf_[A-Za-z0-9]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,})/g;
const MASK = '[redacted]';
const MAX_DEPTH = 6;

/**
 * @param {{ [s: string]: any; } | ArrayLike<any> | null | undefined} value
 * @param {number} [depth]
 * @returns {any}
 */
function redactSecrets(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.replace(SECRET_VALUE, MASK);
  if (typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item, depth + 1));
  if (value instanceof Date) return value;
  /** @type {Record<string, any>} */
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    // defineProperty, not out[key] =: a parsed-JSON key named __proto__ must stay data, never set the copy's prototype.
    Object.defineProperty(out, key, { value: SECRET_KEY.test(key) ? MASK : redactSecrets(item, depth + 1), enumerable: true, writable: true, configurable: true });
  }
  return out;
}

// A short, redacted, single-string view of any value, for a trace line.
/**
 * @param {any} value
 */
function summarize(value, max = 400) {
  let text;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(redactSecrets(value));
  } catch {
    text = String(value);
  }
  text = text ?? '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

module.exports = { redactSecrets, summarize, MASK };
