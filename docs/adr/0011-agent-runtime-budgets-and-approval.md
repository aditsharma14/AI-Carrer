# 0011. One agent runtime: a tool registry, a budgeted loop, and approval for writes

Status: Accepted   ·   Date: 2026-12-05   ·   Findings AGT-01, AI-01, AI-02 (agent part)

## Context

Four agents each carried a copy of the same loop (a three-round cap, tool closures bound to the tenant). There was no token or time budget, no record of what
a run did, no way to let an agent write data safely, and tool output (stored resume and transcript text) went into prompts unchecked. See
[0003](0003-single-ai-chokepoint.md) (one AI client) and [0004](0004-prompt-injection-defense.md) (untrusted text).

## Decision

One runtime, `backend/src/ai/runtime/`, with **no agent framework** and no new dependency. An agent is data: a name, its tools, and a `build` function that gives
the prompt, a stub reply and a deterministic fallback answer.

1. **Tool registry.** A tool has a name, Zod input and output schemas, a description, a required permission (the RBAC matcher) and a handler called as
   `handler(args, ctx)`. `ctx` (tenant, user, role, server-side bindings) is built by trusted code. **The model supplies arguments only**; unknown argument
   keys are stripped, so `orgId` or `userId` in model arguments never reach a handler. Output is validated too.
2. **Budgets** from config: max steps, max total tokens, max active wall time (an approval wait does not count), max tool calls per step. Exceeding one ends the
   run with `status: budget_exceeded` and a typed reason, never an exception, and the caller still gets the agent's own deterministic fallback answer, flagged `degraded`.
3. **Tool failures are data, not exceptions.** Invalid arguments, a handler error, a timeout or a wrong-shaped result go back to the model as a structured error with
   a short code (no stack, nothing from another tenant), with bounded retries per tool; a tool that keeps failing is withdrawn for the run.
4. **Tool output is untrusted.** Every string goes through the injection scanner and the prompts wrap it as a data block. If any output was flagged, **every write
   tool is refused** for the rest of the run (`write_blocked`).
5. **Writes need approval.** A write tool never runs on the model's say-so: the run persists `pending` (tool, arguments, a human description, its state) and ends
   `awaiting_approval`. `POST /agent-runs/:runId/decision` resumes it. The claim is a compare-and-set (only the owner, only once), the permission is checked again,
   the action is audited, and the run continues with its stored usage. The first write tool saves a learning plan (`POST /learning/plans`).
6. **Every run is a tenant-scoped `AgentRun`** (agent, user, status, reason, budget, usage, and each step: model call with provider, model, prompt version, tokens,
   latency; tool call with redacted arguments and a result summary), secrets redacted, 30-day TTL. `GET /agent-runs/:id` returns it to its owner or an `org_admin`; anyone
   else gets the same 404 as for a run that does not exist.
7. **Replay.** `replayRun` re-executes a stored run's recorded model decisions and tool outcomes through the real loop and reports any difference in the tool-call
   sequence or ending. It replays the runtime, not the model or the handlers (a trace keeps summaries, not raw outputs), and a run resumed after approval is replayed up to its pause.
8. **Conversation history is bounded by tokens** (`ai/context/historyWindow.js`): the newest messages that fit, a deterministic summary of what was dropped, no model call (AI-01).

## Options considered

- **A framework (LangGraph, CrewAI, AutoGen):** earns its cost with many agents and graph control flow; here four small agents and one loop. Rejected, as in ARCHITECTURE §7.2.
- **Let the model call write tools directly with an allow-list:** a poisoned resume could then steer a write. Approval and the flagged-output rule make that fail closed.
- **Store raw tool outputs for exact replay:** they contain personal data; summaries are enough to debug and to replay the runtime's own decisions.

## Consequences

Every agent has the same guarantees and the same metrics (`agent_runs_total`, steps per run, tool calls and errors by tool, budget exhaustions, approval waits).
Cost: the approval step has an API but **no user interface yet**; the write tool is reachable only through `POST /learning/plans`; and there is no measured evaluation of
agent task success on a real model (scenario tests use a scripted provider; the lab's traces are synthetic).

## Revisit when

A second write tool is added (check the permission and approval review again), or real AgentRun data exists to evaluate task success.
