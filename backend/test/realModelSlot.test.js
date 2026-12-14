import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { plan, run, section } = require('../../ops/real/run-real-models');
const ROOT = path.resolve(__dirname, '../..');

describe('real-model slot (E1): built, never run here', () => {
  it('with no key it runs nothing and writes nothing, and says so', () => {
    let executed = 0; let written = '';
    const out = run({ env: {}, exec: () => { executed += 1; return { status: 0, output: '' }; }, write: (t) => { written += t; } });
    expect(out.executed).toBe(false);
    expect(out.message).toMatch(/NOT EXECUTED/);
    expect(executed).toBe(0);
    expect(written).toBe('');
  });
  it('with a key it plans the node eval and the python real tests, and appends one dated section with exit codes', () => {
    expect(plan({ GROQ_API_KEY: 'x' }).steps.map((s) => s.args.join(' '))).toEqual(['run eval:real', '-m pytest -m real -q']);
    let written = '';
    const out = run({
      env: { HF_TOKEN: 'x' }, now: () => new Date('2026-12-14T10:00:00Z'),
      exec: (step) => ({ status: step.cwd === 'backend' ? 0 : 1, output: `ran ${step.name}\nok` }),
      write: (t) => { written += t; },
    });
    expect(out.failed).toBe(true);
    expect(written).toContain('## Run 2026-12-14');
    expect(written).toContain('Exit status: 1');
    expect(written).toContain('Not measured');
  });
  it('the section keeps only the tail of long output', () => {
    const long = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    const text = section({ date: '2026-12-14', chat: 'groq', embedding: null, results: [{ name: 'x', status: 0, output: long }] });
    expect(text).toContain('line 199');
    expect(text).not.toContain('line 100\n');
  });
  it('the results document says NOT RUN until a run has been appended, and the root script exists', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/REAL_MODEL_RESULTS.md'), 'utf8');
    if (!/^## Run \d{4}-\d{2}-\d{2}/m.test(doc)) expect(doc).toContain('NOT RUN');
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts['eval:real-models']).toBe('node ops/real/run-real-models.js');
  });
});
