# Failure modes: dependency x failure (R-21)

Three ways a dependency fails: **down** (refuses or drops), **slow** (hangs or exceeds its deadline), **wrong** (answers, but with garbage, a duplicate or a stale value).
Every cell is a test file that exercises it, or `GAP OBS-Fn`: a known gap with a row in the "Recorded observations" table of
`docs/TECHNICAL_DEBT.md`. `backend/test/failureModes.test.js` fails if a cell is empty, a cited test does not exist, or a gap id has no row.

| Dependency | Down | Slow | Wrong |
|---|---|---|---|
| MongoDB | `backend/test/integration/harness.test.js` (readiness checks it), `backend/test/integration/chaosMongo.test.js` (abort mid-transaction) | `backend/scripts/gameday.js` (injected latency; SIMULATED, see `docs/GAMEDAY_POSTMORTEM.md`) | `backend/test/integration/atomicWrites.test.js` (no partial write) |
| Redis (cache, rate limit) | `backend/test/integration/redisDown.test.js` | `backend/test/redisResilience.test.js` (commands fail fast) | `backend/test/redisResilience.test.js` (an unreadable cached value is a miss) |
| Queue (BullMQ) | `backend/test/integration/redisDown.test.js` (enqueue answers 503, the job is marked failed) | GAP OBS-F1 | `backend/test/chaosDelivery.test.js` (duplicate and redelivered jobs) |
| AI service | `backend/test/chaos.test.js` (nothing listening, dropped connection) | `backend/test/chaos.test.js` (a hang is cut at the deadline) | `backend/test/chaos.test.js` (malformed JSON, contract-breaking JSON) |
| LLM provider | `backend/test/aiFallbackChain3.test.js` (Groq, then Ollama, then Hugging Face, then the stub) | `backend/test/resilience.test.js` (timeout counts as a failure), `backend/test/aiFallback.test.js` | `backend/test/aiFallback.test.js` (unusable output falls back) |
| Embedding provider | `backend/test/integration/embeddings.test.js` (a failing provider writes nothing and the retry repairs it) | GAP OBS-F2 | `backend/test/aiServiceEmbeddings.test.js` (vectors from another model are refused) |
| SMTP | `backend/test/mailerResilience.test.js` (breaker opens after five failures) | `backend/test/resilience.test.js` (timeout becomes a failure; the mailer uses 15 s) | GAP OBS-F3 |

Every cell was checked to exist, not to be sufficient: for example the "slow" cells use injected delays on one machine, not a real network.
