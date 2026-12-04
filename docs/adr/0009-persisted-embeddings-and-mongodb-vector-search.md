# 0009. Persist embeddings; search them in MongoDB until measured size says otherwise

Status: Accepted   ·   Date: 2026-12-04   ·   Supersedes the "no persisted vectors yet" part of [0008](0008-embeddings-on-demand.md)

## Context

ADR 0008 embedded on demand and kept nothing. That made two things impossible or wasteful (audit
findings RAG-01, PERF-01): a seeker's job feed embedded the same resume once per job, and a recruiter
could not search candidates at all. Its own "revisit when" list included starting talent search.

## Decision

1. **Persist chunk vectors** in a tenant-scoped `Embedding` collection: `orgId`, `ownerType`
   (`resumeVersion` or `job`), `ownerId`, `chunkIndex`, `chunkType`, `text`, `contentHash`, `model`,
   `dimension`, `vector` (a Float32 buffer: 4 bytes per dimension, about a third of a BSON array of
   doubles). Unique on `(ownerType, ownerId, chunkIndex, model, contentHash)`.
2. **Create them in the background** with AI jobs on the existing `runAiJob` lifecycle
   (`embed-resume-version`, `embed-job`), enqueued when a version or a job is created or edited. The
   same chunk under the same model is never embedded or written twice. A resume edit writes a new
   version, which gets new vectors; the old version keeps its own.
3. **Never compare vectors of different models.** Every query filters on the current model name and
   the query vector's dimension. Vectors of another model are ignored until
   `scripts/backfill-embeddings.js` embeds the owner under the new model and deletes the old rows.
   There is no cross-provider embedding fallback: a failing provider fails the job, which is retried.
4. **Hide storage behind a `VectorStore` interface** (`upsert`, `search`, `listChunks`,
   `ownersWithVectors`, `prune`, `deleteByOwner`) with a contract test suite any implementation can reuse.
   The first implementation pre-filters in MongoDB (tenant, owner type, model) and ranks by cosine in the
   application, exactly, with a **hard cap on candidate chunks per query** (`VECTOR_SEARCH_MAX_CANDIDATES`,
   default 5,000); a query that hits the cap says so (`truncated`).
5. **Cross-tenant reads are explicit.** A recruiter's search reads candidate resumes that live in the
   candidates' own organizations. That goes through `search({ acrossOrgs: true, filter: { ownerIds } })`,
   which refuses to run without a list of owners; there is no "search everything".

## Measured size

`backend/scripts/measure-vector-search.js` seeds N random 768-dimension vectors for one tenant (and as
many for another, which the pre-filter must skip) and times `store.search` (k = 10, uncapped, 21 runs
after a warm-up). Raw result, committed: [`docs/measurements/vector-search-2026-12-04.json`](../measurements/vector-search-2026-12-04.json).

| Chunks in the tenant | Median | p95 |
| --- | --- | --- |
| 1,000 | 29 ms | 60 ms |
| 5,000 | 92 ms | 119 ms |
| 20,000 | 424 ms | 542 ms |

Cost is linear, about 21 ms per 1,000 chunks, on one developer machine (Windows, 16-thread laptop CPU,
MongoDB 8 standalone on the same host, no network hop). A deployed API with a network hop to Atlas will
be slower, not faster. Most of the time is moving the vectors out of MongoDB and decoding them, not the
arithmetic.

## When Atlas Vector Search (or another index) becomes worthwhile

Take the interactive budget as **200 ms** for a search. On the measurement above that is reached at about
**8,000 chunks scanned in one query**, which is roughly 2,000 resumes at four chunks each. So:

- a recruiter's candidate search, which scans only the resumes of people who applied to that
  organization, stays under the budget until an organization has about two thousand applicants;
- the default cap of 5,000 chunks (about 90 ms) keeps every query inside the budget and makes the
  limit visible instead of silent;
- **move to an index when** a query's candidate set regularly reaches the cap (`truncated` is true in
  the logs or metrics), or search p95 passes 200 ms in production, or a feature needs a search over all
  tenants' resumes (not planned).

This was not measured against Atlas Vector Search itself (no Atlas cluster was available), so the
threshold above is where the *current* approach stops, not a claim about what Atlas would deliver.

## Consequences

- No new service and no new dependency; the index is a normal MongoDB index plus application code.
- Search is exact (no approximate-nearest-neighbour recall loss) up to the cap.
- Vectors are stored per model, so a model change is a backfill, not a migration of live data.
- Cost grows with a tenant's chunk count; the cap bounds it, and the ADR names the point to revisit.
- Deleting a resume deletes the vectors of its versions. Vectors of an owner removed some other way are
  orphans until the owner's cleanup is added; they are tenant-scoped and ignored by every query that
  names owners.
