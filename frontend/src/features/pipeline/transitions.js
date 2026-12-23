// The hiring pipeline, mirrored from the backend (backend/src/modules/jobs/
// application.transitions.js), which is the source of truth and enforces it.
// This copy only decides which moves the UI offers. backend/test/uiApiContract.test.js
// fails if the two ever differ.
export const STATUSES = [
  'applied',
  'screening',
  'interviewing',
  'offered',
  'hired',
  'rejected',
  'withdrawn',
];

export const TRANSITIONS = {
  applied: ['screening', 'rejected'],
  screening: ['interviewing', 'rejected'],
  interviewing: ['offered', 'rejected'],
  offered: ['hired', 'rejected'],
  hired: [],
  rejected: [],
  withdrawn: [], // only the candidate sets it (ADR 0038); a recruiter cannot move it either way
};

export const STATUS_LABEL = {
  applied: 'Applied',
  screening: 'Screening',
  interviewing: 'Interviewing',
  offered: 'Offered',
  hired: 'Hired',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

export const STATUS_VARIANT = {
  applied: 'neutral',
  screening: 'info',
  interviewing: 'info',
  offered: 'ai',
  hired: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};

export function allowedNext(/** @type {any} */ status) {
  return /** @type {any} */ (TRANSITIONS)[status] || [];
}
