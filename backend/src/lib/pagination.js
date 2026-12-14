// Cursor pagination over (createdAt, _id) instead of skip/limit.
//
// Why this matters: `Model.find().skip(10000).limit(20)` makes MongoDB walk
// past 10,000 documents before it can return the next 20 — that walk gets
// slower the deeper a tenant scrolls. A cursor encodes "the last document you
// saw" and the next query is `WHERE createdAt < lastSeen.createdAt`, which an
// index on createdAt serves directly, no walking required, regardless of depth.

const ApiError = require('./ApiError');

function encodeCursor(/** @type {any} */ doc) {
  if (!doc) return null;
  const payload = JSON.stringify({ createdAt: doc.createdAt, id: String(doc._id) });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

// A cursor comes from the client, so it is untrusted: anything that is not a
// cursor this module produced is a 400, never a 500 (API-05).
function decodeCursor(/** @type {any} */ cursor) {
  if (!cursor) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
  } catch {
    throw ApiError.badRequest('Invalid cursor');
  }
  const createdAt = new Date(payload?.createdAt);
  const validId = typeof payload?.id === 'string' && /^[0-9a-fA-F]{24}$/.test(payload.id);
  if (!payload || Number.isNaN(createdAt.getTime()) || !validId) throw ApiError.badRequest('Invalid cursor');
  return { createdAt, id: payload.id };
}

// Build the Mongo filter for "give me the page after this cursor."
// Tie-broken by _id in case two documents share the same createdAt millisecond.
function cursorFilter(/** @type {any} */ cursor) {
  const decoded = decodeCursor(cursor);
  if (!decoded) return {};
  return {
    $or: [
      { createdAt: { $lt: decoded.createdAt } },
      { createdAt: decoded.createdAt, _id: { $lt: decoded.id } },
    ],
  };
}

// Repositories fetch `limit + 1` documents; this turns that into a page plus
// "is there more." Fetching one extra row is cheaper than a separate COUNT query.
function buildPage(/** @type {any} */ docs, /** @type {any} */ limit) {
  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  return {
    items: page,
    nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
  };
}

module.exports = { encodeCursor, decodeCursor, cursorFilter, buildPage };
