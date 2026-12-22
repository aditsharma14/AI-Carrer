const { z } = require('zod');

// Shared building blocks for the request schemas (audit round 1, M3).
//
// An id that comes from the client must be a string of 24 hexadecimal digits, nothing else. z.string() alone would let `{ "$in": [...] }`
// (a JSON body) or a bare "abc" reach a Mongo filter or Mongoose's cast; this refuses both with a 400 before any query is built. A
// query-string value is always text (Express's `simple` parser), a body value can be anything JSON can hold, and z.string() rejects the
// objects and arrays.
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'must be an id');

// A cursor made by lib/pagination.js: base64url text. (Its content is decoded and checked again where it is used.)
const cursor = z.string().regex(/^[A-Za-z0-9_-]*$/, 'not a valid cursor');

module.exports = { objectId, cursor };
