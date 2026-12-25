// What a request is doing at the end, whether or not anybody is still listening.
//
// 'finish' fires only when the answer was handed to a client that is still there, and 'close' fires when the client leaves, which can be
// BEFORE the code that works out the answer has run. A counter or a place that is given back on only one of the two is never given back
// for the other. So:
//   whenAnswered(res, fn)  fn(res) runs once, just before the answer is written (res.statusCode is final), also when the client has gone
//                          and nobody will read it. It does not run if the handler never answers.
//   whenGone(res, fn)      fn() runs once when the connection ends, answered or not. If it has already ended, fn runs now.
// Register both BEFORE the first await of a middleware: an event that fired during an await is lost to a listener added after it.

/**
 * @param {import('express').Response} res
 * @param {(res: import('express').Response) => void} fn
 */
function whenAnswered(res, fn) {
  const end = res.end;
  let done = false;
  res.end = /** @type {typeof res.end} */ (
    function patchedEnd(/** @type {unknown[]} */ ...args) {
      if (!done) {
        done = true;
        try {
          fn(res);
        } catch {
          // counting an answer must never stop the answer
        }
      }
      return Reflect.apply(end, res, args);
    }
  );
}

/**
 * @param {import('express').Response} res
 * @param {() => void} fn
 */
function whenGone(res, fn) {
  if (isGone(res)) return fn();
  res.once('close', fn);
  return undefined;
}

/**
 * @param {import('express').Response} res
 */
function isGone(res) {
  return Boolean(res.destroyed || res.socket?.destroyed || res.closed);
}

module.exports = { whenAnswered, whenGone, isGone };
