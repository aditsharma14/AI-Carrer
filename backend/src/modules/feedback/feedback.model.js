const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// A note a signed-in person leaves from the in-app feedback widget. Belongs to the organization they were acting in and to them: it is
// exported with their data and erased with their account (accountData.inventory.js). The text is voluntary free text; the privacy page
// says so. Rating is optional, 1 to 5.
const feedbackSchema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    message: { type: String, required: true, maxlength: 2000 },
    rating: { type: Number, min: 1, max: 5 },
    page: { type: String, maxlength: 200 },
  },
  { timestamps: true }
);

feedbackSchema.index({ orgId: 1, createdAt: -1 });

feedbackSchema.plugin(tenantScopePlugin);

module.exports = model('Feedback', feedbackSchema);
