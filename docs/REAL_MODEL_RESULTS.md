# Real-model results

**Status: NOT RUN. Needs the owner.** No real-model number exists in this repository. Every other number in the docs comes from the stub provider or a synthetic data set.

To fill this document, set a key in the environment (never in a file) and run one command from the repository root:

```bash
GROQ_API_KEY=... HF_TOKEN=... npm run eval:real-models
```

Needs: `GROQ_API_KEY` and/or `HF_TOKEN` (or `OLLAMA_BASE_URL` for a local model). With none of them the command runs nothing and writes nothing. With a key it runs the real-model evaluation (`backend`: `npm run eval:real`, parse, retrieval and RAG) and the Python tests marked `real` (`ai_service`: `pytest -m real`), then appends a dated section below with each exit status and the last lines of output. It makes real, billable API calls to the providers you configure.
