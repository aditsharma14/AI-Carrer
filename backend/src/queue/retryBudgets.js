// D2: the retry budget (BullMQ `attempts`) of every queue, explicit and in one place. Past its budget a job is final-failed:
// the AiJob row becomes `failed_needs_review` (the durable dead-letter record; `queue/replay.js` re-queues it on request).
// The values equal the old shared default (3), so this file changes no behaviour; the point is that a new queue cannot be added
// without choosing a budget (test/retryBudgets.test.js). A budget over MAX_ATTEMPTS needs a reason in this file.
const MAX_ATTEMPTS = 5;
const DEFAULT_ATTEMPTS = 3;
/** @type {Record<string, number>} */
const RETRY_BUDGETS = {
  'resume-parse': 3,
  'ats-score': 3,
  'job-matching': 3,
  'candidate-ranking': 3,
  'interview-generation': 3,
  'analytics-aggregation': 3,
  notification: 3,
  email: 3,
  'embed-resume-version': 3,
  'embed-job': 3,
};
/** @param {string} queueName */
const attemptsFor = (queueName) => RETRY_BUDGETS[queueName] ?? DEFAULT_ATTEMPTS;

module.exports = { RETRY_BUDGETS, attemptsFor, MAX_ATTEMPTS, DEFAULT_ATTEMPTS };
