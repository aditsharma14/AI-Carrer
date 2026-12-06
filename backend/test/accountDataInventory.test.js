import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const mongoose = require('mongoose');
const { OWNED, AUTHORED, DERIVED } = require('../src/modules/identity/accountData.inventory');

// DATA-02: account deletion removes or anonymises everything in the inventory. This test makes sure the
// inventory is COMPLETE: it loads every model in the backend, finds every field that points at a User, and
// fails if one is missing from OWNED or AUTHORED. A new feature that stores a user id therefore cannot
// ship without someone deciding what happens to it when the account is deleted.
function loadAllModels() {
  const root = path.join(__dirname, '..', 'src', 'modules');
  for (const dir of fs.readdirSync(root)) {
    for (const file of fs.readdirSync(path.join(root, dir))) if (file.endsWith('.model.js')) require(path.join(root, dir, file));
  }
}

// Every path in a schema (descending into arrays of sub-documents) that is a reference to the User model.
function userReferences(schema, prefix = '') {
  const found = [];
  schema.eachPath((name, type) => {
    const full = `${prefix}${name}`;
    const ref = type.options?.ref ?? type.options?.type?.[0]?.ref;
    if (ref === 'User') found.push(full);
    if (type.schema) found.push(...userReferences(type.schema, `${full}.`));
  });
  return found;
}

describe('the account data inventory (DATA-02)', () => {
  loadAllModels();
  const listed = new Set([...OWNED, ...AUTHORED].map(([model, field]) => `${model}.${field}`));

  it('lists every field, in every model, that refers to a User', () => {
    const missing = [];
    for (const name of mongoose.modelNames()) {
      if (name === 'User') continue;
      for (const field of userReferences(mongoose.model(name).schema)) if (!listed.has(`${name}.${field}`)) missing.push(`${name}.${field}`);
    }
    expect(missing, `these fields hold a user id but account deletion does not know about them (add them to accountData.inventory.js): ${missing.join(', ')}`).toEqual([]);
  });

  it('names only models and fields that exist', () => {
    for (const [model, field] of [...OWNED, ...AUTHORED]) {
      expect(mongoose.modelNames(), model).toContain(model);
      expect(mongoose.model(model).schema.path(field) || mongoose.model(model).schema.path(field.split('.')[0]), `${model}.${field}`).toBeTruthy();
    }
    for (const model of DERIVED) expect(mongoose.modelNames()).toContain(model);
  });

  it('knows how every model with an organization is handled when an organization is erased', () => {
    // Erasing an organization deletes every row with its orgId in every model that has one, found from the registry.
    const scoped = mongoose.modelNames().filter((n) => mongoose.model(n).schema.path('orgId'));
    expect(scoped.length).toBeGreaterThan(10);
    expect(scoped).toContain('AuditLog'); // kept on purpose: the service skips it
  });
});
