"""The provider layer ported from backend/src/ai/client (ADR 0013, group 2a): open-model chat over Groq, Hugging Face and Ollama,
one repair retry on bad JSON, a circuit breaker per provider and an ordered fallback chain.

The stub provider is deliberately NOT here: it needs a caller-supplied JavaScript ``mock()``, so a chain that reaches the stub
is finished by Node (see ``backend/src/ai/client/aiClient.js``)."""
