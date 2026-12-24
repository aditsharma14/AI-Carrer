const Organization = require('./organization.model');

// Repositories only talk to Mongoose — no business logic, no HTTP knowledge.
// Organization itself isn't tenant-scoped (it IS the tenant), so unlike every
// other repository in this app, these methods don't take an orgId filter.
module.exports = {
  /**
   * @param {{ name?: string | RegExp | undefined; plan?: RegExp | "free" | "starter" | "growth" | "enterprise" | undefined; settings?: { allowSeekerSelfSignup?: boolean | undefined; } | { allowSeekerSelfSignup?: boolean | undefined; } | { [x: string]: unknown; allowSeekerSelfSignup?: boolean | undefined; } | null | undefined; createdAt?: import("mongoose").DateQueryTypeCasting | undefined; updatedAt?: import("mongoose").DateQueryTypeCasting | undefined; _id?: import("mongoose").ObjectIdQueryTypeCasting | undefined; }} data
   * @param {{ session?: import('mongoose').ClientSession }} param1
   */
  async create(data, { session } = {}) {
    const [organization] = await Organization.create([data], { session });
    return organization;
  },
  /**
   * @param {any} orgId
   */
  findById(orgId) {
    return Organization.findById(orgId);
  },
  /**
   * @param {any} orgId
   * @param {import("mongoose").UpdateQuery<{ name: string; plan: "free" | "starter" | "growth" | "enterprise"; settings?: { allowSeekerSelfSignup: boolean; } | null | undefined; } & import("mongoose").DefaultTimestampProps> | undefined} updates
   * @param {{ session?: import('mongoose').ClientSession }} options
   */
  updateById(orgId, updates, { session } = {}) {
    return Organization.findByIdAndUpdate(orgId, updates, { returnDocument: 'after', session });
  },
  // Serializes membership changes for one organization: inside a transaction, a second caller's write to the same document conflicts,
  // and the driver runs that transaction again after the first has committed.
  /**
   * @param {any} orgId
   * @param {{ session?: import('mongoose').ClientSession }} param1
   */
  lockMembership(orgId, { session } = {}) {
    return Organization.updateOne({ _id: orgId }, { $inc: { membershipRevision: 1 } }, { session });
  },
};
