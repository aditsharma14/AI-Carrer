const notificationService = require('../notifications/notification.service');

module.exports = {
  // The job's creator is told once per application: the dedupeKey makes a repeated delivery return the existing notification.
  /**
   * @param {{ orgId: any, payload: any }} param0
   */
  'application.created': async ({ orgId, payload }) =>
    notificationService.notify(orgId, payload.recruiterUserId, {
      type: 'application_received',
      message: 'A candidate applied to one of your jobs.',
      link: `/app/jobs/${payload.jobId}`,
      // An application that was withdrawn and made again is the same row; `round` (how many moves it has had) keeps the second
      // notification from being swallowed as a repeat of the first.
      dedupeKey: `application:${payload.applicationId}${payload.round > 1 ? `:${payload.round}` : ''}`,
    }),

  // The recruiter is told when a candidate withdraws (no name: the screen they open shows who is still in).
  /**
   * @param {{ orgId: any, payload: any }} param0
   */
  'application.withdrawn': async ({ orgId, payload }) =>
    notificationService.notify(orgId, payload.recruiterUserId, {
      type: 'application_withdrawn',
      message: 'A candidate withdrew their application to one of your jobs.',
      link: `/app/jobs/${payload.jobId}`,
      dedupeKey: `application-withdrawn:${payload.applicationId}:${payload.round ?? 0}`,
    }),

  // The candidate is told when a recruiter moves their application. The notification belongs to the candidate's own organization, says
  // the job and the new status and names nobody; one per move (`round` is how many moves the application has had).
  /**
   * @param {{ orgId: any, payload: any }} param0
   */
  'application.status_changed': async ({ payload }) =>
    notificationService.notify(payload.candidateOrgId, payload.candidateUserId, {
      type: 'application_status',
      message: `Your application to ${payload.jobTitle} is now ${payload.status.charAt(0).toUpperCase()}${payload.status.slice(1)}.`,
      link: '/app/applications',
      dedupeKey: `application-status:${payload.applicationId}:${payload.round}`,
    }),
};
