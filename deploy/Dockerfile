FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY backend/requirements.lock .
RUN python -m pip install --no-cache-dir --require-hashes -r requirements.lock
RUN mkdir /data && chown 10001:10001 /data
COPY backend/*.py ./
COPY backend/migrations/ ./migrations/
USER 10001:10001
CMD ["python","-m","uvicorn","main:create_app","--factory","--host","0.0.0.0","--port","8000","--no-access-log"]
