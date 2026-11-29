import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');

// TEN-01 and TEN-02 against a real MongoDB (M1.1).
//
// For every method the tenant plugin guards: a scoped call works and touches
// only its own tenant, an unscoped call is refused before anything reaches
// the database, and (for query methods) { allowCrossTenant: true } is
// accepted by MongoDB and really reaches across tenants. A probe model is used
// for the per-method checks so each method can be exercised with known data;
// the last block uses the application's own models.
//
// Seed data is written and checked through the native driver, never through
// the plugin under test.

const refused = (method, model) => new RegExp(`Refusing to run ${method} on ${model}`);

describe('tenant plugin against a real database', () => {
  let harness;
  let mongoose;
  let Probe;
  let raw; // native collection for the probe model
  let A;
  let B;

  beforeAll(async () => {
    harness = await startHarness();
    mongoose = harness.mongoose;
    const tenantScopePlugin = require('../../src/plugins/tenantScope.plugin');
    if (!mongoose.models.TenantProbe) {
      const schema = new mongoose.Schema({ orgId: mongoose.Schema.Types.ObjectId, name: String, n: Number });
      schema.plugin(tenantScopePlugin);
      mongoose.model('TenantProbe', schema);
    }
    Probe = mongoose.model('TenantProbe');
    raw = Probe.collection;
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    A = new mongoose.Types.ObjectId();
    B = new mongoose.Types.ObjectId();
    await raw.insertMany([
      { orgId: A, name: 'a1', n: 0 },
      { orgId: A, name: 'a2', n: 0 },
      { orgId: B, name: 'b1', n: 0 },
    ]);
  });

  const nOf = async (name) => (await raw.findOne({ name }))?.n;
  const exists = async (name) => Boolean(await raw.findOne({ name }));

  describe('read methods', () => {
    it('find: scoped returns only that tenant, unscoped is refused, opt-out reaches across', async () => {
      const scoped = await Probe.find({ orgId: A }).lean();
      expect(scoped.map((d) => d.name).sort()).toEqual(['a1', 'a2']);
      await expect(Probe.find({ name: 'b1' }).exec()).rejects.toThrow(refused('find', 'TenantProbe'));
      const global = await Probe.find({ name: 'b1' }, null, { allowCrossTenant: true }).lean();
      expect(global).toHaveLength(1);
    });

    it('findOne (and findById): scoped, refused, opt-out', async () => {
      expect((await Probe.findOne({ orgId: A, name: 'a1' }).lean()).name).toBe('a1');
      const b1 = await raw.findOne({ name: 'b1' });
      await expect(Probe.findById(b1._id).exec()).rejects.toThrow(refused('findOne', 'TenantProbe'));
      expect((await Probe.findOne({ name: 'b1' }, null, { allowCrossTenant: true }).lean()).name).toBe('b1');
    });

    it('countDocuments: scoped, refused, opt-out', async () => {
      expect(await Probe.countDocuments({ orgId: A })).toBe(2);
      await expect(Probe.countDocuments({}).exec()).rejects.toThrow(refused('countDocuments', 'TenantProbe'));
      expect(await Probe.countDocuments({}, { allowCrossTenant: true })).toBe(3);
    });

    it('distinct (including find().distinct()): scoped, refused, opt-out', async () => {
      expect((await Probe.distinct('name', { orgId: A })).sort()).toEqual(['a1', 'a2']);
      expect((await Probe.find({ orgId: A }).distinct('name')).sort()).toEqual(['a1', 'a2']);
      await expect(Probe.distinct('name', {}).exec()).rejects.toThrow(refused('distinct', 'TenantProbe'));
      expect((await Probe.distinct('name', {}, { allowCrossTenant: true })).sort()).toEqual(['a1', 'a2', 'b1']);
    });
  });

  describe('write methods: an unscoped call is refused and changes nothing', () => {
    it('updateOne', async () => {
      await Probe.updateOne({ orgId: A, name: 'a1' }, { $set: { n: 1 } });
      expect(await nOf('a1')).toBe(1);
      await expect(Probe.updateOne({ name: 'b1' }, { $set: { n: 9 } }).exec()).rejects.toThrow(refused('updateOne', 'TenantProbe'));
      expect(await nOf('b1')).toBe(0);
      await Probe.updateOne({ name: 'b1' }, { $set: { n: 2 } }, { allowCrossTenant: true });
      expect(await nOf('b1')).toBe(2);
    });

    it('updateMany', async () => {
      const res = await Probe.updateMany({ orgId: A }, { $set: { n: 1 } });
      expect(res.modifiedCount).toBe(2);
      expect(await nOf('b1')).toBe(0);
      await expect(Probe.updateMany({}, { $set: { n: 9 } }).exec()).rejects.toThrow(refused('updateMany', 'TenantProbe'));
      expect(await nOf('b1')).toBe(0);
      expect((await Probe.updateMany({}, { $set: { n: 3 } }, { allowCrossTenant: true })).modifiedCount).toBe(3);
    });

    it('replaceOne', async () => {
      await Probe.replaceOne({ orgId: A, name: 'a1' }, { orgId: A, name: 'a1r', n: 5 });
      expect(await nOf('a1r')).toBe(5);
      await expect(Probe.replaceOne({ name: 'b1' }, { orgId: B, name: 'x' }).exec()).rejects.toThrow(refused('replaceOne', 'TenantProbe'));
      expect(await exists('b1')).toBe(true);
      await Probe.replaceOne({ name: 'b1' }, { orgId: B, name: 'b1r', n: 0 }, { allowCrossTenant: true });
      expect(await exists('b1r')).toBe(true);
    });

    it('findOneAndUpdate (and findByIdAndUpdate)', async () => {
      const doc = await Probe.findOneAndUpdate({ orgId: A, name: 'a1' }, { $set: { n: 4 } }, { new: true }).lean();
      expect(doc.n).toBe(4);
      const b1 = await raw.findOne({ name: 'b1' });
      await expect(Probe.findByIdAndUpdate(b1._id, { $set: { n: 9 } }).exec()).rejects.toThrow(
        refused('findOneAndUpdate', 'TenantProbe')
      );
      expect(await nOf('b1')).toBe(0);
      await Probe.findOneAndUpdate({ name: 'b1' }, { $set: { n: 6 } }, { allowCrossTenant: true });
      expect(await nOf('b1')).toBe(6);
    });

    it('findOneAndReplace', async () => {
      await Probe.findOneAndReplace({ orgId: A, name: 'a1' }, { orgId: A, name: 'a1r', n: 0 });
      expect(await exists('a1r')).toBe(true);
      await expect(Probe.findOneAndReplace({ name: 'b1' }, { orgId: B, name: 'x' }).exec()).rejects.toThrow(
        refused('findOneAndReplace', 'TenantProbe')
      );
      expect(await exists('b1')).toBe(true);
      await Probe.findOneAndReplace({ name: 'b1' }, { orgId: B, name: 'b1r' }, { allowCrossTenant: true });
      expect(await exists('b1r')).toBe(true);
    });

    it('findOneAndDelete', async () => {
      await Probe.findOneAndDelete({ orgId: A, name: 'a1' });
      expect(await exists('a1')).toBe(false);
      await expect(Probe.findOneAndDelete({ name: 'b1' }).exec()).rejects.toThrow(refused('findOneAndDelete', 'TenantProbe'));
      expect(await exists('b1')).toBe(true);
      await Probe.findOneAndDelete({ name: 'b1' }, { allowCrossTenant: true });
      expect(await exists('b1')).toBe(false);
    });

    it('deleteOne', async () => {
      await Probe.deleteOne({ orgId: A, name: 'a1' });
      expect(await exists('a1')).toBe(false);
      await expect(Probe.deleteOne({ name: 'b1' }).exec()).rejects.toThrow(refused('deleteOne', 'TenantProbe'));
      expect(await exists('b1')).toBe(true);
      await Probe.deleteOne({ name: 'b1' }, { allowCrossTenant: true });
      expect(await exists('b1')).toBe(false);
    });

    it('deleteMany', async () => {
      expect((await Probe.deleteMany({ orgId: A })).deletedCount).toBe(2);
      expect(await exists('b1')).toBe(true);
      await expect(Probe.deleteMany({}).exec()).rejects.toThrow(refused('deleteMany', 'TenantProbe'));
      expect(await exists('b1')).toBe(true);
      expect((await Probe.deleteMany({}, { allowCrossTenant: true })).deletedCount).toBe(1);
    });
  });

  describe('methods that bypass query middleware (no opt-out)', () => {
    it('bulkWrite: scoped ops run; one unscoped op refuses the whole batch before any write', async () => {
      await Probe.bulkWrite([
        { updateOne: { filter: { orgId: A, name: 'a1' }, update: { $set: { n: 1 } } } },
        { insertOne: { document: { orgId: A, name: 'a3', n: 0 } } },
      ]);
      expect(await nOf('a1')).toBe(1);
      expect(await exists('a3')).toBe(true);

      await expect(
        Probe.bulkWrite([
          { updateOne: { filter: { orgId: A, name: 'a2' }, update: { $set: { n: 7 } } } },
          { updateOne: { filter: { name: 'b1' }, update: { $set: { n: 7 } } } },
        ])
      ).rejects.toThrow(/Refusing to run bulkWrite on TenantProbe: operation 1 \(updateOne\) has no orgId/);
      expect(await nOf('a2')).toBe(0); // no partial write: the valid op did not run either
      expect(await nOf('b1')).toBe(0);
    });

    it('insertMany: scoped documents insert; one without orgId refuses the whole batch', async () => {
      await Probe.insertMany([{ orgId: A, name: 'a3' }]);
      expect(await exists('a3')).toBe(true);
      await expect(Probe.insertMany([{ orgId: A, name: 'a4' }, { name: 'x' }])).rejects.toThrow(
        /Refusing to run insertMany on TenantProbe: document 1 has no orgId/
      );
      expect(await exists('a4')).toBe(false);
    });

    it('aggregate: a leading $match on orgId runs; anything else is refused', async () => {
      const rows = await Probe.aggregate([{ $match: { orgId: A } }, { $group: { _id: null, count: { $sum: 1 } } }]);
      expect(rows[0].count).toBe(2);
      await expect(Probe.aggregate([{ $group: { _id: null, count: { $sum: 1 } } }]).exec()).rejects.toThrow(
        /Refusing to run aggregate on TenantProbe: the first pipeline stage must be a \$match on orgId/
      );
    });
  });

  describe('application models', () => {
    it('TEN-01 regression: a scoped Membership query no longer throws "next is not a function"', async () => {
      const Membership = require('../../src/modules/identity/membership.model');
      const { user, organization } = await createUserWithOrg(mongoose);

      const found = await Membership.findOne({ orgId: organization.id, userId: user.id });
      expect(found.role).toBe('org_admin');
    });

    it('TEN-01 regression: the allowCrossTenant opt-out works (membershipRepository.findActiveByUserId)', async () => {
      const membershipRepository = require('../../src/modules/identity/membership.repository');
      const { user, organization } = await createUserWithOrg(mongoose);

      const memberships = await membershipRepository.findActiveByUserId(user.id);
      expect(memberships).toHaveLength(1);
      expect(memberships[0].orgId.name).toBe(organization.name); // populate of Organization (not scoped)
    });

    it('TEN-02: an unmatched populate of the tenant-scoped ResumeVersion is refused', async () => {
      const Resume = require('../../src/modules/resumes/resume.model');
      const { user, organization } = await createUserWithOrg(mongoose);
      const version = await insertRaw(mongoose, 'ResumeVersion', { orgId: organization.id, resumeId: null, rawText: null });
      const resume = await insertRaw(mongoose, 'Resume', {
        orgId: organization.id, userId: user.id, title: 'r', source: 'manual', status: 'parsed', currentVersionId: version._id,
      });

      await expect(Resume.findOne({ _id: resume._id, orgId: organization.id }).populate('currentVersionId').exec()).rejects.toThrow(
        refused('find', 'ResumeVersion')
      );
    });

    it('TEN-02: resumeRepository.findByIdScoped joins its own version and never another tenant\'s', async () => {
      const resumeRepository = require('../../src/modules/resumes/resume.repository');
      const a = await createUserWithOrg(mongoose);
      const b = await createUserWithOrg(mongoose);
      const ownVersion = await insertRaw(mongoose, 'ResumeVersion', {
        orgId: a.organization.id, resumeId: null, rawText: null, structuredData: { summary: 'own', skills: [] },
      });
      const foreignVersion = await insertRaw(mongoose, 'ResumeVersion', {
        orgId: b.organization.id, resumeId: null, rawText: null, structuredData: { summary: 'foreign', skills: [] },
      });
      const base = { orgId: a.organization.id, userId: a.user.id, source: 'manual', status: 'parsed' };
      const good = await insertRaw(mongoose, 'Resume', { ...base, title: 'good', currentVersionId: ownVersion._id });
      // A corrupted pointer into another tenant: the match must keep it out.
      const corrupt = await insertRaw(mongoose, 'Resume', { ...base, title: 'corrupt', currentVersionId: foreignVersion._id });

      const found = await resumeRepository.findByIdScoped(a.organization.id, good._id);
      expect(found.currentVersionId.structuredData.summary).toBe('own');

      const guarded = await resumeRepository.findByIdScoped(a.organization.id, corrupt._id);
      expect(guarded.currentVersionId).toBeNull();
    });
  });
});
