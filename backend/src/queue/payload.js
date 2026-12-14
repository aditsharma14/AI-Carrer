// Every job payload carries a version, `v`, so the API and the worker can be deployed
// one after the other without the older side misreading a newer payload (JOB-01).
//
//   - The API stamps PAYLOAD_VERSION on everything it enqueues.
//   - A worker checks the version before doing anything. A version it does not know
//     is not retried (a retry cannot make it understood): the AiJob is marked failed
//     with a message saying so.
//   - A payload with NO `v` was queued before versioning existed and is treated as
//     version 1, so a deploy does not strand the jobs already waiting.
//
// When the payload shape changes incompatibly: bump PAYLOAD_VERSION, deploy the
// worker first (it lists both versions in SUPPORTED_VERSIONS and handles both),
// then the API; drop the old version from the list once the queue has drained.
const PAYLOAD_VERSION = 1;
const SUPPORTED_VERSIONS = [1];

/** @param {Record<string, any>} data */
const withVersion = (data) => ({ ...data, v: PAYLOAD_VERSION });

// Returns a human-readable problem, or null when this worker can handle the payload.
/** @param {Record<string, any>} data */
function payloadVersionProblem(data) {
  const v = data && data.v !== undefined ? data.v : 1;
  if (SUPPORTED_VERSIONS.includes(v)) return null;
  return `Unsupported job payload version ${JSON.stringify(v)}: this worker understands ${SUPPORTED_VERSIONS.join(', ')}. Deploy a matching worker.`;
}

module.exports = { PAYLOAD_VERSION, SUPPORTED_VERSIONS, withVersion, payloadVersionProblem };
