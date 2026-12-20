// A request whose Content-Type header is not a media type at all (`;`, `application`, `/json`) makes the body parser's dependency (type-is /
// media-typer) throw a TypeError, which the app would answer as a 500 (found by Schemathesis, docs/evidence/schemathesis-2026-12-20.txt).
// That is the client's mistake, so say so: 400 for everyone, before any parser sees it. Only the shape `type/subtype` is checked; which types
// a route accepts stays the parsers' and the validators' business.
const ApiError = require('../lib/ApiError');

const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
// type "/" subtype, then optional "; name=value" parameters (value is a token or a quoted string).
const MEDIA_TYPE = new RegExp(`^${TOKEN}/${TOKEN}(?:\\s*;\\s*${TOKEN}=(?:${TOKEN}|"(?:[^"\\\\]|\\\\.)*"))*\\s*;?\\s*$`);

/**
 * @type {import('express').RequestHandler}
 */
function rejectMalformedContentType(req, res, next) {
  const value = req.headers['content-type'];
  if (value === undefined) return next();
  if (typeof value !== 'string' || !MEDIA_TYPE.test(value.trim()))
    return next(ApiError.badRequest('The Content-Type header is not a valid media type.'));
  // multipart needs a boundary: without one the upload parser (busboy) throws, which would be a 500.
  if (/^multipart\//i.test(value.trim()) && !/;\s*boundary=/i.test(value))
    return next(ApiError.badRequest('A multipart request needs a boundary in its Content-Type header.'));
  return next();
}

module.exports = { rejectMalformedContentType };
