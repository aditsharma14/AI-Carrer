# 0013. AI capabilities move into a Python Flask service, one at a time

Status: Accepted   ·   Date: 2026-12-05   ·   Supersedes [0010](0010-no-python-ml-service-yet.md); amends [0001](0001-modular-monolith.md) and [0012](0012-offline-python-lab-and-score-calibration.md)

## Context

ADR 0010 declined a Python service because no measured limitation justified a second runtime. That constraint has been lifted by the owner: the AI capabilities
(matching and retrieval scoring, embeddings, the provider layer, resume parsing, the coach and the agent runtime) are to live in Python, with the notebooks
as the lab for the same code. This ADR records the boundary and the rules so the move does not erode the guarantees ADRs 0003, 0004, 0006 and 0011 give.
The reasons are the owner's direction and the maturity of the Python ecosystem for this work (scikit-learn, numpy, pydantic, embedding runtimes); they are
**not** a measured quality or latency gain, and nothing here claims one.

## Decision

1. **Node stays the product API**: authentication, sessions, tenants, RBAC, rate limits, queues (BullMQ), the database, audit, and every route the frontend calls.
   **Flask is stateless AI**: it receives what a request needs, returns a result, and keeps nothing. **It has no database access and no tenant knowledge** beyond what a
   single call carries. Tenant filtering and authorization happen in Node **before** any call; a text or vector sent to the service was chosen by Node.
2. **Strangler pattern, one capability at a time.** For each: (1) record golden inputs and outputs from the existing JavaScript, (2) implement it in Python,
   (3) prove parity against the goldens (exact for deterministic logic; a documented tolerance for scores), (4) switch Node to the service behind a per-capability
   flag (`AI_SERVICE_MATCH`, `AI_SERVICE_RETRIEVAL`, ...), (5) keep the JavaScript path as the permanent fallback (see "Decisions recorded after Group 1": it is not deleted). A capability with no JavaScript fallback answers **503 with a clear error** when the service is down.
3. **Flask, not FastAPI.** The service is a few synchronous, CPU-bound or outbound-HTTP endpoints behind gunicorn workers; it needs no async framework and no automatic
   OpenAPI generation, because the contracts are written first (`ai_service/contracts/`, one JSON Schema per endpoint) and both sides test against the same files. Flask is
   smaller and the owner's stated choice. Pydantic validates requests and responses.
4. **Service-to-service authentication**: an HMAC of method, path, a timestamp and the body hash with a shared secret, in `X-Service-Auth`, compared in constant time
   with a short clock window, on every call except `/health`. The secret comes from configuration, never the repository.
5. **Never log request text.** Structured logs carry a request id (propagated from Node), route, status and timings, and never a body, a resume or a message; validation
   errors are reported by location and type, not by the offending value. A test fails if text reaches the logs.
6. **The client is a circuit breaker, not a hope.** `backend/src/ai/serviceClient.js`: timeout, the existing breaker pattern, request id, validation of every response
   against the contract, and a `ai_service_calls_total` / degraded metric. A failure falls back or degrades; it is never an unhandled error.
7. **Tenant data never goes to Python by database access.** Where a Python tool needs tenant data (the agent runtime, Group 2), it calls back into Node through a
   narrow authenticated endpoint that applies the caller's tenant and permissions; Python holds no database credentials.
8. **One Python package, two entry points**: `ai_service` holds the service (`ai_service.service`) and the lab (`ai_service.lab`, notebooks, statistics) so the notebooks
   measure the code that ships. Python never calls Groq, Hugging Face or Ollama through the `openai` or `anthropic` packages; a CI check fails if either appears in any
   requirements file or import.

## Costs

A second runtime and image to build, patch and scan; a network hop with its own failure modes (down, slow, wrong), cold starts on a free-tier host, a contract to keep in
step on both sides, and two test stacks. Mitigations: flags per capability, JavaScript fallbacks until parity is proven, a breaker and degraded metric, contract tests on both
sides, a compose smoke test with the service up and down, and the tenant boundary above. The product must work with the service absent for every capability that keeps a
fallback; that is tested, not assumed.

