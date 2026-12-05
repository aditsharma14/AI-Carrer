"""The agent runtime's step loop, a port of backend/src/ai/runtime/runtime.js (ADR 0013, checkpoint c).

Python owns the loop's working state for ONE request: the counters, the budgets and the per-call policy. Node owns everything durable
or tenant-bound: the AgentRun records, the caller's role, the tool handlers and their execution, and the deterministic fallback reply.
Python persists nothing; what it returns (the steps and the state) is plain JSON for Node to store."""
