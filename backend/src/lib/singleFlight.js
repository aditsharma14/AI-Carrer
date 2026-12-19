// Single-flight: while a computation for a key is running, every other caller for that key waits for the same result instead of
// starting its own. Once it settles (value or error) the key is free again, so nothing is cached here and a failure is not
// remembered: the next caller after a failure tries again. In-process only: each API instance runs at most one computation per key at
// a time, so N instances compute at most N times where N*requests used to be possible (PERF-01).
const inFlight = new Map();

/**
 * @param {any} key
 * @param {() => any} compute
 */
function singleFlight(key, compute) {
  const running = inFlight.get(key);
  if (running) return running;
  const promise = (async () => {
    try {
      return await compute();
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, promise);
  return promise;
}

module.exports = { singleFlight, inFlightCount: () => inFlight.size };