## Rollback

Per capability: turn its flag off (the JavaScript path serves it). Whole service: unset `AI_SERVICE_URL`. Per group: `git revert` the group.

## Revisit when

Parity or a tolerance cannot be met for a capability (keep it in JavaScript and record why); the service's latency or memory does not fit the host; or the owner's direction changes.

## Decisions recorded after Group 1 (owner, 2026-12-05)

**Graceful degradation: the JavaScript implementations are kept, permanently.** This replaces the earlier plan to delete a capability's JavaScript once its
parity had been green on `main`. The JavaScript path is the fallback that lets the product work with the service down, slow, mis-keyed or refusing an input,
so deleting it would turn every outage of the service into an outage of the feature. CI therefore keeps running the integration suite three ways, and all three
must pass: with the flags off, with the flags on and the service up (the service must have served the calls), and with the flags on and the service down (the
fallback must have served them, counted in `ai_service_degraded_total`). Capabilities that have no JavaScript path (none yet) answer `503 AI_SERVICE_UNAVAILABLE`.
The cost is two implementations to maintain; the parity suite against goldens recorded from the JavaScript is what keeps them from drifting.

**Calibration stays in Node.** Applying a fitted calibration is a few arithmetic operations on one number, called synchronously where a score is displayed; a
network hop per displayed score would add latency and a failure mode for no benefit. The Python port (`ai_service/capabilities/calibration.py`) and its parity test
remain, because the lab (notebook 02) fits calibrations and must apply them with the same arithmetic. There is no `/v1/match/calibrate` endpoint.

**Embeddings: ONNX Runtime, not torch.** The real model is `sentence-transformers/all-MiniLM-L6-v2` at a pinned revision, run with ONNX Runtime and the
`tokenizers` library, loaded lazily on the first `POST /v1/embed` so `/health` stays fast. PyTorch is not used: its CPU wheel is several hundred MB and slow to
import, which on a free-tier host costs image size, cold start and memory for a model of 22M parameters. The default backend is the deterministic stub, which is what tests
and the default CI jobs use, so CI never downloads a model; a manual/weekly workflow runs the real one. Node can use it as `EMBEDDING_PROVIDER=aiservice` (text in,
vectors out, no fallback because vectors from two models must never be mixed in one index; the provider refuses a response from a model other than the configured one).
What this costs in bytes and milliseconds, and how the ONNX and the earlier Ollama figures compare, is in `docs/EMBEDDING_MODELS.md`: measured, not assumed, and
with no speed-up claimed for the boundary.

**`EMBEDDING_PROVIDER=aiservice` has no fallback, and the other providers stay selectable.** Embeddings are the one capability that is never routed through the strangler
flags and never falls back to another implementation: vectors from different models live in different spaces and must not be mixed in one index, so when the service is
down an `aiservice` deployment gets an error from the embedding call (the circuit breaker keeps that error fast), exactly as it does with any single embedding provider.
`stub`, `huggingface` and `ollama` remain selectable in `EMBEDDING_PROVIDER`; choosing the service as the embedding provider is a deployment decision, not a degradation path.

**The service never touches the database.** Capabilities that need tenant data (the agent tools, group 2) call back into Node through one narrow authenticated endpoint; the
service holds no MongoDB (or other database) driver, and a test, run against the built image in CI, proves it.

## Group 2a: the provider layer (flag `AI_SERVICE_LLM`)

**Where the line is.** Node's `aiClient.complete()` stays the only entry point. With `AI_SERVICE_LLM=true` it sends the leading *real* providers of the chain
(Groq, Hugging Face, Ollama) to `POST /v1/llm/complete`; the service runs the chat loop (JSON instruction, validation, one repair turn), the circuit breaker per
provider and the ordered fallback, and answers HTTP 200 with `ok` true or false. The **stub is never sent**: it needs a JavaScript `mock()`, so a chain that reaches
it is finished in Node. If the service cannot serve (down, slow, wrong secret, a response that breaks the contract) Node runs the whole JavaScript chain; if the
service answered but every provider failed, Node runs the rest of the chain **skipping the providers the service already tried**. A terminal error (a malformed
prompt) is rethrown, since another provider would fail the same way. Zod in Node remains the authority on the output: the service validates against the JSON Schema
derived from it, and Node re-validates what comes back.

