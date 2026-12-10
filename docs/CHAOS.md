# Chaos tests: injected faults and the asserted degraded behaviour (task 9)

Each row is a fault, what the system must do instead of failing, and the test that asserts it. "New" tests were added for this task; the rest already existed and are listed so the matrix is complete. Nothing here was run against production or a real model.

| fault | asserted degraded behaviour | test |
|---|---|---|
| AI service answers 5xx | caller gets a valid answer from the JavaScript chain; `ai_service_degraded_total` increases | new: `backend/test/chaos.test.js` (real local HTTP server) |
| AI service sends malformed JSON in a 200 | same, counted `bad_response` | new: chaos.test.js |
| AI service sends valid JSON that breaks the response contract | same, counted `bad_response` | new: chaos.test.js |
| AI service drops the connection | same, counted `unreachable` | new: chaos.test.js |
| AI service down (nothing listening) | same, counted `unreachable` | new: chaos.test.js; also `aiServiceClient.test.js` (real closed port) |
| repeated failures | breaker opens: later calls do not reach the service and are still answered; recovers after the cooldown | new: chaos.test.js; `aiServiceLlm.test.js` (fake clock) |
| AI service slow but answering | served by the service (the llm bound is deliberately long) | new: chaos.test.js |
| AI service hangs (accepts, never answers) | cut at `AI_SERVICE_DEADLINE_MS` (default 8 s; was ~135 s before C1) and answered by the JavaScript chain; the deadline is sent as `X-Deadline-Ms` and the service stops starting provider attempts after it | `chaos.test.js` (real hanging server), `ai_service/tests/test_deadline.py` |
| Redis down: AI cache | miss, answer computed, fast, `invalidate` does not throw | `redisResilience.test.js`; real Redis stopped in `integration/redisDown.test.js` |
| Redis down: enqueue | 503 at once, the AiJob is marked failed (not left queued) | `redisResilience.test.js`; `integration/redisDown.test.js` |
| Redis down: rate limiter | fails open, quickly | `integration/redisDown.test.js` |
| Redis down: health | liveness answers, readiness reports the failure | `integration/redisDown.test.js` |
| worker crashes mid-job | job released to queued; the redelivery runs it again and finishes it once | new: `backend/test/chaosDelivery.test.js`; `runAiJob.test.js` |
| duplicate delivery of a finished job | skipped, handler not run again | new: chaosDelivery.test.js |
| job fails on every attempt | marked failed after the last attempt, never queued forever | new: chaosDelivery.test.js; `runAiJob.test.js` |
| worker lease lapses (crashed worker) | exactly one new claim succeeds | `integration/concurrency.test.js` (real database) |
| approval delivered twice / double click | one decision proceeds, the other gets 409; against the database, one winner of 8 | new: chaosDelivery.test.js (service); `integration/concurrency.test.js` (real database, 50x in CI) |
| another user decides on a run | 404, never "waiting for approval" | new: chaosDelivery.test.js |
| LLM provider chain failure | fallback in order Groq, Ollama, Hugging Face, every attempt in the ledger | `aiFallbackChain3.test.js`, `aiFallback.test.js` |

**Not covered (not claimed):** a MongoDB transaction aborting mid-step (the real-database tests do not inject an abort), network partitions between the API and the database, partial writes by the Python service, and any fault against a real provider.
