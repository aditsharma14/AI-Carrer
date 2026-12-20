// The API's shutdown steps, in order. A function of its dependencies so a test can check the order without a server.
//  1. drain: /ready already answers 503 (onStart), so the load balancer stops sending new requests.
//  2. http: stop accepting and wait for open requests to finish.
//  3. background: when the queue workers share this process, stop taking jobs and let the running one finish, before the
//     connections they use are closed.
//  4. the data connections.
/**
 * @param {{ drainMs: any, server: any, background: any, disconnectDb: any, cacheConnection: any, queueConnection: any }} param0
 */
function apiShutdownSteps({ drainMs, server, background, disconnectDb, cacheConnection, queueConnection }) {
  const steps = [
    { name: 'drain', run: () => new Promise((resolve) => setTimeout(resolve, drainMs)) },
    {
      name: 'http',
      run: () =>
        new Promise((/** @type {(v?: any) => void} */ resolve, reject) => {
          server.close((/** @type {any} */ err) => (err ? reject(err) : resolve()));
          server.closeIdleConnections?.();
        }),
    },
  ];
  if (background) steps.push({ name: 'queue-workers', run: () => background.stop() });
  steps.push(
    { name: 'mongodb', run: disconnectDb },
    { name: 'redis-cache', run: () => cacheConnection.quit() },
    { name: 'redis-queue', run: () => queueConnection.quit() }
  );
  return steps;
}

module.exports = { apiShutdownSteps };