**Secrets.** The provider keys are configured in the *service's* environment (`GROQ_API_KEY`, `HF_TOKEN`, `OLLAMA_BASE_URL`, `AI_MODEL`...) and are never accepted
in a request, logged or returned; Node does not send them. Turning the flag on therefore puts the same secrets in two processes (a cost to enter the risk register in group 4, not yet recorded there).

**What parity means here.** A model is not deterministic, so the proof is not identical text. It is **scripted-provider traces**: the JavaScript is driven by a
stubbed `fetch` with canned provider responses, and every HTTP request it makes, its result or error code and the breaker states after each call are recorded
(`backend/scripts/record-llm-goldens.js`); the Python chain replays the same scripts on a fake clock and must produce the same trace. The only masked text is the
hint inside a repair turn, which Zod and JSON Schema word differently. Output validity is checked by schema, not by comparing words.

**Known differences from the JavaScript** (each is a decision, not an accident): a 200 response whose body is not JSON is a *content* failure in Python (try the next
provider) where the JavaScript lets the parse error escape; error messages never include a provider's response body (it can quote the prompt); breaker state is per
service worker process and independent of Node's, so the Node breakers only see the calls Node made itself.

### Decisions recorded after checkpoint (a) (owner, 2026-12-05)

**At most two attempts per provider per request.** Node replays the whole JavaScript chain when the service fails in the middle of a call, so a provider could be
asked once by the service and once by Node. That is the cap: `AI_MAX_ATTEMPTS_PER_PROVIDER`, default 2, counted per request. An *attempt* is one visit to a provider, including
its one JSON repair turn, so a visit can make up to two HTTP calls. When the service failed after it may have reached the providers (a timeout, an unreachable or
unauthorized answer, a body that broke the contract) every provider it was sent counts as one attempt, because Node cannot know which it asked; a refusal before any provider
was asked (not configured, breaker open, an invalid or oversize request) counts as none. When the service answered, the providers it tried are skipped and count as one. Tests:
`the per-request attempt cap` in `backend/test/aiServiceLlm.test.js` (a replay is allowed once; with the cap at one it is refused and the error is `unavailable`).

**One worker process, with threads.** The service runs `WEB_CONCURRENCY=1` with `gthread` workers (8 threads). Chat completions wait on providers, so the load is I/O-bound and
threads serve it; the circuit breakers are per process, so one process keeps one view of each provider's health instead of several that disagree. Breaker state is deliberately
not shared (no Redis, no database driver in the service). The cost: the CPU-bound scoring capabilities share one interpreter lock, so raise the worker count only after
measuring, and accept that each worker then has its own breaker state. The breaker is guarded by a lock, and `tests/service/test_llm_concurrency.py` drives it from 32 threads released together
(exactly one half-open trial; no lost failure counts; a consistent state through the chain).

**Plain httpx, no provider SDKs; `AI_SERVICE_LLM` stays off by default** until checkpoints (b) and (c) are green.

## Group 2b: resume parsing and the coach turn (flags `AI_SERVICE_PARSE`, `AI_SERVICE_COACH`)

**What moved.** `POST /v1/resume/structure` runs the whole parse pipeline in Python: the prompt-injection redactor (9 rules), the `resumeParser.v2` prompt, the provider
chain, and skill grounding, and returns the structured data plus a `security` report (`suspicious`, `rules`, `redactions`, `droppedSkills`). `POST /v1/coach/complete`
runs one coach model turn: Node sends the *turn* (message, history, retrieved text, tool result, earlier summary), not a built prompt, so the prompt text has one owner
per path; the response is the `llm.complete` envelope (a reply or a tool call). The agent loop, its tools and budgets stay in Node until checkpoint (c).
Both use the provider chain of 2a, so the same breaker, the same keys (only in the service) and the same attempt cap (`AI_MAX_ATTEMPTS_PER_PROVIDER`) apply.

