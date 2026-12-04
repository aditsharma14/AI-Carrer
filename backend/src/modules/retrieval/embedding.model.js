const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// One embedded chunk of a resume version or a job (RAG-01). Tenant-scoped like everything
// else: orgId is the OWNER's organization (a resume version lives in the candidate's own
// organization, a job in the recruiter's). The vector is a Float32 buffer (4 bytes per
// dimension, about a third of the size of a BSON array of doubles).
//
// `model` is the embedding model that produced the vector ("provider/model-name"). Vectors
// from different models are never comparable, so every query filters on the CURRENT model
// and dimension; rows from another model are simply ignored until a backfill replaces them.
const embeddingSchema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    ownerType: { type: String, enum: ['resumeVersion', 'job'], required: true },
    ownerId: { type: Schema.Types.ObjectId, required: true },
    chunkIndex: { type: Number, required: true },
    chunkType: { type: String, required: true },
    text: { type: String, required: true },
    contentHash: { type: String, required: true },
    model: { type: String, required: true },
    dimension: { type: Number, required: true },
    vector: { type: Buffer, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// The idempotency key: the same chunk of the same owner under the same model is stored once.
embeddingSchema.index({ ownerType: 1, ownerId: 1, chunkIndex: 1, model: 1, contentHash: 1 }, { unique: true });
// Serves the search: one tenant, one kind of owner, one model.
embeddingSchema.index({ orgId: 1, ownerType: 1, model: 1, ownerId: 1 });

embeddingSchema.plugin(tenantScopePlugin);

module.exports = model('Embedding', embeddingSchema);
