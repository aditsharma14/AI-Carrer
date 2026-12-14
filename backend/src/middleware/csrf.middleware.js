const ApiError = require('../lib/ApiError');

// CSRF defence for the routes that act on the refresh COOKIE (AUTH-03). A browser attaches
// a cookie to a cross-site request on its own, but a page on another origin cannot add a
// custom header to it without a CORS preflight, which this API's origin allow-list
// refuses. So requiring a custom header proves the request came from our own web app (or
// a non-browser client), not from a hostile page riding the user's cookie. The value does
// not matter, only that the header is present.
/** @param {*} req @param {*} res @param {*} next */
function requireCustomHeader(req, res, next) {
  if (!req.get('x-requested-with')) {
    return next(ApiError.forbidden('Missing X-Requested-With header'));
  }
  next();
}

module.exports = { requireCustomHeader };