**Parity.** Deterministic logic is compared exactly against goldens recorded from the JavaScript (`backend/scripts/record-parse-goldens.js`): the redactor and grounding
on the JS unit-test cases plus `eval/data/injections.json` and `resumes.json`, boundary probes for the bounded-gap windows, both prompts byte for byte, and Node's
derived JSON Schema for the parse output (Zod stays the authority; Node re-validates what comes back). The model-backed paths are compared as scripted-provider traces and
schema validity, not identical text. Re-running the recorder gives identical bytes.

**Decisions.** The raw resume text is sent to the service and redacted there (one implementation of the redactor on the service path); the parse flag applies only to the
current prompt, an A/B run with another prompt stays in Node; a chain that reaches the stub is finished in Node, whose keyword heuristic is not ported; if the service
answers but every provider failed, Node finishes the chain skipping the providers already tried; with `AI_SERVICE_COACH` off but `AI_SERVICE_LLM` on, a coach turn goes through
`llm.complete` with the prompt Node built. Flags stay off by default until (c) is green.

**Known gaps.** Python's `re` and JavaScript's differ at the edges (non-ASCII whitespace and case folding are matched by construction in `jsregex.py` and probed in the goldens,
not proven exhaustively); the coach turn contract carries only the text of retrieved chunks, not their scores.

### Decisions recorded after checkpoint (b) (owner, 2026-12-05)

**Raw resume text goes to the service, and that is acceptable because of what the service is.** The parse endpoint receives the unredacted text and redacts it itself, so the
redactor has one implementation on the service path. This is accepted because the service is internal-only (not exposed to browsers; reached by Node alone), every call is
HMAC-authenticated (`X-Service-Auth`, constant-time comparison, short clock window), and it never logs request text (a test fails if text reaches the logs, see ADR decision 5).
The cost is that Node sends text the defense has not yet seen; that only matters if the service itself is compromised, which is why the three properties above are tested.

**A/B runs stay in Node.** `AI_SERVICE_PARSE` applies to the current prompt only. An offline A/B run with another prompt (`scripts/prompt-ab.js`) always uses the JavaScript
path, so it measures that path; the service would otherwise need a prompt registry for a tool that is not part of serving users.

## Group 2c: the agent runtime (flag `AI_SERVICE_AGENT`; c1 the step loop, c2 approvals, replay and the call-back)

**Which state lives where.** *Node keeps everything durable or tenant-bound*: the `AgentRun` records in MongoDB (`backend/src/modules/agentRuns/agentRun.repository.js`: `create`, `appendStep`,
`setAwaiting`, `claimAwaiting`, `finish`; `agentRun.service.js` for who may decide a run; `backend/src/ai/runtime/memoryStore.js` is the in-memory twin the unit tests use), the caller's role (resolved
from the membership in `backend/src/ai/runtime/runtime.js`), the agent definitions (`backend/src/ai/agents/*.js`: tool handlers, Zod input and output schemas, `describe`, the deterministic
`fallback` reply), **every tool execution** (`backend/src/ai/runtime/tool.js` `executeTool`: argument validation, retries, timeouts, the 8000-character output cap and the injection scan of the output),
who may approve a paused run and the atomic claim that makes an approval happen once (`claimAwaiting`), and the execution of an approved write (`resumeRun` in `runtime.js`). *Python keeps only
the loop's working state, for the life of one request* (`ai_service/src/ai_service/capabilities/agent/loop.py`): the usage counters, `results`, `calls` (duplicate detection), `toolErrors` (withdrawal),
the `untrusted` flag, the step index, budget enforcement and the per-call policy order, the folding of results into the next prompt, the careerCoach prompt (`coach_agent.py`), and the provider-chain
call per step. Python persists nothing and holds no tenant id: it returns the state and the recorded steps as plain JSON (`service/blueprints/agent.py`), and Node stores them (as `stored.pending.state`
when paused). The state's JSON shape (`{results, calls, toolErrors, untrusted}`) is identical in both engines, so either can resume a run the other started.

