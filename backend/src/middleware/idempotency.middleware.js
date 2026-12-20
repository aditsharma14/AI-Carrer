const crypto = require('node:crypto');
const repo = require('../modules/idempotency/idempotency.repository');
const ApiError = require('../lib/ApiError');

// Idempotency-Key for unsafe POSTs (task 13). With the header, a retry of the SAME request returns the stored response (header
// `Idempotent-Replay: true`) instead of doing the work twice; the same key with a different body is refused (422); the same key while
// the first request is still running is 409 with Retry-After. Without the header nothing changes. A 5xx is not stored (the key is
// released so the client's retry runs); 2xx and 4xx are stored, because a 4xx will be the same on a retry.
const KEY = /^[A-Za-z0-9_-]{8,128}$/;
const LOCK_MS = 60_000;

function idempotent({ now = Date.now } = {}) {
  const middleware = async function idempotency(/** @type {{ get: (arg0: string) => any; tenant: { id: any; }; user: { id: any; }; method: any; baseUrl: any; path: any; body: any; }} */ req, /** @type {{ set: (arg0: string, arg1: string) => void; status: (arg0: number | null | undefined) => { (): any; new (): any; json: { (arg0: any): any; new (): any; }; }; json: { (body: any): any; bind?: any; }; statusCode: number; }} */ res, /** @type {import('express').NextFunction} */ next) {
    try {
      const key = req.get('Idempotency-Key');
      if (!key) return next();
      if (!KEY.test(key)) throw ApiError.badRequest('Idempotency-Key must be 8-128 characters of letters, digits, - or _');
      const orgId = req.tenant.id;
      const userId = req.user.id;
      const requestHash = crypto.createHash('sha256').update(`${req.method} ${req.baseUrl}${req.path}\n${JSON.stringify(req.body ?? {})}`).digest('hex');

      let owned = false;
      try {
        await repo.claim(orgId, userId, key, requestHash, new Date(now() + LOCK_MS));
        owned = true;
      } catch (err) {
        if (/** @type {any} */ (err).code !== 11000) throw err;
      }
      if (!owned) {
        const existing = await repo.find(orgId, userId, key);
        if (!existing) return idempotency(req, res, next); // it expired between the two reads: start over
        if (existing.requestHash !== requestHash) throw new ApiError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request.');
        if (existing.state === 'done') {
          res.set('Idempotent-Replay', 'true');
          return res.status(existing.response.status).json(existing.response.body);
        }
        const taken = await repo.takeOver(orgId, userId, key, new Date(now()), new Date(now() + LOCK_MS));
        if (!taken) {
          res.set('Retry-After', '1');
          throw ApiError.conflict('A request with this Idempotency-Key is still running.');
        }
      }

      // Store the response BEFORE sending it, so a client that retries the instant it hears back never finds 'in_progress'.
      const send = res.json.bind(res);
      res.json = (/** @type {any} */ body) => {
        const settle = res.statusCode >= 500 ? repo.release(orgId, userId, key) : repo.complete(orgId, userId, key, { status: res.statusCode, body });
        settle.catch(() => {}).then(() => send(body));
        return res;
      };
      return next();
    } catch (err) {
      return next(err);
    }
  };
  middleware.idempotent = true; // read by the OpenAPI builder (openapi/build.js) to document the Idempotency-Key header
  return middleware;
}

module.exports = { idempotent };
