const crypto = require('crypto');
const { makeLogger } = require('../config/logger');
const { runWithRequestId } = require('../lib/requestContext');

// Runs first in the chain (see app.js) so every middleware and controller
// after it can log with the same requestId — that's what lets you grep one
// request's entire story out of production logs.
module.exports = function requestId(/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) {
  req.requestId = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('x-request-id', req.requestId);
  req.log = makeLogger(req.requestId);
  runWithRequestId(req.requestId, next); // everything downstream of this middleware can read the id (lib/requestContext)
};
