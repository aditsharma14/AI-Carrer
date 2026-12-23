// The job's own lifecycle, as data (ADR 0036). A draft is published, an open job is closed, a closed job can be reopened.
// Nothing goes back to draft once it has been open: applications may already point at it, and a "draft" hides it from the seeker.
// Setting the status a job already has is not a transition and is always accepted.
const JOB_STATUSES = ['draft', 'open', 'closed'];

const JOB_TRANSITIONS = {
  draft: ['open'],
  open: ['closed'],
  closed: ['open'],
};

/**
 * @param {string} from
 * @returns {string[]}
 */
function allowedJobNext(from) {
  return /** @type {any} */ (JOB_TRANSITIONS)[from] || [];
}

/**
 * @param {string} from
 * @param {string} to
 */
function canMoveJob(from, to) {
  return from === to || allowedJobNext(from).includes(to);
}

module.exports = { JOB_STATUSES, JOB_TRANSITIONS, allowedJobNext, canMoveJob };
