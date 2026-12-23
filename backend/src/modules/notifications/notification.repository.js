const Notification = require('./notification.model');
const { cursorFilter, buildPage } = require('../../lib/pagination');

// A person's own notifications. They are written under whichever organization caused them, but a person reads them as one list, so
// these queries are cross-tenant on purpose (allowCrossTenant) and every filter holds the caller's own user id.
const OWN = /** @type {any} */ ({ allowCrossTenant: true });

module.exports = {
  /**
   * @param {any} userId
   * @param {{ cursor?: any, limit?: number }} param1
   */
  async listForUser(userId, { cursor, limit = 20 } = {}) {
    const docs = await Notification.find({ userId, ...cursorFilter(cursor) }, null, OWN).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return buildPage(docs, limit);
  },
  /**
   * @param {any} userId
   */
  countUnread(userId) {
    return Notification.countDocuments({ userId, readAt: null }, OWN);
  },
  // True when the notification is the caller's (read or not); marking a read one again changes nothing.
  /**
   * @param {any} userId
   * @param {any} notificationId
   */
  async markRead(userId, notificationId) {
    const mine = await Notification.findOne({ _id: notificationId, userId }, '_id', OWN).lean();
    if (!mine) return false;
    await Notification.updateOne(/** @type {any} */ ({ _id: notificationId, userId, readAt: null }), { $set: { readAt: new Date() } }, OWN);
    return true;
  },
  /**
   * @param {any} userId
   */
  markAllRead(userId) {
    return Notification.updateMany(/** @type {any} */ ({ userId, readAt: null }), { $set: { readAt: new Date() } }, OWN);
  },
};
