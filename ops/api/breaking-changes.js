// D6. Breaking-change detector for the public API: diffs the OpenAPI document the code generates NOW against the accepted v1
// snapshot (docs/openapi.v1.snapshot.json). Additive changes (a new route, a new optional field, a new response) pass; changes that
// can break an existing client fail:
//   removed route or method; a parameter removed, or made required, or a new required parameter; a request-body property that became
//   required (or is new and required); a request property whose type changed, whose enum lost a value, or whose limits tightened;
//   a documented response status removed; a route that was public and now needs a token.
//   node ops/api/breaking-changes.js               compare, exit 1 on a breaking change
//   node ops/api/breaking-changes.js --accept      overwrite the snapshot (a deliberate, reviewed decision: v1 is a promise)
const fs = require('node:fs');
const path = require('node:path');

const SNAPSHOT = path.resolve(__dirname, '../../docs/openapi.v1.snapshot.json');

const resolve = (doc, node) => (node && node.$ref ? node.$ref.replace('#/', '').split('/').reduce((o, k) => o?.[k], doc) : node);
const paramKey = (p) => `${p.in}:${p.name}`;

function compareSchema(where, a, b, out) {
  if (!a || !b) return;
  if (a.type && b.type && JSON.stringify(a.type) !== JSON.stringify(b.type)) out.push(`${where}: type ${JSON.stringify(a.type)} -> ${JSON.stringify(b.type)}`);
  if (a.enum && b.enum) for (const v of a.enum) if (!b.enum.includes(v)) out.push(`${where}: enum value ${JSON.stringify(v)} removed`);
  if (b.maxLength !== undefined && (a.maxLength === undefined || b.maxLength < a.maxLength)) out.push(`${where}: maxLength tightened`);
  if (b.minLength !== undefined && (a.minLength === undefined || b.minLength > a.minLength)) out.push(`${where}: minLength tightened`);
  if (b.maximum !== undefined && (a.maximum === undefined || b.maximum < a.maximum)) out.push(`${where}: maximum tightened`);
  if (b.minimum !== undefined && (a.minimum === undefined || b.minimum > a.minimum)) out.push(`${where}: minimum tightened`);
  const aRequired = new Set(a.required || []);
  for (const r of b.required || []) if (!aRequired.has(r)) out.push(`${where}: property "${r}" is now required`);
  for (const [k, v] of Object.entries(a.properties || {})) if (b.properties?.[k]) compareSchema(`${where}.${k}`, v, b.properties[k], out);
  if (a.items && b.items) compareSchema(`${where}[]`, a.items, b.items, out);
}

function diff(oldDoc, newDoc) {
  const out = [];
  for (const [p, methods] of Object.entries(oldDoc.paths)) {
    for (const [m, op] of Object.entries(methods)) {
      const where = `${m.toUpperCase()} ${p}`;
      const next = newDoc.paths[p]?.[m];
      if (!next) { out.push(`${where}: removed`); continue; }
      const oldParams = new Map((op.parameters || []).map((x) => resolve(oldDoc, x)).map((x) => [paramKey(x), x]));
      const newParams = new Map((next.parameters || []).map((x) => resolve(newDoc, x)).map((x) => [paramKey(x), x]));
      for (const [k, x] of oldParams) {
        if (!newParams.has(k)) out.push(`${where}: parameter ${k} removed`);
        else {
          if (!x.required && newParams.get(k).required) out.push(`${where}: parameter ${k} is now required`);
          compareSchema(`${where} param ${k}`, x.schema, newParams.get(k).schema, out);
        }
      }
      for (const [k, x] of newParams) if (!oldParams.has(k) && x.required) out.push(`${where}: new required parameter ${k}`);
      const oldBody = op.requestBody?.content?.['application/json']?.schema;
      const newBody = next.requestBody?.content?.['application/json']?.schema;
      if (!oldBody && newBody && next.requestBody.required) out.push(`${where}: a request body is now required`);
      compareSchema(`${where} body`, oldBody, newBody, out);
      for (const status of Object.keys(op.responses || {})) if (!next.responses?.[status]) out.push(`${where}: documented response ${status} removed`);
      if ((op.security || []).length === 0 && (next.security || []).length > 0) out.push(`${where}: was public, now needs a token`);
    }
  }
  return out;
}

module.exports = { diff, SNAPSHOT };

if (require.main === module) {
  for (const k of ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[k] = process.env[k] || 'api-diff-placeholder-0000';
  const current = JSON.parse(JSON.stringify(require('../../backend/src/openapi/build').build()));
  if (process.argv.includes('--accept')) {
    fs.writeFileSync(SNAPSHOT, `${JSON.stringify(current, null, 2)}\n`);
    console.log('v1 snapshot updated (a deliberate, reviewed decision)');
  } else {
    const problems = diff(JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8')), current);
    if (problems.length) { console.error(`breaking API changes against the v1 snapshot:\n  ${problems.join('\n  ')}`); process.exit(1); }
    console.log('no breaking change against the v1 snapshot');
  }
  process.exit(0);
}
