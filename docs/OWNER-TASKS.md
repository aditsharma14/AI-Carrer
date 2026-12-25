# Owner tasks

Things only the repository owner can do (accounts, secrets, DNS, billing, repo settings). Nothing here has been done.
Click-by-click steps are added per phase as the work that needs them lands.

## Open
- [ ] Review the `backend/package-lock.json` working-tree change. It is a line-ending-only difference (no content
  change, see `docs/evidence/baseline/lockfile-diff.txt`) that existed before this run began. It was left unstaged.
- [ ] (Phase 1) If gitleaks finds a real secret in history: rotate it at the provider, then confirm here.
- [ ] (Audit round 2) On every deployed database, once: `cd backend && node scripts/backfill-embeddings.js --refresh` (section "Replace old embedding text after the round 2 masking change" below). Not run by the maintainers on any real database.
- [ ] (Audit round 2) The Security workflow is red on Trivy (glibc `libc6` CVE-2026-146838 in the API image, Debian 13.8) and pip-audit (`pillow` 13.0.0 CVE-2026-137940, lab requirements only); neither has a fixed version yet (docs/KNOWN_LIMITATIONS.md item 13). Decide: wait for the fixes (the scans then pass unchanged), or change the base image / drop the lab's matplotlib. One pip-audit ignore exists for the pillow advisory (reviewed by 2027-01-20, remove when Pillow 13.1.0 is on PyPI); none for glibc, which Debian rates minor/no-dsa and which this API cannot reach (no locales in the distroless image).
- [ ] (Phase 2) VM, domain, Groq key, analytics, uptime monitor, inviting the first 20 users: steps are added when Phase 2 lands.

## Replace old embedding text after the round 2 masking change (once per deployed database)

Before this change the summary, skills, experience and education fields went into embedding chunks without email, phone, address and name masking; chunks already stored may still hold such text. Nothing in the repository runs the fix on a real database. On each deployed environment, once, from `backend/` with that environment's variables set:

```
cd backend && node scripts/backfill-embeddings.js --refresh
```

It re-chunks every current resume version with the masking now in force and removes the old rows (details and what to check: docs/RUNBOOK.md, "Stored vectors or chunk texts may hold text that is now masked").

## Real-model evaluation (optional, free tiers only)

The weekly workflow `AI evaluation (manual)` (`.github/workflows/eval.yml`) runs on Mondays 04:00 UTC and on demand. Until you add the two secrets it reports "skipped: no keys" and stays green. To turn it on:

1. Groq: sign in at console.groq.com, open API Keys, press Create API Key, name it `ai-career-eval`, copy the key (shown once).
2. Hugging Face: sign in at huggingface.co, Settings, Access Tokens, New token, type Read, name `ai-career-eval`, copy it.
3. GitHub: your repository, Settings, Secrets and variables, Actions, New repository secret. Name `GROQ_API_KEY`, paste the Groq key, Add secret. Repeat with name `HF_TOKEN` and the Hugging Face token.
4. Actions tab, workflow "AI evaluation (manual)", Run workflow, keep the defaults, and open the run's `eval-results` artifact when it finishes. Send the numbers back and they go into `docs/measurements/`.

Both free tiers are rate-limited; the workflow uses concurrency 2 and one provider at a time.

## Public demo (when you deploy one)

The code is done and tested; turning it on is configuration. In the environment of the API and the worker (never in a file in the repository):

