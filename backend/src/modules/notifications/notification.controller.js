const ApiError = require('../../lib/ApiError');
const notificationRepository = require('./notification.repository');

// A person's own notifications (ADR 0039). Every call is keyed by the caller's user id; nothing takes a user id from the request.
/**
 * @param {any} n
 */
const shape = (n) => ({ id: String(n._id), type: n.type, message: n.message, link: n.link ?? null, read: Boolean(n.readAt), createdAt: n.createdAt });

/**
 * @param {any} req
 * @param {any} res
 */
async function list(req, res) {
  const page = await notificationRepository.listForUser(req.user.id, req.query);
  res.status(200).json({ items: page.items.map(shape), nextCursor: page.nextCursor });
}

/**
 * @param {any} req
 * @param {any} res
 */
async function unreadCount(req, res) {
  res.status(200).json({ count: await notificationRepository.countUnread(req.user.id) });
}

/**
 * @param {any} req
 * @param {any} res
 */
async function markRead(req, res) {
  if (!(await notificationRepository.markRead(req.user.id, req.params.notificationId))) throw ApiError.notFound('Notification');
  res.status(204).end();
}

/**
 * @param {any} req
 * @param {any} res
 */
async function markAllRead(req, res) {
  await notificationRepository.markAllRead(req.user.id);
  res.status(204).end();
}

module.exports = { list, unreadCount, markRead, markAllRead };
