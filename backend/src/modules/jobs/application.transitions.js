// The hiring pipeline as data. An application moves one step forward at a time,
// and can be rejected from any stage that is not final. `hired` and `rejected`
// are final: reopening a candidate is a decision for a later milestone, not
// something an accidental click should do.
//
// `withdrawn` is the candidate's own exit (ADR 0038). It is final like `hired` and `rejected`, but only the candidate can set it
// (POST /applications/:id/withdraw): no recruiter move leads to it, so it is not in any TRANSITIONS list and not an allowed target of
// the pipeline route.
const STATUSES = ['applied', 'screening', 'interviewing', 'offered', 'hired', 'rejected', 'withdrawn'];
const RECRUITER_TARGETS = STATUSES.filter((status) => status !== 'withdrawn');
// Every stage that is not final: a candidate may leave from any of them, an offer included (that is how they decline it).
const WITHDRAWABLE = ['applied', 'screening', 'interviewing', 'offered'];

const TRANSITIONS = {
  applied: ['screening', 'rejected'],
  screening: ['interviewing', 'rejected'],
  interviewing: ['offered', 'rejected'],
  offered: ['hired', 'rejected'],
  hired: [],
  rejected: [],
  withdrawn: [],
};

/**
 * @param {string | number} from
 */
function allowedNext(from) {
  return /** @type {any} */ (TRANSITIONS)[from] || [];
}

/**
 * @param {any} from
 * @param {any} to
 */
function canTransition(from, to) {
  return allowedNext(from).includes(to);
}

/**
 * @param {string} status
 */
function canWithdraw(status) {
  return WITHDRAWABLE.includes(status);
}

module.exports = { STATUSES, RECRUITER_TARGETS, WITHDRAWABLE, TRANSITIONS, allowedNext, canTransition, canWithdraw };