**c1 scope.** `capabilities/agent/`: `loop.py` (budgets: steps, tokens, wall time, tool calls per step, tool errors; policy order unknown tool, not permitted, withdrawn, write not
available, duplicate; fold; the run record), `redact.py` (the trace redaction, with JavaScript's `JSON.stringify` and UTF-16 slicing reproduced), `coach_agent.py` (the coach as an agent
definition and the model port over the provider chain). Node sends each tool with `permitted` already decided, so the role never reaches Python. There is no endpoint and no Node
wiring in c1; the tool executor is an injected interface, scripted in the tests. In c1 only the career coach was a Python agent definition; the other three followed in task E, part (a) (the last section of this group).

**Parity.** `backend/scripts/record-agent-goldens.js` runs the *real* runtime, tool layer, coach definition and prompt in Node with a scripted model over 25 scenarios and records the prompt
and tools offered at every model call, the outcome of every tool execution, the steps written to the record, and how the run ended (re-running gives identical bytes).
`tests/parity/test_agent_loop.py` drives the Python loop with the same script on a fake clock and compares all of it exactly.

**Differences, each a decision.** (1) A model call cannot be aborted from Python, so the wall-clock budget is checked when the call returns; the JavaScript abandons the call at the
deadline. Either way the late answer is discarded and the run ends on `max_time`; the providers' own timeouts bound the wait. (2) On `budget_exceeded` Python returns no reply: Node
computes the agent's deterministic fallback from the returned state. (3) `summarize` counts UTF-16 code units like JavaScript; a cut that lands inside a surrogate pair is replaced
by U+FFFD where JavaScript would keep the lone surrogate.

### Group 2c, checkpoint c2: approval pauses, replay and the tool call-back into Node

**Decisions (owner).** (1) *Approved writes execute in Node under the existing atomic claim.* The Python loop returns the pause (`status: awaiting_approval`, the tool and its validated arguments);
Node stores it, and when the owner approves, `resumeRun` claims the run, records the approval, runs the write through its own `executeTool` and sends the outcome back inside the state. The service
is then called again to continue from that state (`resume: {state, usage, stepIndex}`). The service has no way to run a write: the call-back refuses write tools on `execute`.
(2) *Read tools go through one call-back endpoint*, `POST /internal/agent-tools/execute` (`backend/src/ai/agentCallback/agentToolCallback.js`), read-only and single-purpose.
(3) *A short-lived per-run token*, minted by Node (`runToken.js`) and bound to the run id, tenant id and user id, expiring with the run's time budget plus a minute (clamped to 30 to 600 seconds).
The service forwards it as an opaque string. **Python never supplies a tenant or user id**: the body is exactly `{runId, tool, args, mode}` and is validated `.strict()`, so a body naming an `orgId`,
`userId`, `tenantId` or `role` is refused with 400.

**What the endpoint checks, in order.** The service HMAC over timestamp, method, path and body digest (`serviceAuth.js`; the path is part of what is signed, so a signature for another endpoint
cannot be replayed here; clock skew 60 s). The token (signature, expiry, purpose, shape). `runId` equals the token's run (a token for run A is refused for run B). The agent comes from the token.
The run exists in the token's tenant, belongs to the token's user and agent, and is still `running`. The role comes from the membership lookup, never from the request. The tool is permitted for that
role. Arguments pass through the tool's input schema, which strips unknown keys, so an argument naming another tenant's id never reaches the handler; the handler's context is `{orgId, userId, role}`
from the token and the membership. `mode: 'validate'` checks arguments (used before a pause) and runs no handler. The log line carries the run id, agent, tool and outcome, never arguments or results.

**Failure is Node's loop, not the model's problem.** Any answer from the call-back other than a well-formed 200 aborts the Python run (`ok: false`, `callback_failed`) and Node finishes the run on its
own JavaScript loop. Nothing from the aborted attempt has been recorded, so the fallback starts from the same state. The same happens for a service that is down, slow, unauthorised or returns a body
that breaks the contract. The JavaScript loop is a permanent fallback, exercised in CI with the flag off, on with the service up, and on with the service down. The call-back address comes only from
`AI_NODE_CALLBACK_URL` in the service's environment, never from a request.

