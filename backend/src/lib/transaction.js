const mongoose = require('mongoose');

// Runs `fn(session)` in one MongoDB transaction: every write made with that
// session commits together or not at all (DATA-03). The driver retries the whole
// function on a transient transaction error, so `fn` must do only database
// writes with the session it is given: no HTTP calls, no queue adds, no audit
// entries (Redis is not part of a Mongo transaction; do those after this returns).
//
// Needs a replica set (or Atlas). docker-compose and CI both run one.
// Services call this through the module object (`transaction.run(...)`) so a unit
// test can substitute it without a database.
/** @param {(session: import('mongoose').ClientSession) => Promise<any>} fn */
function run(fn) {
  return mongoose.connection.transaction((session) => fn(session));
}

module.exports = { run };
