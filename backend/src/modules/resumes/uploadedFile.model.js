const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// An uploaded resume file, stored ONCE, between the upload request and the worker
// that parses it (DATA-01). Only the file's id travels through the queue and the
// AiJob; before, the whole file (as base64) was copied into both, and into the AiJob
// document with no expiry.
//
// Retention (roadmap decision D3): the worker deletes the file as soon as it has been
// parsed (or the job has finally failed). `expiresAt` is the backstop for a file whose
// job never ran: MongoDB's TTL monitor removes the document 24 hours after creation.
// A file is at most 5 MB (the upload limit), well inside a document's 16 MB, so no
// separate file store is needed.
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

const uploadedFileSchema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    mimetype: { type: String, required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    expiresAt: { type: Date, required: true, default: () => new Date(Date.now() + DEFAULT_TTL_MS) },
  },
  { timestamps: true }
);

// expireAfterSeconds: 0 means "delete at the time stored in expiresAt".
uploadedFileSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

uploadedFileSchema.plugin(tenantScopePlugin);

module.exports = model('UploadedFile', uploadedFileSchema);
