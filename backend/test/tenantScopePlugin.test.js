import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Mongoose } = require('mongoose');
const tenantScopePlugin = require('../src/plugins/tenantScope.plugin');

// TEN-01 / M1.1 unit tests for the tenant-isolation plugin.
//
// These run Mongoose's REAL middleware dispatch on a private, never-connected
// Mongoose instance with bufferCommands off. Nothing is mocked:
//   - a call the plugin ALLOWS gets past every pre-hook and then fails with
//     Mongoose's own "before initial connection" error;
//   - a call the plugin REFUSES fails with the plugin's error instead.
// So the error message tells us exactly what the hook decided, without a
// database. The same behaviour is proven against a real MongoDB by
// test/integration/tenantPlugin.test.js (CI).

const NOT_CONNECTED = /before initial connection is complete/;
const refused = (method, model = 'Scoped') => new RegExp(`Refusing to run ${method} on ${model} without an orgId`);

let mongoose;
let Scoped;
let Unscoped;
let orgId;

beforeAll(() => {
  mongoose = new Mongoose();
  mongoose.set('bufferCommands', false);
  const fields = { orgId: mongoose.Schema.Types.ObjectId, name: String, n: Number };

  const scopedSchema = new mongoose.Schema(fields);
  scopedSchema.plugin(tenantScopePlugin);
  Scoped = mongoose.model('Scoped', scopedSchema);

  // Control: a model without the plugin must be untouched by it.
  Unscoped = mongoose.model('Unscoped', new mongoose.Schema(fields));
  orgId = new mongoose.Types.ObjectId();
});

// Every filter-bearing query method the plugin guards, as (filter, options) => promise.
const QUERY_METHODS = {
  find: (M, f, o) => M.find(f, null, o).exec(),
  findOne: (M, f, o) => M.findOne(f, null, o).exec(),
  findOneAndUpdate: (M, f, o) => M.findOneAndUpdate(f, { $set: { n: 1 } }, o).exec(),
  findOneAndDelete: (M, f, o) => M.findOneAndDelete(f, o).exec(),
  findOneAndReplace: (M, f, o) => M.findOneAndReplace(f, { name: 'x' }, o).exec(),
  updateOne: (M, f, o) => M.updateOne(f, { $set: { n: 1 } }, o).exec(),
  updateMany: (M, f, o) => M.updateMany(f, { $set: { n: 1 } }, o).exec(),
  replaceOne: (M, f, o) => M.replaceOne(f, { name: 'x' }, o).exec(),
  deleteOne: (M, f, o) => M.deleteOne(f, o).exec(),
  deleteMany: (M, f, o) => M.deleteMany(f, o).exec(),
  countDocuments: (M, f, o) => M.countDocuments(f, o).exec(),
  distinct: (M, f, o) => M.distinct('name', f, o).exec(),
};

describe('tenantScope plugin: query methods (TEN-01)', () => {
  for (const [method, run] of Object.entries(QUERY_METHODS)) {
    describe(method, () => {
      it('allows a query filtered by orgId (no "next is not a function")', async () => {
        await expect(run(Scoped, { orgId }, {})).rejects.toThrow(NOT_CONNECTED);
      });

      it('refuses a query without orgId', async () => {
        await expect(run(Scoped, { name: 'a' }, {})).rejects.toThrow(refused(method));
      });

      it('allows a query without orgId when { allowCrossTenant: true } is passed', async () => {
        await expect(run(Scoped, { name: 'a' }, { allowCrossTenant: true })).rejects.toThrow(NOT_CONNECTED);
      });

      it('does not touch a model without the plugin', async () => {
        await expect(run(Unscoped, { name: 'a' }, {})).rejects.toThrow(NOT_CONNECTED);
      });
    });
  }

  it('keeps the exact refusal message, including how to opt out', async () => {
    await expect(Scoped.findOne({ name: 'a' }).exec()).rejects.toThrow(
      'Refusing to run findOne on Scoped without an orgId filter. ' +
        'Pass { allowCrossTenant: true } explicitly if this query is intentionally global ' +
        "(e.g. looking up a user's own memberships across all their orgs)."
    );
  });

  it('guards the helpers built on the guarded methods (findById, findByIdAndUpdate, exists)', async () => {
    const id = new mongoose.Types.ObjectId();
    await expect(Scoped.findById(id).exec()).rejects.toThrow(refused('findOne'));
    await expect(Scoped.findByIdAndUpdate(id, { n: 1 }).exec()).rejects.toThrow(refused('findOneAndUpdate'));
    await expect(Scoped.exists({ name: 'a' }).exec()).rejects.toThrow(refused('findOne'));
  });

  it('guards find().distinct() chains, the form resume.repository.js uses', async () => {
    await expect(Scoped.find({ name: 'a' }).distinct('_id').exec()).rejects.toThrow(refused('distinct'));
    await expect(Scoped.find({ orgId }).distinct('_id').exec()).rejects.toThrow(NOT_CONNECTED);
  });
});

