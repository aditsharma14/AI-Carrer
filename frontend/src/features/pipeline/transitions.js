// The hiring pipeline, mirrored from the backend (backend/src/modules/jobs/
// application.transitions.js), which is the source of truth and enforces it.
// This copy only decides which moves the UI offers. backend/test/uiApiContract.test.js
// fails if the two ever differ.
export const STATUSES = ['applied', 'screening', 'interviewing', 'offered', 'hired', 'rejected'];

export const TRANSITIONS = {
  applied: ['screening', 'rejected'],
  screening: ['interviewing', 'rejected'],
  interviewing: ['offered', 'rejected'],
  offered: ['hired', 'rejected'],
  hired: [],
  rejected: [],
};

export const STATUS_LABEL = {
  applied: 'Applied',
  screening: 'Screening',
  interviewing: 'Interviewing',
  offered: 'Offered',
  hired: 'Hired',
  rejected: 'Rejected',
};

export const STATUS_VARIANT = {
  applied: 'neutral',
  screening: 'info',
  interviewing: 'info',
  offered: 'ai',
  hired: 'success',
  rejected: 'danger',
};

export function allowedNext(/** @type {any} */ status) {
  return /** @type {any} */ (TRANSITIONS)[status] || [];
}
