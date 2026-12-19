// SERVE_FRONTEND_FROM_API=true: the API also serves the built React app (same origin, so the refresh cookie is first-party and
// COOKIE_SAMESITE=lax works with no proxy in between). Off by default. Used when a host cannot proxy /api/* from a separate static
// site (docs/DEPLOYMENT.md, "Single-service variant").
//
// Two pieces, mounted at two points in app.js:
//   assets()   BEFORE body parsing and rate limiting: serves files that exist (JS, CSS, images) so a page load does not spend the API's
//              per-IP budget. It only ever answers GET/HEAD for a file that exists, and never for an API path.
//   fallback() AFTER every API route: a deep link such as /jobs/42 gets index.html so the single-page app can route it.
// What it will NOT do, so an API typo is never answered with HTML: paths under /api/, /internal/ and the probes get the normal JSON
// 404, and so does any path that looks like a file (has an extension) but does not exist.
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');

const API_PREFIXES = ['/api/', '/internal/'];
const RESERVED = ['/api', '/internal', '/health', '/ready', '/metrics'];

const isApiPath = (/** @type {string} */ p) => RESERVED.includes(p) || API_PREFIXES.some((prefix) => p.startsWith(prefix));
const looksLikeFile = (/** @type {string} */ p) => path.extname(p) !== '';

// The same policy as frontend/security-headers.conf, for a same-origin API (connect-src 'self').
const FRONTEND_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/**
 * @param {string} dir
 */
function createFrontend(dir) {
  const root = path.resolve(dir);
  const indexFile = path.join(root, 'index.html');
  if (!fs.existsSync(indexFile)) {
    throw new Error(`SERVE_FRONTEND_FROM_API=true but ${indexFile} does not exist: build the frontend into FRONTEND_DIST_DIR first`);
  }
  const files = express.static(root, {
    index: false, // "/" goes through fallback() so it gets the same headers and caching as every other page
    fallthrough: true,
    setHeaders(res, filePath) {
      Object.entries(FRONTEND_HEADERS).forEach(([k, v]) => res.setHeader(k, v));
      // Vite names bundles by content hash, so they can be cached for good; index.html must always be re-checked.
      res.setHeader('Cache-Control', filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  return {
    assets: (/** @type {import("node:http").IncomingMessage} */ req, /** @type {express.Response<any, Record<string, any>>} */ res, next) => (isApiPath(req.path) || !['GET', 'HEAD'].includes(req.method) ? next() : files(req, res, next)),
    fallback: (/** @type {{ method: string; path: any; }} */ req, /** @type {{ setHeader: (arg0: string, arg1: string) => void; sendFile: (arg0: string, arg1: (err: any) => any) => any; }} */ res, /** @type {import('express').NextFunction} */ next) => {
      if (!['GET', 'HEAD'].includes(req.method) || isApiPath(req.path) || looksLikeFile(req.path)) return next();
      Object.entries(FRONTEND_HEADERS).forEach(([k, v]) => res.setHeader(k, v));
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(indexFile, (/** @type {any} */ err) => (err ? next(err) : undefined));
    },
  };
}

module.exports = { createFrontend, isApiPath, looksLikeFile };
