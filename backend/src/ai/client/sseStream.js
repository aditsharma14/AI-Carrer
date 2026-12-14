// Server-sent events over a token source (task 4). `source(signal)` is an async iterable of strings that MUST stop
// producing (and stop spending) when `signal` aborts. The response closing (client cancel) aborts the signal.
// NOT yet wired to a provider or a route: providers here are non-streaming (ollama sets stream:false).
/** @param {*} res @param {*} source @param {{ onSpent?: Function }} [options] */
async function pipeSse(res, source, { onSpent } = {}) {
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort());
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  let spent = 0;
  try {
    for await (const token of source(ctrl.signal)) {
      if (ctrl.signal.aborted) break;
      spent += 1; onSpent?.(spent);
      res.write(`data: ${JSON.stringify({ token })}\n\n`);
    }
    if (!ctrl.signal.aborted) res.write('event: done\ndata: {}\n\n');
  } catch {
    if (!ctrl.signal.aborted) res.write(`event: error\ndata: ${JSON.stringify({ message: 'stream failed' })}\n\n`);
  } finally {
    res.end();
  }
  return { spent, cancelled: ctrl.signal.aborted };
}
module.exports = { pipeSse };
