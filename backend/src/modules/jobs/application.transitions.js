// The hiring pipeline as data. An application moves one step forward at a time,
// and can be rejected from any stage that is not final. `hired` and `rejected`
// are final: reopening a candidate is a decision for a later milestone, not
// something an accidental click should do.
//
// These are the values of the existing Application.status enum, unchanged.
const STATUSES = ['applied', 'screening', 'interviewing', 'offered', 'hired', 'rejected'];

const TRANSITIONS = {
  applied: ['screening', 'rejected'],
  screening: ['interviewing', 'rejected'],
  interviewing: ['offered', 'rejected'],
  offered: ['hired', 'rejected'],
  hired: [],
  rejected: [],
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

module.exports = { STATUSES, TRANSITIONS, allowedNext, canTransition };
