# The AI service image: Flask under gunicorn, runtime dependencies only (requirements.txt), no notebooks and
# no lab. Two stages: dependencies are installed into a virtualenv in the builder, and only that virtualenv and the
# service code reach the runtime image, which has no pip cache, compiler or build tools.
# The base is pinned to an exact Python patch version on Alpine; bump it deliberately. Alpine rather than Debian: Trivy
# reported HIGH/CRITICAL advisories in Debian 12 and 13 packages with no fix published, while every Alpine finding had a fix that
# `apk upgrade` applies (docs/evidence/security/). The dependencies are pure Python or ship musllinux wheels.

# ---- builder ------------------------------------------------------------------
FROM python:3.13.18-alpine AS builder
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
# WITH_ONNX=true also installs the real embedding model's runtime (onnxruntime, tokenizers, huggingface_hub, numpy): about 50 MB more.
# The default image has none of it, and the model itself is never baked in: it is downloaded on first use.
ARG WITH_ONNX=false
COPY requirements.txt requirements-onnx.txt ./
RUN if [ "$WITH_ONNX" = "true" ]; then pip install -r requirements-onnx.txt; else pip install -r requirements.txt; fi

# ---- runtime ------------------------------------------------------------------
FROM python:3.13.18-alpine AS runtime
ENV PATH="/opt/venv/bin:$PATH" PYTHONPATH=/app/src PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PORT=5001
WORKDIR /app
# Patch the OS packages published since the base image was built (busybox, sqlite had HIGH advisories with fixes available;
# docs/evidence/security/).
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/python3.13/site-packages/pip* /usr/local/lib/python3.13/site-packages/setuptools* /usr/local/lib/python3.13/site-packages/wheel* /usr/local/bin/pip*
# A fixed non-root user: never run as root inside the container.
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app -H app
COPY --from=builder /opt/venv /opt/venv
# pip (and the urllib3 and msgpack copies it vendors) is an installer, not part of the service: remove it from the runtime venv.
RUN rm -rf /opt/venv/lib/python3.13/site-packages/pip* /opt/venv/bin/pip*
COPY src/ai_service/__init__.py ./src/ai_service/__init__.py
COPY src/ai_service/service ./src/ai_service/service
COPY src/ai_service/capabilities ./src/ai_service/capabilities
USER app
EXPOSE 5001

# Liveness only (/health needs no secret and touches nothing). /ready also reports whether the secret is set.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import os,sys,urllib.request as u; sys.exit(0 if u.urlopen('http://127.0.0.1:'+os.environ.get('PORT','5001')+'/health', timeout=2).status==200 else 1)"

# ONE worker process with threads (WEB_CONCURRENCY=1). A chat completion waits on a provider for up to AI_TIMEOUT_MS (120 s by default), so
# the load is I/O-bound and threads serve it; and the circuit breakers are per process, so one process keeps one view of each provider's
# health (ADR 0013). The scoring capabilities are CPU-bound Python and share the one process's interpreter lock: raise WEB_CONCURRENCY only
# after measuring, and accept that each worker then keeps its own breaker state. The gunicorn timeout is
# above a three-provider chain; the Node client cuts a slow request first and a stuck worker is still reclaimed.
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:${PORT} --workers ${WEB_CONCURRENCY:-1} --worker-class gthread --threads ${GUNICORN_THREADS:-8} --timeout ${GUNICORN_TIMEOUT:-400} --graceful-timeout 20 --access-logfile - --access-logformat '%(h)s %(m)s %(U)s %(s)s %(D)s' 'ai_service.service.app:create_wsgi_app()'"]
