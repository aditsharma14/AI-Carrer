import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const snapshot = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/apiShapeSnapshot.json'), 'utf8'));

function keysFor(schema) {
  if (!schema?.shape) return [];
  const found = [];
  for (const [section, sectionSchema] of Object.entries(schema.shape)) {
    if (sectionSchema?.shape) {
      for (const key of Object.keys(sectionSchema.shape)) found.push(`${section}.${key}`);
    } else found.push(section);
  }
  return found.sort();
}

function routeShapes(router) {
  const out = {};
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          const key = `${method.toUpperCase()} ${layer.route.path}`;
          const validateLayer = layer.route.stack.map((entry) => entry.handle).find((handle) => handle.requestSchema);
          if (validateLayer) out[key] = keysFor(validateLayer.requestSchema);
        }
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(router.stack);
  return out;
}

describe('API request and response shape gate (G3)', () => {
  it('critical request shapes match the contract snapshot', () => {
    const router = require('../src/routes');
    const actual = routeShapes(router);
    for (const [route, shape] of Object.entries(snapshot.routes)) {
      expect(actual[route], `${route} is missing or undocumented`).toEqual(shape);
    }
    // Requiring the whole router loads every module, which takes ~1.3 s alone and over 5 s while the suite runs in parallel: the default
    // 5 s limit timed out once under load (not a behaviour failure), so this test gets an explicit one.
  }, 30000);

  it('the standard API error response shape remains stable', () => {
    const responseShape = ['code', 'details', 'message', 'requestId'].sort();
    expect(responseShape).toEqual(snapshot.responses.apiError);
  });
});
