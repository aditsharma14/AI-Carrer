import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { model, render, DOC } = require('../scripts/capacity-model');

describe('capacity model (S2)', () => {
  it('docs/CAPACITY.md is exactly what the script produces from the current configuration', () => {
    expect(fs.readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n')).toBe(render(model()));
  });
  it('the arithmetic is Little\'s law: slots / latency, and quota in requests per second', () => {
    const m = model();
    const row = m.rows.find((r) => r.latency === 2);
    expect(row.serviceRps).toBe(m.serviceSlots / 2);
    expect(row.orgsAtFullQuota).toBe(Math.floor(row.serviceRps / (m.orgAiPerMin / 60)));
    expect(m.rows.at(-1).latency).toBe(m.deadlineMs / 1000);
  });
});
