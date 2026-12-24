# Cache correctness (D3)

| Cache | Where | Key | TTL | Invalidation | Cross-tenant risk and why not |
|---|---|---|---|---|---|
| AI answers (Redis) | `backend/src/ai/cache/aiCache.js` | `ai:{provider}:{model}:{embeddingProvider}:{embeddingModel}:{key}` | per call site | `invalidate(key)`; otherwise TTL | the namespace stops a stub answer being served after a real model is on; call-site keys below |
| Candidate summary | `matching.service.js`, `candidateRanking.processor.js` | `candidate-summary:{jobId}:{resumeId}` | 24 h | TTL; a resume edit makes a new version | job and resume ids belong to exactly one tenant |
| Query embedding | `retrieval/queryEmbedding.js` | hash of the normalised query | 1 h | TTL | pure function of the text; no tenant data stored or returned |
| Embed-request throttle | `retrieval/seekerMatching.js` | `embed-requested:{owner}` | 5 min | TTL | a set-once marker, no data |
| Membership (per process) | `identity/membershipCache.js` | user id | 10 s (`TENANT_CACHE_TTL_MS`; 0 in tests) | `invalidate()` AFTER the transaction of every membership write (sign-up, accept, role change, removal, account deletion) via `clearAfter()`; a load that began before an invalidation is not stored (ADR 0041) | keyed by user; the entry holds that user's own memberships |
| Session (per process) | `identity/sessionCache.js` | session id | 10 s (`SESSION_CACHE_TTL_MS`) | cleared on revoke in the same process; other instances see a revoke within the TTL | keyed by session id |
| Org stats | `analytics.service.js` | `org-stats:{orgId}` (stored in MongoDB, guarded by single-flight in process and a Redis lock across instances) | freshness window (`isFresh`) | recomputed when stale | keyed by the organization |

Added in D3 to `withCache`: **stampede protection** (concurrent callers of one key in one process share one computation; a failure is not remembered) and an opt-in **negative cache** (`{ negativeTtlSeconds, isNegative }`: an "empty" answer is kept for the shorter TTL). Neither changes any existing call site's behaviour.

Tests: `backend/test/cacheCorrectness.test.js` (50 concurrent callers compute once; failures are not cached; negative TTL; membership entries are per user and dropped by `invalidate()`; the only files that call `withCache` are the four reviewed ones, each with the reason it cannot cross tenants).

Known limits, stated: a revoked session or changed role can be honoured for up to 10 s on another API instance (no cross-instance invalidation); stampede protection is per process, so N instances can compute N times; no call site uses negative caching yet.
