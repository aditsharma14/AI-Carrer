const crypto = require('node:crypto');

// Runtime feature flags (S4). FEATURE_FLAGS is JSON: { "<name>": { "enabled": true, "percent": 25, "orgs": ["<orgId>"] } }.
//   enabled === false  -> OFF for everyone (the kill switch; wins over everything else)
//   orgs               -> ON for these organizations whatever the percentage
//   percent            -> ON for that share of organizations, chosen by a stable hash of (flag, org): the same org always gets the same
//                         answer, and raising the percentage only adds organizations, it never flips one off and on again
//   otherwise          -> the default given at the call site
// A flag that is not mentioned, or a FEATURE_FLAGS value that is not valid JSON, gives the call site's default: a typo in the setting never
// switches a feature off that was meant to be on. Flags are read from the environment at call time, so a restart applies a change.
const bucket = (/** @type {any} */ name, /** @type {any} */ orgId) => crypto.createHash('sha256').update(`${name}:${orgId}`).digest().readUInt32BE(0) % 100;

/**
 * @param {string | undefined} raw
 */
function parse(raw) {
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/**
 * @param {string | number} name
 * @param {{ orgId?: any, defaultValue?: any, raw?: any }} param1
 */
function isEnabled(name, { orgId, defaultValue = true, raw = process.env.FEATURE_FLAGS } = {}) {
  const flag = parse(raw)[name];
  if (!flag || typeof flag !== 'object') return defaultValue;
  if (flag.enabled === false) return false;
  if (Array.isArray(flag.orgs) && orgId && flag.orgs.map(String).includes(String(orgId))) return true;
  if (Number.isFinite(flag.percent)) return orgId ? bucket(name, orgId) < Math.max(0, Math.min(100, flag.percent)) : false;
  return flag.enabled === true ? true : defaultValue;
}

module.exports = { isEnabled, bucket };
