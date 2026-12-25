// When the server answers 503 BUSY it has refused the request BEFORE doing anything (the sign-in line for password hashing is full), so
// sending the same request again cannot do it twice. The client waits for Retry-After plus a random delay, so 100 people who were all
// told "busy" at the same moment do not all come back at the same moment, and tries a few times. Only BUSY is retried; any other
// answer, and the last BUSY, go to the page as they are. One request is in flight at a time per call: nothing is ever sent twice at once.
export const MAX_TRIES = 6;
export const LONGEST_WAIT_MS = 30000;

let waiting = false;
const listeners = new Set();
function setWaiting(/** @type {boolean} */ value) {
  if (waiting === value) return;
  waiting = value;
  for (const listener of listeners) listener();
}
/** For useSyncExternalStore: true while some request is waiting to be sent again. */
export const busyStore = {
  subscribe(/** @type {() => void} */ listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get: () => waiting,
};

/**
 * How long to wait before try number `attempt` (1 = the first retry).
 * @param {any} error
 * @param {number} attempt
 * @param {() => number} random
 */
export function busyWaitMs(error, attempt, random = Math.random) {
  const asked = Number(error?.retryAfterSeconds);
  const base = (Number.isFinite(asked) && asked > 0 ? asked : 2) * 1000;
  return Math.min(base + random() * base * attempt, LONGEST_WAIT_MS);
}

/**
 * @template T
 * @param {() => Promise<T>} send
 * @param {{ sleep?: (ms: number) => Promise<void>, random?: () => number }} [options]
 * @returns {Promise<T>}
 */
export async function retryWhenBusy(
  send,
  { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random } = {}
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await send();
      setWaiting(false);
      return result;
    } catch (error) {
      if (/** @type {any} */ (error)?.code !== 'BUSY' || attempt >= MAX_TRIES) {
        setWaiting(false);
        throw error;
      }
      setWaiting(true);
      await sleep(busyWaitMs(error, attempt, random));
    }
  }
}
