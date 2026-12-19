# One image, two processes: the API (default CMD) and the queue worker
# (`node src/worker.js`, set by docker-compose / the orchestrator). They share
# code and dependencies but are deployed and scaled separately, as
# docs/ARCHITECTURE.md §9 describes.
#
# glibc rather than Alpine's musl: pdf-parse pulls in a native canvas binding, and glibc has the widest prebuilt-binary support.
# The runtime stage is distroless (Node and glibc only, no shell, package manager, perl or util-linux): Trivy reported HIGH and
# CRITICAL advisories in the Debian packages of node:22-slim that Debian has not fixed (docs/evidence/security/), and the
# distroless image scans clean. Debug it with `docker run --entrypoint /busybox/sh gcr.io/distroless/...:debug`, not in production.

# ---- deps: production dependencies only, cached until the lockfile changes ----
FROM node:25-trixie-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- runtime ------------------------------------------------------------------
FROM gcr.io/distroless/nodejs22-debian13:nonroot AS runtime
ENV NODE_ENV=production
# The image's entrypoint is /nodejs/bin/node; clearing it and putting node on PATH keeps `node src/worker.js` (compose, orchestrators) working.
ENV PATH=$PATH:/nodejs/bin
ENTRYPOINT []
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

# Never run as root inside the container: the :nonroot tag runs as uid 65532.
USER 65532

EXPOSE 4000

# Liveness only (/health never touches MongoDB or Redis). The orchestrator's readiness probe should use /ready. Overridden for the
# worker, which has no HTTP port. Exec form: there is no shell in this image.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "src/server.js"]
