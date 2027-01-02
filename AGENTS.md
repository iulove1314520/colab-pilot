# Repository Guidelines for Agents & Contributors

Run these exact local CI parity checks (matching `.github/workflows/ci.yml`) before opening or updating a pull request.

## Python (Backend & Deploy)

Ruff configuration lives at the repository root in `ruff.toml` and covers both `backend/` and `deploy/`.

From the repository root:

```bash
# 1. Verify backend lockfile parity against backend/requirements.txt (CI uses pinned uv 0.13.10)
(
  set -euo pipefail
  TMP_LOCK="$(mktemp)"
  trap 'rm -f "$TMP_LOCK"' EXIT
  cp backend/requirements.lock "$TMP_LOCK"
  uv pip compile --quiet --generate-hashes --universal --python-version 3.12 --no-upgrade --output-file "$TMP_LOCK" backend/requirements.txt
  diff -u <(grep -v '^#    uv pip compile' backend/requirements.lock) <(grep -v '^#    uv pip compile' "$TMP_LOCK")
)

# 2. Check Python formatting (strict, no modifications)
ruff format --check backend deploy

# 3. Check Python lint rules (includes McCabe complexity <= 12)
ruff check backend deploy
```

To regenerate `backend/requirements.lock` after editing `backend/requirements.txt`:

```bash
uv pip compile --generate-hashes --universal --python-version 3.12 --output-file backend/requirements.lock backend/requirements.txt
```

To auto-format Python files locally:

```bash
ruff format backend deploy
```

Run backend tests and contract validation from `backend/`:

```bash
cd backend
pytest -n auto -q
```

## Pre-commit Hooks

Pre-commit hooks are configured in `.pre-commit-config.yaml` and pinned to the same Ruff version as `backend/requirements-dev.txt`:

```bash
# Install git pre-commit hooks
pre-commit install

# Run hooks manually across all files
pre-commit run --all-files
```

## Frontend

From `frontend/` (after `npm ci`):

```bash
cd frontend
npm run openapi:check
npm run typecheck
npm run lint
npm test
npm run build:vite # CI build (typecheck already ran above); use `npm run build` locally to run `tsc --noEmit && vite build`
node scripts/check-bundle-hygiene.mjs
```

## Deployment

From the repository root:

```bash
# 1. Build backend and web production images with BuildKit (honors .dockerignore and deploy/Dockerfile.web.dockerignore)
docker buildx build -f deploy/Dockerfile .
docker buildx build -f deploy/Dockerfile.web .

# 2. Validate Docker Compose manifests and overlays
PILOT_TOKEN=dummy docker compose -f docker-compose.yml config --quiet
PILOT_TOKEN=dummy docker compose -f docker-compose.yml -f deploy/web.yml config --quiet
PILOT_TOKEN=dummy docker compose -f docker-compose.yml -f deploy/integrations.yml config --quiet
PILOT_TOKEN=dummy docker compose -f docker-compose.yml -f deploy/telemetry.yml config --quiet
PILOT_TOKEN=dummy docker compose -f docker-compose.yml -f deploy/web.yml -f deploy/integrations.yml -f deploy/telemetry.yml config --quiet
PILOT_TOKEN=dummy docker compose -f docker-compose.yml -f deploy/web.yml -f deploy/release.yml config --quiet

# 3. Lint deployment shell scripts (strict)
shellcheck deploy/install.sh deploy/backup-daily.sh
```
