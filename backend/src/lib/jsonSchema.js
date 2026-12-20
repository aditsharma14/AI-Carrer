// A small JSON Schema validator for the subset the AI service contracts use: type (a name or a list), required,
// properties, additionalProperties: false, items, enum, const, minLength, maxLength, minItems, maxItems, minimum, maximum, and for the
// agent contract $ref (to #/$defs/... in the same document), allOf and if/then.
// No dependency on purpose: the contracts are ours and deliberately simple, and a response from another process
// is checked on every call. Returns a list of { path, message }; empty means valid. Values are never echoed in the
// messages, because a value can be resume text.
const typeOf = (/** @type {unknown} */ v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (/** @type {unknown} */ v, /** @type {string} */ t) => (t === 'number' ? typeof v === 'number' : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t);

/**
 * @param {{ $ref: string; }} schema
 * @param {{ $defs: { [x: string]: any; }; }} root
 */
function resolve(schema, root) {
  if (!schema.$ref) return schema;
  const m = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(schema.$ref);
  const target = m && root.$defs && root.$defs[m[1]];
  if (!target) throw new Error('unsupported $ref in a contract'); // a contract bug, caught by the contract tests, never a runtime input
  return target;
}

/**
 * @param {any} rawSchema
 * @param {number | any[]} value
 */
function validate(rawSchema, value, at = '$', root = rawSchema) {
  /**
   * @type {{ path: string; message: any; }[]}
   */
  const errors = [];
  const add = (/** @type {string} */ message) => errors.push({ path: at, message });
  const schema = resolve(rawSchema, root);

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((/** @type {any} */ t) => isType(value, t))) {
      add(`expected ${types.join(' or ')}, got ${typeOf(value)}`);
      return errors;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) add('not one of the allowed values');
  if ('const' in schema && schema.const !== value) add('not the allowed value');
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && /** @type {any} */ (value).length < schema.minLength) add(`shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && /** @type {any} */ (value).length > schema.maxLength) add(`longer than ${schema.maxLength}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) add(`below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) add(`above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) add(`fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) add(`more than ${schema.maxItems} items`);
    if (schema.items) value.forEach((item, i) => errors.push(...validate(schema.items, item, `${at}[${i}]`, root)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) if (!(key in value)) errors.push({ path: `${at}.${key}`, message: 'required' });
    const props = schema.properties || {};
    for (const [key, sub] of Object.entries(props)) if (key in value) errors.push(...validate(sub, value[key], `${at}.${key}`, root));
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) if (!(key in props)) errors.push({ path: `${at}.${key}`, message: 'unexpected field' });
    }
  }
  for (const part of schema.allOf || []) errors.push(...validate(part, value, at, root));
  if (schema.if && validate(schema.if, value, at, root).length === 0 && schema.then) errors.push(...validate(schema.then, value, at, root));
  return errors;
}

module.exports = { validate };
