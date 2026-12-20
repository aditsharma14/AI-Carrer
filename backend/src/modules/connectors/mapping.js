// Schema mapping and row validation for imports. A mapping says, for each TARGET field, which SOURCE column feeds it and how to
// convert it. Nothing here writes anywhere: it turns source rows into target records plus a report of what is wrong.
//   mapping = { target: { source: 'Job Title', required: true, transform: 'trim'|'lower'|'int'|'bool'|'list'|'enum', values: [...] , max: 120 } }
const TRANSFORMS = {
  trim: (/** @type {any} */ v) => String(v).trim(),
  lower: (/** @type {any} */ v) => String(v).trim().toLowerCase(),
  int: (/** @type {any} */ v) => { const n = Number(String(v).trim()); if (!Number.isInteger(n)) throw new Error('not a whole number'); return n; },
  bool: (/** @type {any} */ v) => { const s = String(v).trim().toLowerCase(); if (['true', 'yes', '1'].includes(s)) return true; if (['false', 'no', '0'].includes(s)) return false; throw new Error('not yes/no'); },
  list: (/** @type {any} */ v) => String(v).split(/[;|]/).map((s) => s.trim()).filter(Boolean),
  enum: (/** @type {any} */ v, /** @type {{ values: string[]; }} */ spec) => { const s = String(v).trim().toLowerCase().replace(/[\s-]+/g, '_'); if (!spec.values.includes(s)) throw new Error(`must be one of ${spec.values.join(', ')}`); return s; },
};

// Source columns the mapping needs that the file does not have: reported once, before any row.
/**
 * @param {Iterable<any> | null | undefined} header
 * @param {{ [s: string]: any; } | ArrayLike<any>} mapping
 */
function missingColumns(header, mapping) {
  const have = new Set(header);
  return [...new Set(Object.values(mapping).map((s) => s.source))].filter((c) => !have.has(c));
}

/**
 * @param {{ [x: string]: any; }} values
 * @param {ArrayLike<any> | { [s: string]: any; }} mapping
 */
function mapRow(values, mapping) {
  const record = {};
  const errors = [];
  for (const [target, spec] of Object.entries(mapping)) {
    const raw = values[spec.source];
    if (raw === undefined || String(raw).trim() === '') {
      if (spec.required) errors.push({ field: target, problem: `${spec.source} is required` });
      else if (spec.default !== undefined) /** @type {any} */ (record)[target] = spec.default;
      continue;
    }
    try {
      const value = /** @type {any} */ (TRANSFORMS)[spec.transform || 'trim'](raw, spec);
      if (spec.max && typeof value === 'string' && value.length > spec.max) throw new Error(`longer than ${spec.max} characters`);
      if (spec.min && typeof value === 'string' && value.length < spec.min) throw new Error(`shorter than ${spec.min} characters`);
      if (spec.pattern && !spec.pattern.test(String(value))) throw new Error('has the wrong format');
      /** @type {any} */ (record)[target] = value;
    } catch (e) { errors.push({ field: target, problem: `${spec.source}: ${errorMessage(e)}` }); }
  }
  return { record, errors };
}

module.exports = { mapRow, missingColumns, TRANSFORMS };const { errorMessage } = require('../../lib/errorMessage');

