import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { generate, OUT } = require('../scripts/gen-access');
const { PERMISSIONS, roleHasCapability } = require('../src/middleware/rbac.middleware');
const spec = require('../../docs/openapi.json');

describe('the table of what each role may do (P2-09)', () => {
  it('the committed frontend/src/shared/access/access.generated.js is exactly what the generator produces', () => {
    expect(fs.readFileSync(OUT, 'utf8')).toBe(generate());
  });

  it("the frontend's capability matching agrees with the server's for every role and every capability a route asks for", async () => {
    const { roleHasCapability: frontend } = await import('../../frontend/src/shared/access/access.js');
    const asked = new Set();
    for (const methods of Object.values(spec.paths)) {
      for (const op of Object.values(methods)) if (op['x-access']?.type === 'permission') asked.add(op['x-access'].capability);
    }
    expect(asked.size).toBeGreaterThanOrEqual(10);
    for (const role of [...Object.keys(PERMISSIONS), 'nobody']) {
      for (const capability of asked) expect(frontend(role, capability), `${role} ${capability}`).toBe(roleHasCapability(role, capability));
    }
  });

  it('every action the pages offer names a real operation', async () => {
    const { ACTIONS } = await import('../../frontend/src/shared/access/access.js');
    for (const [id, { route }] of Object.entries(ACTIONS)) {
      const [method, p] = route.split(' ');
      expect(spec.paths[p]?.[method.toLowerCase()], `${id}: ${route}`).toBeTruthy();
    }
  });
});
