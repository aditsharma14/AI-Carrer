// Runs `fn` and does not return before `floorMs` has passed, so two code paths that differ by a few
// milliseconds (a known email sends a message, an unknown one does nothing) cannot be told apart by
// timing (AUTH-02). The floor must be longer than the slow path ever takes; a test measures that.
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {number} floorMs @param {() => any} fn */
async function withFloor(floorMs, fn) {
  const started = Date.now();
  try {
    return await fn();
  } finally {
    const remaining = floorMs - (Date.now() - started);
    if (remaining > 0) await sleep(remaining);
  }
}

module.exports = { withFloor };