**Where the code is.** Node: `backend/src/ai/runtime/serviceDriver.js` (called from `drive` in `runtime.js` for an agent that declares `pythonAgent`; all five agent definitions do), `backend/src/ai/agentCallback/`.
Python: `capabilities/agent/{loop,replay,callback}.py`, `service/blueprints/agent.py`. Contracts: `ai_service/contracts/agent.run.*.json` (mirrored byte for byte into `backend/src/ai/contracts/`).

**Replay.** `capabilities/agent/replay.py` ports the JavaScript replay of a stored run (same stub tool layer, including how it pulls the next recorded outcome inside a retry). Over the goldens the Python verdict
equals the JavaScript verdict in all 32 scenarios, including the four where the JavaScript replay itself reports a mismatch on its own recorded run (an invalid-argument write refusal, `write_blocked`,
the three-calls boundary, `max_time` with a call in flight): those verdicts are reproduced, not fixed.

**Known limits.** (1) *`max_time` is checked after a model call returns* (owner decision, kept): Python cannot abort an in-flight provider call, so a run can overshoot its wall-clock budget by up to one
model call, bounded by the provider's own timeout; the late answer is discarded and the run ends on `max_time`, the same verdict as the JavaScript loop. Cancelling the call would need thread-level plumbing the
timeouts already make unnecessary. (2) *A fallback re-runs tool reads*: if the service cannot finish a run, Node's loop starts it again from the beginning, so the reads run twice and the model is asked again. The
reads are idempotent and nothing from the aborted attempt was recorded, so the answer is the same; the cost is extra reads and model spend on a failure path (debt TD-42). (3) *The per-provider attempt cap is not
applied across agent steps*: it bounds one call, not a whole run, so a failing provider can be attempted once per step; the step, token and time budgets bound it (debt TD-43). (4) Only the careerCoach has a Python definition.

**The coach's write tool (`saveGoal`), the product flow that exercises all of it.** `careerCoachAgent.js` defines `saveGoal` (title, optional reason; permission `coaching:save`), a write tool, so a coach turn can end as
`awaiting_approval`. `coaching.service.js` then answers with the description and a `pendingRun`; the client shows Approve and Reject (`frontend/src/features/coaching/PendingApproval.jsx`) and posts to
`POST /agent-runs/:id/decision`. The write is `CoachingGoal` (`coachingGoal.model.js`), created by Node in `resumeRun` after the atomic claim, so it happens once: a second or simultaneous approval gets 409 and writes
nothing, and a different user gets 404 and the run keeps waiting for its owner. A coach run now keeps its input (history and retrieved context, secrets masked) in the `AgentRun` so it can be rebuilt on approval.
`test/integration/coachGoal.test.js` covers approve, reject, double and concurrent approve, and a different user, in all three modes; in the service mode the first half and the resume both run in Python (asserted by the
key the model sees and by the `agent.run` counter). Not covered: the reply to the decision is shown in the chat but not appended to the stored session.

### Group 2c, task E part (a): the other agents (hiring, interview, learning, learningPlan)

**What moved.** The three remaining agents run their step loop in the service behind the same flag (`AI_SERVICE_AGENT`), through the same endpoint (`POST /v1/agent/run`) and call-back. The loop (`loop.py`) was
already agent-neutral; what each agent adds is a prompt and a reply shape. Prompts ported: `candidateSummary.v2`, `mockInterviewAgent.v2`, `learningRecommender.v2` (`capabilities/prompts/`), each proven
**byte for byte** against goldens recorded from the JavaScript prompt builders (`record-parse-goldens.js`; `tests/parity/test_security_parse.py`; six inputs per prompt: empty lists, a data tag inside every
untrusted field, an unanswered last question, non-ASCII text, falsy and object tool results). The definitions are in `capabilities/agent/agents.py`.