// bulkWrite, insertMany and aggregate never run query middleware, so the
// plugin registers model-level guards for them. They have NO allowCrossTenant
// opt-out: no caller needs one today, and an intentionally global bulk or
// aggregate operation should go through Model.collection (the native driver),
// where it is explicit and easy to find in review.
describe('tenantScope plugin: bulkWrite', () => {
  it('allows ops that all carry orgId (the form matching.repository.js uses)', async () => {
    const ops = [
      { updateOne: { filter: { orgId, name: 'a' }, update: { $set: { orgId, n: 1 } }, upsert: true } },
      { insertOne: { document: { orgId, name: 'b' } } },
      { deleteMany: { filter: { orgId, n: 0 } } },
    ];
    await expect(Scoped.bulkWrite(ops)).rejects.toThrow(NOT_CONNECTED);
  });

  it('refuses an update op whose filter has no orgId', async () => {
    const ops = [
      { updateOne: { filter: { orgId, name: 'a' }, update: { $set: { n: 1 } } } },
      { updateOne: { filter: { name: 'b' }, update: { $set: { n: 1 } } } },
    ];
    await expect(Scoped.bulkWrite(ops)).rejects.toThrow(/Refusing to run bulkWrite on Scoped: operation 1 \(updateOne\) has no orgId/);
  });

  it('refuses an insertOne whose document has no orgId', async () => {
    await expect(Scoped.bulkWrite([{ insertOne: { document: { name: 'x' } } }])).rejects.toThrow(
      /operation 0 \(insertOne\) has no orgId/
    );
  });

  it('refuses unscoped delete and replace ops', async () => {
    await expect(Scoped.bulkWrite([{ deleteMany: { filter: {} } }])).rejects.toThrow(/\(deleteMany\) has no orgId/);
    await expect(Scoped.bulkWrite([{ replaceOne: { filter: { name: 'a' }, replacement: { orgId } } }])).rejects.toThrow(
      /\(replaceOne\) has no orgId/
    );
  });

  it('does not touch a model without the plugin', async () => {
    await expect(Unscoped.bulkWrite([{ deleteMany: { filter: {} } }])).rejects.toThrow(NOT_CONNECTED);
  });
});

describe('tenantScope plugin: insertMany', () => {
  it('allows documents that all carry orgId', async () => {
    await expect(Scoped.insertMany([{ orgId, name: 'a' }, { orgId, name: 'b' }])).rejects.toThrow(NOT_CONNECTED);
  });

  it('refuses when any document has no orgId', async () => {
    await expect(Scoped.insertMany([{ orgId, name: 'a' }, { name: 'b' }])).rejects.toThrow(
      /Refusing to run insertMany on Scoped: document 1 has no orgId/
    );
  });

  it('does not touch a model without the plugin', async () => {
    await expect(Unscoped.insertMany([{ name: 'b' }])).rejects.toThrow(NOT_CONNECTED);
  });
});

