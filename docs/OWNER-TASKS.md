# Owner tasks

Things only the repository owner can do (accounts, secrets, DNS, billing, repo settings). Nothing here has been done.
Click-by-click steps are added per phase as the work that needs them lands.

## Open
- [ ] Review the `backend/package-lock.json` working-tree change. It is a line-ending-only difference (no content
  change, see `docs/evidence/baseline/lockfile-diff.txt`) that existed before this run began. It was left unstaged.
- [ ] (Phase 1) If gitleaks finds a real secret in history: rotate it at the provider, then confirm here.
- [ ] (Phase 2) VM, domain, Groq key, analytics, uptime monitor, inviting the first 20 users: steps are added when Phase 2 lands.
