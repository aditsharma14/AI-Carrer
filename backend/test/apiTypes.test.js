import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { generate, OUT, SPEC } = require('../scripts/gen-api-types');

describe('frontend JSDoc types generated from docs/openapi.json (Phase 5a)', () => {
  it('the committed frontend/src/shared/api/apiTypes.js is exactly what the generator produces from the spec', () => {
    expect(fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n')).toBe(generate());
  });
  it('every operation with a JSON request body has a <OperationId>Body typedef, and the error body is named ApiErrorBody', () => {
    const spec = JSON.parse(fs.readFileSync(SPEC, 'utf8'));
    const text = fs.readFileSync(OUT, 'utf8');
    let bodies = 0;
    for (const methods of Object.values(spec.paths)) {
      for (const op of Object.values(methods)) {
        if (!op.requestBody?.content?.['application/json']?.schema) continue;
        bodies += 1;
        const name = `${op.operationId.charAt(0).toUpperCase()}${op.operationId.slice(1)}Body`;
        expect(text, op.operationId).toContain(`} ${name} `);
      }
    }
    expect(bodies).toBeGreaterThan(20);
    expect(text).toContain('} ApiErrorBody ');
    expect(text).not.toMatch(/\} Error /);
  });
});
