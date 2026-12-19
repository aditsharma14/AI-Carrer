# Owner tasks

Things only the repository owner can do (accounts, secrets, DNS, billing, repo settings). Nothing here has been done.
Click-by-click steps are added per phase as the work that needs them lands.

## Open
- [ ] Review the `backend/package-lock.json` working-tree change. It is a line-ending-only difference (no content
  change, see `docs/evidence/baseline/lockfile-diff.txt`) that existed before this run began. It was left unstaged.
- [ ] (Phase 1) If gitleaks finds a real secret in history: rotate it at the provider, then confirm here.
- [ ] (Phase 2) VM, domain, Groq key, analytics, uptime monitor, inviting the first 20 users: steps are added when Phase 2 lands.

## Real-model evaluation (optional, free tiers only)

The weekly workflow `AI evaluation (manual)` (`.github/workflows/eval.yml`) runs on Mondays 04:00 UTC and on demand. Until you add the two secrets it reports "skipped: no keys" and stays green. To turn it on:

1. Groq: sign in at console.groq.com, open API Keys, press Create API Key, name it `ai-career-eval`, copy the key (shown once).
2. Hugging Face: sign in at huggingface.co, Settings, Access Tokens, New token, type Read, name `ai-career-eval`, copy it.
3. GitHub: your repository, Settings, Secrets and variables, Actions, New repository secret. Name `GROQ_API_KEY`, paste the Groq key, Add secret. Repeat with name `HF_TOKEN` and the Hugging Face token.
4. Actions tab, workflow "AI evaluation (manual)", Run workflow, keep the defaults, and open the run's `eval-results` artifact when it finishes. Send the numbers back and they go into `docs/measurements/`.

Both free tiers are rate-limited; the workflow uses concurrency 2 and one provider at a time.
