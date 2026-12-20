const Notification = require('./notification.model');
const { enqueueJob, QUEUE_NAMES } = require('../../queue/queues');

// Talks to the model directly, no repository — same internal-infra
// exception as audit.service.js. Every other module calls notify() rather
// than touching Notification directly.
//
// dedupeKey makes the call idempotent: a retried or re-delivered job that calls
// notify() again with the same key gets the existing notification back and nothing
// is queued a second time.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {{ type: any, message: any, link?: any, dedupeKey: any }} param2
 */
async function notify(orgId, userId, { type, message, link = null, dedupeKey }) {
  let notification;
  try {
    notification = await Notification.create({ orgId, userId, type, message, link, dedupeKey });
  } catch (err) {
    if (/** @type {any} */ (err).code === 11000 && dedupeKey) return Notification.findOne({ orgId, userId, dedupeKey });
    throw err;
  }

  // Fire-and-forget into the queue, not awaited inline — queueing a
  // notification job is itself nearly instant; it's the worker side
  // (queue/processors/notification.processor.js) that would do anything
  // slower, like a push notification or websocket emit, later.
  await enqueueJob(QUEUE_NAMES.NOTIFICATION, 'deliver', { notificationId: String(notification._id) });

  return notification;
}

module.exports = { notify };
