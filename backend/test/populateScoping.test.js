import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const mongoose = require('mongoose');
const tenantScopePlugin = require('../src/plugins/tenantScope.plugin');

// TEN-02 guard. populate() runs a `find` on the REFERENCED model. When that
// model is tenant-scoped, the find has no orgId unless the populate carries
// `match: { orgId }`, so the plugin refuses it at runtime (500 on the read
// path). This test catches that before runtime: every .populate( in the
// backend source must be statically checkable, and every populate of a
// tenant-scoped model must pass a tenant match.
//
// Recognised form (the only one the codebase uses):
//   SomeModel.find|findOne(...)...populate('path' | { path: 'path', match: { orgId ... } })
// Anything else (Model.populate(doc, ...), doc.populate(...), a computed path)
// fails the "every populate was understood" assertion: rewrite it in the
// recognised form, or extend this test deliberately.

const SRC = path.resolve(__dirname, '../src');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

// Load every model so refs can be resolved by name.
for (const file of sourceFiles(SRC).filter((f) => f.endsWith('.model.js'))) require(file);

const isScoped = (model) => model.schema.plugins.some((p) => p.fn === tenantScopePlugin);

// `const Resume = require('./resume.model');` -> { Resume: <Model> }
function modelBindings(file, text) {
  const bindings = {};
  for (const m of text.matchAll(/const\s+(\w+)\s*=\s*require\(\s*'([^']+\.model)'\s*\)/g)) {
    bindings[m[1]] = require(path.resolve(path.dirname(file), m[2]));
  }
  return bindings;
}

const POPULATE_CALL = /\b([A-Z]\w*)\.(?:find|findOne)\((?:(?!\breturn\b|;).)*?\.populate\(\s*([^)]*)\)/gs;

function parsePopulateArg(arg) {
  const trimmed = arg.trim();
  const plain = trimmed.match(/^'([\w.]+)'/);
  if (plain) return { path: plain[1], match: null };
  if (trimmed.startsWith('{')) {
    const p = trimmed.match(/\bpath:\s*'([\w.]+)'/);
    const match = trimmed.match(/\bmatch:\s*\{([^}]*)\}/);
    if (p) return { path: p[1], match: match ? match[1] : null };
  }
  return null;
}

function collectPopulates() {
  const found = [];
  let rawCount = 0;
  for (const file of sourceFiles(SRC)) {
    const text = fs.readFileSync(file, 'utf8');
    rawCount += (text.match(/\.populate\(/g) || []).length;
    const bindings = modelBindings(file, text);

    for (const m of text.matchAll(POPULATE_CALL)) {
      const [, modelName, arg] = m;
      const parsed = parsePopulateArg(arg);
      const baseModel = bindings[modelName];
      if (!parsed || !baseModel) continue;

      const schemaPath = baseModel.schema.path(parsed.path);
      const refName = schemaPath?.options?.ref;
      const line = text.slice(0, m.index).split('\n').length;
      found.push({
        where: `${path.relative(SRC, file).split(path.sep).join('/')}:${line}`,
        base: baseModel.modelName,
        path: parsed.path,
        ref: refName || null,
        refScoped: refName ? isScoped(mongoose.model(refName)) : null,
        tenantMatch: Boolean(parsed.match && /\borgId\b/.test(parsed.match)),
      });
    }
  }
  return { found, rawCount };
}

describe('populate scoping (TEN-02)', () => {
  const { found, rawCount } = collectPopulates();

  it('understands every .populate( call in the backend source', () => {
    // If this fails, a populate was written in a form this test cannot check.
    expect(found).toHaveLength(rawCount);
    expect(rawCount).toBeGreaterThan(0); // the scanner must actually be finding something
  });

  it('resolves every populated path to a referenced model', () => {
    const unresolved = found.filter((p) => !p.ref).map((p) => `${p.where} ${p.base}.${p.path}`);
    expect(unresolved).toEqual([]);
  });

  it('every populate of a tenant-scoped model carries match: { orgId }', () => {
    const unsafe = found
      .filter((p) => p.refScoped && !p.tenantMatch)
      .map((p) => `${p.where}: ${p.base}.populate('${p.path}') targets tenant-scoped ${p.ref} without match: { orgId }`);
    expect(unsafe).toEqual([]);
  });

  it('records the known populates, so a new one is a conscious change', () => {
    const label = (p) => (p.refScoped ? ` (scoped, ${p.tenantMatch ? 'matched' : 'UNMATCHED'})` : '');
    const summary = found.map((p) => `${p.base}.${p.path} -> ${p.ref}${label(p)}`).sort();
    expect(summary).toEqual([
      'Membership.orgId -> Organization',
      'Membership.orgId -> Organization',
      'Membership.userId -> User',
      'Membership.userId -> User',
      'Resume.currentVersionId -> ResumeVersion (scoped, matched)',
    ]);
  });
});
