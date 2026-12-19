// Defense-in-depth, NOT the primary isolation mechanism. The primary
// mechanism is a team convention: every repository method takes `orgId` as
// its mandatory first argument. This plugin is the safety net for when that
// convention slips — it throws instead of silently leaking another tenant's
// data, because a loud error during development is infinitely cheaper than
// a quiet cross-tenant data leak in production.
//
// Mongoose 9 calls pre-hooks WITHOUT a `next` callback: a hook refuses by
// throwing and allows by returning. The previous version called `next()` and
// so threw "next is not a function" on every query (TEN-01).
//
// What is covered, and how (rules for new code are in docs/INTEGRATION_TESTING.md):
//   - query methods below: the filter must contain orgId, or the query must
//     pass { allowCrossTenant: true }. findById, findByIdAndUpdate and exists
//     are covered because Mongoose runs them as findOne / findOneAndUpdate.
//   - populate: runs a `find` on the referenced model, so populating a scoped
//     model is refused unless the populate carries `match: { orgId }`
//     (TEN-02; test/populateScoping.test.js enforces this statically).
//   - bulkWrite, insertMany, aggregate: these never run query middleware, so
//     they get their own guards below, with NO opt-out.
//   - create() / save(): not guarded here; `orgId` is `required: true` on
//     every scoped schema, so validation rejects a document without one.
const SCOPED_QUERY_METHODS = [
  'find', 'findOne', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace',
  'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany', 'countDocuments', 'distinct',
];

// bulkWrite op types whose `filter` selects existing documents.
const FILTERED_BULK_OPS = ['updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany'];

/**
 * @param {string} method
 * @param {any} modelName
 */
function refuseQuery(method, modelName) {
  return new Error(
    `Refusing to run ${method} on ${modelName} without an orgId filter. ` +
    `Pass { allowCrossTenant: true } explicitly if this query is intentionally global ` +
    `(e.g. looking up a user's own memberships across all their orgs).`
  );
}

// The bulk and aggregate guards have no allowCrossTenant opt-out on purpose:
// no caller needs one, and an option Mongoose does not know may be forwarded
// to the server. Intentionally global bulk work belongs on Model.collection
// (the native driver), where it is explicit and easy to find in review.
/**
 * @param {string} method
 * @param {any} modelName
 * @param {string} reason
 */
function refuseModelOp(method, modelName, reason) {
  return new Error(
    `Refusing to run ${method} on ${modelName}: ${reason}. ` +
    `Every ${method} on a tenant-scoped model must be scoped to one tenant by hand ` +
    `(see backend/src/plugins/tenantScope.plugin.js).`
  );
}

/**
 * @param {{ [x: string]: { filter: { orgId: any; }; }; insertOne?: any; }} op
 */
function bulkOpHasOrgId(op) {
  const [type] = Object.keys(op);
  if (type === 'insertOne') return { type, ok: Boolean(op.insertOne?.document?.orgId) };
  if (FILTERED_BULK_OPS.includes(type)) return { type, ok: Boolean(op[type]?.filter?.orgId) };
  return { type, ok: false }; // an op type we do not know is not assumed safe
}

module.exports = function tenantScopePlugin(/** @type {{ pre: (arg0: string, arg1: { (): void; (ops: any): void; (docs: any): void; (): void; }) => void; }} */ schema) {
  for (const method of SCOPED_QUERY_METHODS) {
    schema.pre(method, function () {
      const filter = this.getFilter();
      if (!filter.orgId && !this.getOptions().allowCrossTenant) {
        throw refuseQuery(method, this.model.modelName);
      }
    });
  }

  // `this` is the Model for these two.
  schema.pre('bulkWrite', function (/** @type {any[]} */ ops) {
    ops.forEach((/** @type {any} */ op, /** @type {any} */ index) => {
      const { type, ok } = bulkOpHasOrgId(op);
      if (!ok) throw refuseModelOp('bulkWrite', this.modelName, `operation ${index} (${type}) has no orgId`);
    });
  });

  schema.pre('insertMany', function (/** @type {any} */ docs) {
    const list = Array.isArray(docs) ? docs : [docs];
    list.forEach((doc, index) => {
      if (!doc?.orgId) throw refuseModelOp('insertMany', this.modelName, `document ${index} has no orgId`);
    });
  });

  // `this` is the Aggregate. Only the FIRST stage is checked, because a $match
  // there is what limits every later stage to one tenant. A later $lookup or
  // $unionWith into another scoped collection must scope itself; that cannot
  // be checked here and is a review rule (docs/INTEGRATION_TESTING.md).
  schema.pre('aggregate', function () {
    const [first] = this.pipeline();
    if (!first?.$match?.orgId) {
      throw refuseModelOp('aggregate', this.model().modelName, 'the first pipeline stage must be a $match on orgId');
    }
  });
};
