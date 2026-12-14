import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { parseCsv } = require('../src/modules/connectors/csv');
const { mapRow } = require('../src/modules/connectors/mapping');
const { runImport } = require('../src/modules/connectors/importer');
const { readRest } = require('../src/modules/connectors/rest');

const MAPPING = {
  title: { source: 'Job Title', required: true, min: 2, max: 120 },
  location: { source: 'Location' },
  employmentType: { source: 'Type', transform: 'enum', values: ['full_time', 'part_time', 'contract', 'internship'], default: 'full_time' },
  description: { source: 'Description', required: true, min: 20, max: 8000 },
  open: { source: 'Open', transform: 'bool' },
  skills: { source: 'Skills', transform: 'list' },
};
// git may check the fixture out with CRLF on Windows; the content is the same file, so normalise to LF (CRLF is tested on its own below)
const csv = fs.readFileSync(path.join(__dirname, 'fixtures/connectors/jobs.csv'), 'utf8').replace(/\r\n/g, '\n');

describe('csv reader', () => {
  it('handles quotes, embedded commas and newlines, CRLF, and reports the first physical line of each record', () => {
    const { header, rows } = parseCsv(csv);
    expect(header).toEqual(['Job Title', 'Location', 'Type', 'Description', 'Open', 'Skills']);
    expect(rows).toHaveLength(5);
    expect(rows[0].values.Description).toBe('Build services,\nown reliability of queues and workers.');
    expect(rows.map((r) => r.line)).toEqual([2, 4, 5, 6, 7]);
  });
  it('CRLF record ends, with a CRLF kept inside a quoted field', () => {
    const { rows } = parseCsv('a,b\r\n"x\r\ny",2\r\n3,4\r\n');
    expect(rows.map((r) => r.values)).toEqual([{ a: 'x\r\ny', b: '2' }, { a: '3', b: '4' }]);
  });
  it('doubled quotes, a BOM and a missing final newline', () => {
    const { rows } = parseCsv('﻿a,b\n"he said ""hi""",2');
    expect(rows[0].values).toEqual({ a: 'he said "hi"', b: '2' });
  });
  it('refuses an unterminated quote and too many rows', () => {
    expect(() => parseCsv('a\n"open')).toThrow(/quoted/);
    expect(() => parseCsv('a\n1\n2\n3', { maxRows: 2 })).toThrow(/more than 2/);
  });
});

describe('mapping', () => {
  it('converts, defaults and names each problem with its column', () => {
    const { record, errors } = mapRow({ 'Job Title': 'X', Location: '', Type: 'Part-Time', Description: 'short', Open: 'maybe', Skills: 'a; b' }, MAPPING);
    expect(record).toMatchObject({ employmentType: 'part_time', skills: ['a', 'b'] });
    expect(errors.map((e) => e.field).sort()).toEqual(['description', 'open', 'title']);
  });
});

describe('import report and dry run', () => {
  it('reports valid, invalid and duplicate rows with line numbers, and writes nothing in a dry run', async () => {
    const { header, rows } = parseCsv(csv);
    let writes = 0;
    const report = await runImport({ header, rows, mapping: MAPPING, uniqueBy: 'title', sink: () => { writes += 1; } });
    expect(report).toMatchObject({ rows: 5, valid: 2, invalid: 3, duplicates: 1, committed: 0, dryRun: true });
    expect(writes).toBe(0);
    expect(report.errors.map((e) => e.line)).toEqual([5, 6, 7]);
    expect(report.wouldCreate.map((r) => r.title)).toEqual(['Backend Engineer', 'Data Analyst']);
  });
  it('commit passes only valid rows to the sink, in order, and an invalid row does not stop the rest', async () => {
    const { header, rows } = parseCsv(csv);
    const sunk = [];
    const report = await runImport({ header, rows, mapping: MAPPING, uniqueBy: 'title', commit: true, sink: (r) => sunk.push(r.title) });
    expect(sunk).toEqual(['Backend Engineer', 'Data Analyst']);
    expect(report).toMatchObject({ committed: 2, dryRun: false });
  });
  it('a missing column is one clear message, not one error per row; commit without a sink is refused', async () => {
    const { header, rows } = parseCsv('Title\nx');
    const report = await runImport({ header, rows, mapping: MAPPING });
    expect(report.missingColumns).toContain('Job Title');
    expect(report.errors).toEqual([]);
    await expect(runImport({ header: ['Job Title', 'Location', 'Type', 'Description', 'Open', 'Skills'], rows: parseCsv(csv).rows, mapping: MAPPING, commit: true })).rejects.toThrow(/sink/);
  });
});

describe('rest connector', () => {
  const page = (body, status = 200) => ({ status, json: async () => body });
  it('follows next links within the origin and feeds the same pipeline', async () => {
    const calls = [];
    const transport = async (url) => {
      calls.push(url);
      return url.endsWith('p2') ? page({ items: [{ 'Job Title': 'B', skills: ['x'] }] }) : page({ items: [{ 'Job Title': 'A' }], next: 'https://api.example.org/jobs?p2' });
    };
    const { header, rows } = await readRest({ transport, url: 'https://api.example.org/jobs' });
    expect(calls).toHaveLength(2);
    expect(rows.map((r) => r.values['Job Title'])).toEqual(['A', 'B']);
    expect(header).toContain('skills');
    expect(rows[1].values.skills).toBe('["x"]');
  });
  it('refuses a next link to another origin, a source error (retryable flag), and an answer without a list', async () => {
    await expect(readRest({ transport: async () => page({ items: [], next: 'https://evil.example.net/x' }), url: 'https://api.example.org/jobs' })).rejects.toThrow(/another origin/);
    await expect(readRest({ transport: async () => page({}, 503), url: 'https://api.example.org/jobs' })).rejects.toMatchObject({ retryable: true });
    await expect(readRest({ transport: async () => page({}, 404), url: 'https://api.example.org/jobs' })).rejects.toMatchObject({ retryable: false });
    await expect(readRest({ transport: async () => page({ rows: [] }), url: 'https://api.example.org/jobs' })).rejects.toThrow(/no list/);
  });
  it('stops at the item limit', async () => {
    const transport = async () => page({ items: [{ a: 1 }, { a: 2 }, { a: 3 }] });
    await expect(readRest({ transport, url: 'https://api.example.org/x', maxItems: 2 })).rejects.toThrow(/more than 2/);
  });
});
