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
      link: `/jobs/${payload.jobId}`,
      dedupeKey: `application:${payload.applicationId}`,
    }),
};
