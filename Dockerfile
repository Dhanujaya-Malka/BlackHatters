FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Create non-root user for container hardening
RUN groupadd --gid 1000 ctfgroup && \
    useradd --uid 1000 --gid ctfgroup --shell /bin/bash --create-home ctfuser

COPY requirements.txt requirements-prod.txt ./
RUN pip install --no-cache-dir -r requirements-prod.txt

COPY app ./app
COPY init_db.py ./

RUN mkdir -p /app/uploads && chown -R ctfuser:ctfgroup /app

USER ctfuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)" || exit 1

# Run DB initialization idempotently, then start single async Uvicorn worker (optimal for 2 GB RAM & shared in-memory rate limits)
CMD ["sh", "-c", "python init_db.py && uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --proxy-headers"]
