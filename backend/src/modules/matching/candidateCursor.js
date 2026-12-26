const ApiError = require('../../lib/ApiError');
const { decodeCursor } = require('../../lib/pagination');

// The cursor says where the page ended: in the scored part (the last score and id, and how many rows came before, which is the rank) or in the
// part nobody has scored (the usual createdAt + id cursor). It comes from the client, so anything else is a 400.
/**
 * @param {unknown} raw
 * @returns {{ p: 'r', score: number, id: string, n: number, v?: string } | { p: 'u', cursor?: string, v?: string } | null}
 */
function decodeCandidateCursor(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
    if (parsed?.v !== undefined && typeof parsed.v !== 'string') throw ApiError.badRequest('Invalid cursor');
    if (parsed?.p === 'r' && Number.isFinite(parsed.score) && /^[0-9a-fA-F]{24}$/.test(parsed.id) && Number.isInteger(parsed.n) && parsed.n >= 0) return parsed;
    if (parsed?.p === 'u' && (parsed.cursor === undefined || typeof parsed.cursor === 'string')) {
      if (parsed.cursor !== undefined) decodeCursor(parsed.cursor); // throws 400 when it is not one of ours
      return parsed;
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
  }
  throw ApiError.badRequest('Invalid cursor');
}
/** @param {object} state */
const encodeCandidateCursor = (state) => Buffer.from(JSON.stringify(state), 'utf8').toString('base64url');

module.exports = { decodeCandidateCursor, encodeCandidateCursor };
