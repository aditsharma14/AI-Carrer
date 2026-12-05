const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// A goal the user approved the career coach to save for them (the coach's one write tool, saveGoal).
// It exists only because a person approved it: the run paused with the description, and the write ran once, in Node.
const coachingGoalSchema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, maxlength: 200 },
    why: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true }
);

coachingGoalSchema.index({ orgId: 1, userId: 1, createdAt: -1 });
coachingGoalSchema.plugin(tenantScopePlugin);

module.exports = model('CoachingGoal', coachingGoalSchema);
