# The AI service image: Flask under gunicorn, runtime dependencies only (requirements.txt), no notebooks and
# no lab. Two stages: dependencies are installed into a virtualenv in the builder, and only that virtualenv and the
# service code reach the runtime image, which has no pip cache, compiler or build tools.
# The base is pinned to an exact Python patch version on Debian slim; bump it deliberately.

# ---- builder ------------------------------------------------------------------
FROM python:3.13.1-slim-bookworm AS builder
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
# WITH_ONNX=true also installs the real embedding model's runtime (onnxruntime, tokenizers, huggingface_hub, numpy): about 50 MB more.
# The default image has none of it, and the model itself is never baked in: it is downloaded on first use.
ARG WITH_ONNX=false
COPY requirements.txt requirements-onnx.txt ./
RUN if [ "$WITH_ONNX" = "true" ]; then pip install -r requirements-onnx.txt; else pip install -r requirements.txt; fi

# ---- runtime ------------------------------------------------------------------
FROM python:3.13.1-slim-bookworm AS runtime
ENV PATH="/opt/venv/bin:$PATH" PYTHONPATH=/app/src PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PORT=5001
WORKDIR /app
# A fixed non-root user: never run as root inside the container.
RUN groupadd --system --gid 10001 app && useradd --system --uid 10001 --gid app --no-create-home app
COPY --from=builder /opt/venv /opt/venv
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
