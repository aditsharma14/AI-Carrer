# Releases and rollback (R6)

## Cutting a release

1. Merge to `main` and wait for the **CI** run on that commit to be green (all 8 jobs, three integration passes).
2. `git tag v1.2.3 && git push origin v1.2.3`. That starts [`release.yml`](../.github/workflows/release.yml), which runs in order:
   - **verify**: fails unless a green CI run exists for exactly this commit; builds the images and starts the stack with `docker compose`, then checks `/ready`, `/health` and the web app (the docker smoke test); then runs `scripts/migration-rollback-check.js` against a fresh MongoDB.
   - **publish**: builds and pushes `ghcr.io/<owner>/ai-career-api` and `ai-career-web` with tags `1.2.3`, `1.2`, and the commit SHA (needs `verify`).
   - **notes**: generates the changelog with `node ops/release/changelog.js` (commit subjects since the previous tag, grouped by prefix, reverts and unprefixed commits kept visible) and creates the GitHub release.

The full suite is not re-run on the tag: the release requires the green CI run for the same commit instead. (Calling `ci.yml` as a reusable workflow was rejected: its debt-ratchet step diffs against `github.event.before`, which is all zeros on a tag push.)

Preview the notes locally: `node ops/release/changelog.js --version v1.2.3`.

## Rolling back (one command)

```
node ops/release/rollback.js v1.2.2            # prints the plan
node ops/release/rollback.js v1.2.2 --apply    # runs the schema step (needs MONGODB_URI), prints the rest
```

It compares the migrations in your checkout with those at the target tag and prints: the migrations to run down (`npm run migrate -- down --steps N`, newest first), the two image tags to redeploy, and the verification step. It stops with `BLOCKED` when a migration the target lacks has no `down()`; then restore from a backup instead ([BACKUP_RESTORE.md](BACKUP_RESTORE.md)). Redeploying the images is done on the host; this repository holds no credentials for it, so the script never does it.

Order matters: revert the schema first only if the older code cannot run on the newer schema; migrations here are additive and the older code runs on both, so redeploying the images first is also safe. Check the notes of the release you are leaving.

## What is tested

- `backend/test/releaseTools.test.js`: the changelog grouping and the rollback plan on a throwaway git repository (including the refusal of a migration without `down()`), and the order of the release jobs.
- `scripts/migration-rollback-check.js` (CI integration job and the release `verify` job): on a database with synthetic seed data, each migration's `down` changes the indexes, leaves every document untouched, and `up` afterwards restores the exact starting state. SIMULATED data.

## Not tested

The release workflow itself has not been run: running it publishes images and a GitHub release, which needs the owner to push a tag. The first real tag is its first test. `gh run list --commit` in `verify` is unproven against a tag-triggered run.
