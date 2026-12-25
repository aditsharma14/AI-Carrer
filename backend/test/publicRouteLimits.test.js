import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const table = require('../public-route-limits.json');
const { render, FILE } = require('../scripts/public-route-limits');
const { TIERS } = require('../src/middleware/rateLimit.middleware');

// Every route marked publicRoute() has a row in backend/public-route-limits.json: the limits it runs, what each counts, and what 100
// honest people on one address experience. A new public route with no row fails here; so does a row for a route that is gone, a limit
// the route does not really run, and a generated document that is out of date.
function publicRoutes() {
  const found = [];
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        const handlers = layer.route.stack.map((l) => l.handle);
        if (!handlers.some((h) => h.policy?.type === 'public')) continue;
        for (const method of Object.keys(layer.route.methods)) found.push({ route: `${method.toUpperCase()} ${layer.route.path}`, handlers });
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(require('../src/routes').stack);
  return found;
}

describe('the limits on the public routes', () => {
  const routes = publicRoutes();
  const rows = new Map(table.routes.map((r) => [r.route, r]));

  it('finds the public routes (guards against the walker seeing none)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(10);
  });

  it('every public route has a row', () => {
    expect(routes.filter((r) => !rows.has(r.route)).map((r) => r.route)).toEqual([]);
  });

  it('every row is a public route that exists, listed once', () => {
    expect(table.routes.filter((r) => !routes.some((p) => p.route === r.route)).map((r) => r.route)).toEqual([]);
    expect(new Set(table.routes.map((r) => r.route)).size).toBe(table.routes.length);
  });

  it('each row names exactly the limits its route runs, each of which exists, and says what it counts and what 100 people experience', () => {
    for (const { route, handlers } of routes) {
      const row = rows.get(route);
      if (!row) continue;
      const run = new Set(handlers.flatMap((h) => h.rateTiers || (h.rateTier ? [h.rateTier] : [])));
      expect(new Set(row.tiers.map((t) => t.tier)), route).toEqual(run);
      for (const t of row.tiers) {
        expect(TIERS[t.tier], `${route}: ${t.tier}`).toBeTruthy();
        expect(t.counts.length, `${route}: ${t.tier} says what it counts`).toBeGreaterThan(10);
      }
      expect(row.experience.length, `${route} says what 100 honest people experience`).toBeGreaterThan(20);
      expect(row.honest, `${route} has a scenario for the 100-people test`).toMatch(/^[a-zA-Z]+$/);
    }
  });

  it('no route in the table may be unlimited: every row has at least one limit', () => {
    for (const row of table.routes) expect(row.tiers.length, row.route).toBeGreaterThan(0);
  });

  it('docs/PUBLIC-ROUTE-LIMITS.md is the generated document', () => {
    if (Object.keys(process.env).some((k) => k.startsWith('RATE_LIMIT_') && process.env[k])) return; // the numbers differ under a raised limit
    expect(fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(render(table, TIERS));
  });
});
