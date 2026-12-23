import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import mongoose from 'mongoose';

const require = createRequire(import.meta.url);
const { maskValueForProvider } = require('../src/ai/privacy/maskAttributes');

// Audit round 2, B1: maskValueForProvider walked Object.entries() of whatever it was given. A Mongoose subdocument has circular
// properties, so a review of a resume with an experience entry overflowed the stack. It now makes documents plain, leaves ObjectIds
// and Dates alone, and survives a cycle.
describe('maskValueForProvider on what the database really returns', () => {
  const Resume = mongoose.models.R2Probe || mongoose.model('R2Probe', new mongoose.Schema({
    summary: String,
    experience: [{ title: String, company: String, description: String, startDate: Date }],
    education: [{ school: String, year: String }],
    ownerId: mongoose.Schema.Types.ObjectId,
  }));
  const doc = () => new Resume({ summary: 'Reach me on a.b@example.org', experience: [{ title: 'Dev', company: 'Acme', description: 'Call +44 7700 900123', startDate: new Date('2020-01-01') }], education: [{ school: 'Leeds', year: '2016' }], ownerId: new mongoose.Types.ObjectId() });

  it('masks the free text inside a Mongoose document and its subdocuments', () => {
    const out = maskValueForProvider(doc());
    expect(out.summary).toBe('Reach me on [EMAIL]');
    expect(out.experience[0].description).not.toContain('7700');
    expect(out.experience[0].title).toBe('Dev');
    expect(out.education[0]).toMatchObject({ school: 'Leeds', year: '2016' });
  });
  it('masks a document array and a single subdocument', () => {
    const d = doc();
    expect(maskValueForProvider(d.experience)[0].company).toBe('Acme');
    expect(maskValueForProvider(d.experience[0]).description).not.toContain('7700');
  });
  it('leaves an ObjectId and a Date as they are', () => {
    const id = new mongoose.Types.ObjectId();
    const when = new Date('2024-05-06T07:08:09Z');
    const out = maskValueForProvider({ id, when });
    expect(String(out.id)).toBe(String(id));
    expect(out.when).toBe(when);
  });
  it('does not overflow the stack on a cycle', () => {
    const a = { text: 'mail me at x@example.org' };
    a.self = a;
    a.list = [a];
    const out = maskValueForProvider(a);
    expect(out.text).toBe('mail me at [EMAIL]');
    expect(out.self).toBe('[circular]');
    expect(out.list).toEqual(['[circular]']);
  });
  it('is not fooled by a value shared twice (not a cycle)', () => {
    const shared = { n: 'x@example.org' };
    const out = maskValueForProvider({ a: shared, b: shared });
    expect(out.a.n).toBe('[EMAIL]');
    expect(out.b.n).toBe('[EMAIL]');
  });
  it('leaves numbers, booleans, null and undefined alone and does not change its input', () => {
    const input = { n: 1, t: true, z: null, u: undefined, s: 'a@b.co' };
    const out = maskValueForProvider(input);
    expect(out).toEqual({ n: 1, t: true, z: null, u: undefined, s: '[EMAIL]' });
    expect(input.s).toBe('a@b.co');
  });
});
