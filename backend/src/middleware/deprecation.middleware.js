const metrics = require('../lib/metrics');

// Marks a route as deprecated (S4): `Deprecation: true`, `Sunset: <date>` (RFC 8594) and a `Link: <successor>; rel="successor-version"`,
// and counts every call, so removing the route is a decision made from usage and not from a guess. Nothing about the response changes.
/**
 * @param {{ sunset: any, successor: any, route: any }} param0
 */
function deprecated({ sunset, successor, route }) {
  const sunsetDate = new Date(sunset);
  if (Number.isNaN(sunsetDate.getTime())) throw new Error('deprecated(): sunset must be a date');
  return function deprecation(/** @type {{ path: any; }} */ req, /** @type {{ set: (arg0: string, arg1: string) => void; }} */ res, /** @type {() => void} */ next) {
    res.set('Deprecation', 'true');
    res.set('Sunset', sunsetDate.toUTCString());
    if (successor) res.set('Link', `<${successor}>; rel="successor-version"`);
    metrics.observeDeprecatedCall?.({ route: route || req.path });
    next();
  };
}

module.exports = { deprecated };
