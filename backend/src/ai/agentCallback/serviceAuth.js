'use strict';
// Verifies the HMAC the Python service puts on a call into Node: the same scheme Node uses toward the service (ai/serviceClient.js), so one
// implementation of the format. The path is part of what is signed, so a signature made for a /v1/... call to the service cannot be
// replayed against this endpoint, and the other way round.
const crypto = require('node:crypto');

const SKEW_SECONDS = 60;

/**
 * @param {{ secret: any, method: any, path: any, rawBody: any, header: any, nowSeconds?: any }} param0
 */
function verifyServiceAuth({ secret, method, path, rawBody, header, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (!secret || typeof header !== 'string') return false;
  const m = /^v1\.(\d{1,12})\.([0-9a-f]{64})$/.exec(header);
  if (!m) return false;
  const timestamp = Number(m[1]);
  if (Math.abs(nowSeconds - timestamp) > SKEW_SECONDS) return false;
  const digest = crypto.createHash('sha256').update(rawBody || Buffer.alloc(0)).digest('hex');
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${method.toUpperCase()}.${path}.${digest}`).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(m[2], 'hex'));
}

module.exports = { verifyServiceAuth, SKEW_SECONDS };