describe('tenantScope plugin: aggregate', () => {
  it('allows a pipeline whose first stage is a $match on orgId', async () => {
    await expect(Scoped.aggregate([{ $match: { orgId, n: 1 } }, { $group: { _id: '$name' } }]).exec()).rejects.toThrow(
      NOT_CONNECTED
    );
  });

  it('refuses a pipeline that does not start with a $match on orgId', async () => {
    await expect(Scoped.aggregate([{ $group: { _id: '$name' } }]).exec()).rejects.toThrow(
      /Refusing to run aggregate on Scoped: the first pipeline stage must be a \$match on orgId/
    );
    await expect(Scoped.aggregate([{ $match: { n: 1 } }]).exec()).rejects.toThrow(/first pipeline stage/);
    await expect(Scoped.aggregate([{ $sort: { n: 1 } }, { $match: { orgId } }]).exec()).rejects.toThrow(/first pipeline stage/);
    await expect(Scoped.aggregate([]).exec()).rejects.toThrow(/first pipeline stage/);
  });

  it('does not touch a model without the plugin', async () => {
    await expect(Unscoped.aggregate([{ $group: { _id: '$name' } }]).exec()).rejects.toThrow(NOT_CONNECTED);
  });
});

// Mutation survivors of the nightly run (tenantScope.plugin.js 82.28 percent), each pinned here.
describe('tenantScope plugin: bulkWrite, every op type and every malformed op', () => {
  const filtered = () => ({
    updateOne: { filter: { orgId, a: 1 }, update: { $set: { n: 1 } } },
    updateMany: { filter: { orgId, a: 1 }, update: { $set: { n: 1 } } },
    replaceOne: { filter: { orgId, a: 1 }, replacement: { orgId, n: 1 } },
    deleteOne: { filter: { orgId, a: 1 } },
    deleteMany: { filter: { orgId, a: 1 } },
  });

  for (const type of ['updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany']) {
    it(`${type}: allowed with an orgId filter, refused without one`, async () => {
      const body = filtered()[type];
      await expect(Scoped.bulkWrite([{ [type]: body }])).rejects.toThrow(NOT_CONNECTED);
      await expect(Scoped.bulkWrite([{ [type]: { ...body, filter: { a: 1 } } }])).rejects.toThrow(
        new RegExp(`operation 0 \\(${type}\\) has no orgId`)
      );
    });
  }

  it('an op type it does not know is refused even when it carries an orgId filter', async () => {
    await expect(Scoped.bulkWrite([{ frobnicate: { filter: { orgId } } }])).rejects.toThrow(/operation 0 \(frobnicate\) has no orgId/);
  });

  it('a malformed op is refused with the usual message, not a TypeError', async () => {
    await expect(Scoped.bulkWrite([{ insertOne: {} }])).rejects.toThrow(/operation 0 \(insertOne\) has no orgId/);
    await expect(Scoped.bulkWrite([{ insertOne: undefined }])).rejects.toThrow(/operation 0 \(insertOne\) has no orgId/);
    await expect(Scoped.bulkWrite([{ updateOne: {} }])).rejects.toThrow(/operation 0 \(updateOne\) has no orgId/);
    await expect(Scoped.bulkWrite([{ updateOne: undefined }])).rejects.toThrow(/operation 0 \(updateOne\) has no orgId/);
  });

  it('keeps the exact refusal message of the model-level guards', async () => {
    await expect(Scoped.bulkWrite([{ deleteMany: { filter: {} } }])).rejects.toThrow(
      'Refusing to run bulkWrite on Scoped: operation 0 (deleteMany) has no orgId. ' +
        'Every bulkWrite on a tenant-scoped model must be scoped to one tenant by hand ' +
        '(see backend/src/plugins/tenantScope.plugin.js).'
    );
  });
});

describe('tenantScope plugin: insertMany edge cases', () => {
  it('a single document that is not wrapped in an array is checked too', async () => {
    await expect(Scoped.insertMany({ name: 'x' })).rejects.toThrow(/Refusing to run insertMany on Scoped: document 0 has no orgId/);
    await expect(Scoped.insertMany({ orgId, name: 'x' })).rejects.toThrow(NOT_CONNECTED);
  });

  it('a null or undefined entry is refused with the usual message, not a TypeError', async () => {
    await expect(Scoped.insertMany([null])).rejects.toThrow(/document 0 has no orgId/);
    await expect(Scoped.insertMany([{ orgId }, undefined])).rejects.toThrow(/document 1 has no orgId/);
  });
});
