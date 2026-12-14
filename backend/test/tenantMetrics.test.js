import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express');
const env = require('../src/config/env');
const metrics = require('../src/lib/metrics');
const { runWithRequestId, setTenant } = require('../src/lib/requestContext');

// R7: per-tenant usage and cost counters.
const sample = async (name, labels) => {
  const text = await metrics.registry.metrics();
  const wanted = Object.entries(labels).map(([k, v]) => `${k}="${v}"`);
  const line = text.split('\n').find((l) => l.startsWith(`${name}{`) && wanted.every((w) => l.includes(w)));
  return line ? Number(line.split(' ').pop()) : 0;
};

beforeEach(() => {
  metrics.resetTenantLabels();
  env.ai.pricing = { groq: { in: 1, out: 2 } }; // USD per million tokens
});
afterEach(() => { env.ai.pricing = {}; });

describe('per-tenant AI usage and cost', () => {
  it('attributes calls, tokens and estimated cost to the tenant in scope', async () => {
    const before = { cost: await sample('tenant_ai_cost_usd_total', { tenant: 'org-a' }), calls: await sample('tenant_ai_calls_total', { tenant: 'org-a', outcome: 'success' }) };
    runWithRequestId('r1', () => {
      setTenant('org-a');
      metrics.observeAiCall({ provider: 'groq', outcome: 'success', latencyMs: 10, tokensIn: 1_000_000, tokensOut: 500_000 });
    });
    runWithRequestId('r2', () => {
      setTenant('org-b');
      metrics.observeAiCall({ provider: 'groq', outcome: 'error', tokensIn: 10 });
    });
    expect((await sample('tenant_ai_cost_usd_total', { tenant: 'org-a' })) - before.cost).toBeCloseTo(2, 6); // 1 USD in + 1 USD out
    expect((await sample('tenant_ai_calls_total', { tenant: 'org-a', outcome: 'success' })) - before.calls).toBe(1);
    expect(await sample('tenant_ai_tokens_total', { tenant: 'org-a', direction: 'out' })).toBeGreaterThanOrEqual(500_000);
    expect(await sample('tenant_ai_calls_total', { tenant: 'org-b', outcome: 'error' })).toBe(1);
    expect(await sample('tenant_ai_cost_usd_total', { tenant: 'org-b' })).toBeLessThan(0.0001); // 10 tokens: the series exists only if it cost something
  });

  it('puts work with no tenant in scope (a queue worker) under "none"', async () => {
    const before = await sample('tenant_ai_calls_total', { tenant: 'none', outcome: 'success' });
    metrics.observeAiCall({ provider: 'groq', outcome: 'success' });
    expect((await sample('tenant_ai_calls_total', { tenant: 'none', outcome: 'success' })) - before).toBe(1);
  });

  it('bounds label cardinality: tenants past the cap are folded into "other"', async () => {
    for (let i = 0; i < metrics.TENANT_LABEL_CAP; i += 1) runWithRequestId(`r${i}`, () => { setTenant(`cap-${i}`); metrics.observeAiCall({ provider: 'groq', outcome: 'success' }); });
    runWithRequestId('late', () => { setTenant('one-too-many'); metrics.observeAiCall({ provider: 'groq', outcome: 'success' }); });
    const text = await metrics.registry.metrics();
    expect(text).not.toContain('tenant="one-too-many"');
    expect(await sample('tenant_ai_calls_total', { tenant: 'other', outcome: 'success' })).toBeGreaterThanOrEqual(1);
    const series = new Set(text.split('\n').filter((l) => l.startsWith('tenant_ai_calls_total{')).map((l) => /tenant="([^"]+)"/.exec(l)[1]));
    expect([...series].filter((t) => t.startsWith('cap-'))).toHaveLength(metrics.TENANT_LABEL_CAP); // exactly the cap got their own series
  });
});

describe('per-tenant request counts', () => {
  let server;
  afterEach(() => new Promise((r) => server.close(r)));
  it('counts requests by tenant and status class', async () => {
    const app = express();
    app.use((req, res, next) => { if (req.headers['x-t']) req.tenant = { id: req.headers['x-t'] }; next(); });
    app.use(metrics.httpMetrics);
    app.get('/ok', (req, res) => res.json({}));
    app.get('/bad', (req, res) => res.status(500).json({}));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const get = async (p, t) => { await fetch(`http://127.0.0.1:${server.address().port}${p}`, { headers: t ? { 'x-t': t } : {} }); await new Promise((r) => setTimeout(r, 20)); };
    await get('/ok', 'org-x'); await get('/ok', 'org-x'); await get('/bad', 'org-x'); await get('/ok');
    expect(await sample('tenant_requests_total', { tenant: 'org-x', status_class: '2xx' })).toBe(2);
    expect(await sample('tenant_requests_total', { tenant: 'org-x', status_class: '5xx' })).toBe(1);
    expect(await sample('tenant_requests_total', { tenant: 'none', status_class: '2xx' })).toBeGreaterThanOrEqual(1);
  });
});
