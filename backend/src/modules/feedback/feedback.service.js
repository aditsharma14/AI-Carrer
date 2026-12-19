const logger = require('../../config/logger');
const feedbackRepository = require('./feedback.repository');

// The caller's organization and user come from the authenticated request, never from the body.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {{ message: string, rating?: number, page?: string }} input
 */
async function submit(orgId, userId, { message, rating, page }) {
  const text = message.trim();
  const saved = await feedbackRepository.create(orgId, userId, { message: text, rating, page });
  // Also a log line: on the public demo the accounts (and their rows) are erased every night, and this is how the operator still reads what
  // visitors said. The line carries the text, the rating and the page, and no name or address.
  logger.info('feedback.received', { rating, page, message: text });
  return { id: String(saved._id) };
}

/**
 * @param {any} orgId
 */
async function list(orgId) {
  const rows = await feedbackRepository.listByOrg(orgId);
  return { items: rows.map((r) => ({ id: String(r._id), message: r.message, rating: r.rating ?? null, page: r.page ?? null, createdAt: r.createdAt })) };
}

module.exports = { submit, list };