**Contract.** `agent` is one of `careerCoach | hiring | interview | learning | learningPlan` and `input` has exactly the shape of the agent named (`allOf` with `if/then`, one `$defs` entry each, all closed with
`additionalProperties: false`; the Python model also refuses an input that belongs to another agent). Node sends only the fields a prompt reads: for the hiring agent the candidate's **name** and the match
score and skills, never the email, phone, ids or the match explanation; for the interview agent the role and the transcript; for learning the role and each gap's skill and priority. A turn that is not
that shape is not sent and runs on the JavaScript loop. `outputSchema` (the JSON Schema Node derives from the prompt's Zod schema) is sent for the two structured agents, so the provider is constrained
the way the JavaScript path constrains it; the text agents send none.

**The Zod schema stays the authority.** The service validates the model's JSON against the JSON Schema; Node then parses the reply with the prompt's Zod schema **before it records anything**
(`serviceDriver.js`). A reply that does not pass leaves the run to the JavaScript loop from the same starting state, counted as `ai_service_degraded{reason="bad_output"}`.

**The hiring agent's bindings.** Its tool reads a resume in the *candidate's* organisation, named by the server from the application the recruiter is viewing (`ctx.bindings`). The call-back builds its context
from the run token, so the bindings travel **inside the signed token** (`bnd`: at most four non-empty strings of at most 128 characters), not in the body: the service can neither set nor change them, a
body that carries them is refused (`400`), and a token whose `bnd` was edited fails its signature. Without bindings the tool reads nothing. The other agents carry none.

**The write stays Node's.** `learningPlan` may propose `saveLearningPlan`; the service returns the pause, Node builds the description, stores it, and on approval runs the write under the atomic claim, as for the coach's
`saveGoal`. The stored input is the same, so either engine can resume a plan the other started.

**Proof.** Python: prompt parity (3 tests, 18 inputs), `tests/service/test_agent.py` (the contract for each agent, tagged data in the prompt, a structured reply that matches and one that does not, the approval pause with
no write, an agent given another agent's input refused, no candidate or interview text in a response or a log), `test_contracts.py` (3 new response examples, 5 new invalid requests, shared with Node).
Node: `agentServiceOtherAgents.test.js` (23 tests: what each sends and does not send, the schema for structured agents only, bindings in the token, a reply that fails Zod falls back, the stub-only chain and the
flag off never call the service, the plan pauses and resumes), `agentToolCallback.test.js` (bindings reach the handler, cannot be set from the body, a forged `bnd` is refused, the hiring tool reads the organisation
the token names), `jsonSchema.test.js` (the validator's new `$ref`, `allOf`, `if/then`, `const`, and the token's binding rules) and the integration pass in all three CI modes
(`integration/agentService.test.js`: a real resume in another organisation, read through the call-back, then summarised; interview and learning replies that pass their schemas; one `AgentRun` each).

**What this does not show.** The models are scripted: parity means the same prompts, requests and traces, not the same words. No real model's quality on these three prompts has been measured. The JavaScript
loop remains the permanent fallback and is **not deleted** (the rule is to delete a JavaScript implementation only after its parity has been green on main, in its own commit; that has not been done for any agent).

### Task E part (b): the lab on the Python package alone

The evaluation lab no longer calls JavaScript. `ai_service.lab.scoring` scores pairs in Python (chunking, masking, stub or ONNX embedding, `semantic_score`, `pairwise_score`) and equals `backend/scripts/score-cli.js` on 840 recorded pairs with masking on and off (`tests/goldens/pair_scores.golden.json`). The prompt A/B runs through `structure_resume` with the archived v1 prompt ported byte for byte (`ab_v1.golden.json`); offline its model is a keyword heuristic behind a mock HTTP transport, so the arms are identical by construction. The agent traces come from the Python loop and equal the JavaScript runtime's 400 runs on the same seed, run for run (`traces_js.golden.json`). Notebook 06 compares the ONNX and Ollama retrieval figures with intervals (no claim that either is better: every interval includes zero); notebook 07 reruns the fairness check in Python and stops with an error unless it reproduces the published before and after table within the tolerance in `ai_service/data/fairness-reference.json`. A test fails if a lab module or notebook starts a subprocess. The JavaScript scripts (`score-cli.js`, `prompt-ab.js`, `export-agent-runs.js`) stay as the reference the goldens were recorded from; deleting them is a separate commit once their parity tests have been green on `main`.