1. Pick a password of 12 or more characters for the seeded accounts and set `DEMO_PASSWORD` to it.
2. Set `DEMO_MODE=true`. The server refuses to start if `DEMO_PASSWORD` is missing.
3. When you build the frontend, set `VITE_SIGNUP_CLOSED=true` so the sign-up form shows the "closed" notice.
4. Run `npm run demo:seed` once in `backend/` (or let the first nightly reset create the accounts; until one of them runs, the buttons answer "not seeded yet").
5. Set `VITE_CONTACT_EMAIL` when you build the frontend to a mailbox you read; the privacy page shows it. Without it the page says "open an issue in the project repository".
6. Have the privacy and terms pages read by someone who knows the law where you operate. They describe what the software does; they are not legal advice.
7. Analytics stay off. To turn them on, host a cookie-less analytics script yourself and build the frontend with `VITE_ANALYTICS_SRC` (https only) and `VITE_ANALYTICS_DOMAIN`.
8. A real waitlist (collecting visitors' email addresses) needs a decision from you about where those addresses are stored and for how long; until then `VITE_SIGNUP_CLOSED=true` shows a closed-sign-ups notice and collects nothing.


## Put the demo on a server (free Oracle Cloud Always Free VM, or any Linux machine with Docker)

The stack is tested here (docs/evidence/phase2-prod-overlay-boot.txt): Caddy in front, TLS by itself, only ports 80 and 443 open, secrets required. What only you can do:

1. Create an Always Free "VM.Standard.A1.Flex" (Ampere, arm64) instance with Ubuntu, 2 OCPU and 12 GB memory is enough. The images build for arm64 in CI.
2. In the instance's network settings (VCN, security list), allow inbound TCP 22 (your IP only), 80 and 443 (anywhere). On the VM also run `sudo ufw allow 80,443/tcp` if ufw is on.
3. Install Docker: `curl -fsSL https://get.docker.com | sudo sh`, then `sudo usermod -aG docker $USER` and log in again.
4. Buy or choose a domain (a free subdomain from a DNS provider works) and add an `A` record (or `AAAA`) pointing to the VM's public IP. Wait until `nslookup your.domain` shows it.
5. On the VM: `git clone <this repository>` and `cd` into it, `cp .env.prod.example .env.prod`, then fill it in: `SITE_ADDRESS` and `PUBLIC_URL` (your domain, `https://`), and each secret with `openssl rand -hex 32`. Add the demo variables from the section above to `backend/.env` (`DEMO_MODE=true`, `DEMO_PASSWORD=...`).
6. Start it: `docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env.prod up -d --build`. The first start downloads and builds for a few minutes; Caddy asks Let's Encrypt for the certificate once the domain resolves.
7. Open `https://your.domain/ready`: it should answer `"status":"ready"`. Then run `docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api node -e "console.log('ok')"` only if you need a shell; the demo accounts are created by the nightly reset or by `npm run demo:seed`.
8. Uptime monitor (free): create a free account at UptimeRobot (or similar), add an HTTPS monitor for `https://your.domain/ready` every 5 minutes, and send alerts to your email.
9. Check it before anyone else does (two commands, from `backend/`, on any machine with Node 22): `npm run check:deployment -- https://your.domain` (read-only: liveness, readiness, HTTPS, headers, refused anonymous calls), then `node scripts/smoke-deployment.js https://your.domain/api/v1 --yes` (signs up one throwaway account, signs in, refreshes, deletes the account again; it needs `--yes` because it writes to the server). Both must end with all steps passed. If the second fails, it says which step and prints the address of any account left behind.
10. Take a backup and prove you can go back, before the first tester: on the VM run `docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api node scripts/backup.js` and keep the file it names; the rehearsal of restoring it into a fresh database is `npm run backup:check` (docs/BACKUP_RESTORE.md). To roll back a bad release: `git checkout <last good commit>` and the same `up -d --build` command from step 6 (schema changes are kept backward compatible, so the old code reads the new data; docs/DEPLOYMENT.md section 9).
11. Invite your 20 testers by sending them the link; the sign-in buttons need no password.

## Trivy exception expires on 2027-01-08
1. `.trivyignore.yaml` accepts CVE-2026-146838 (libc6, Debian 13 base) until 2027-01-08. After that date the Security scans job fails again by itself.
2. Before then, rebuild the images (a fixed libc6 may be out) and delete the entry. Only if there is still no fix and you accept the reason in the file, change `expired_at` yourself.
