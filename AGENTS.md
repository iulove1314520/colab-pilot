# Repository Guidelines for Agents & Contributors

Run these exact local CI parity checks (matching `.github/workflows/ci.yml`) before opening or updating a pull request.

## Python (Backend & Deploy)

Ruff configuration lives at the repository root in `ruff.toml`, and mypy configuration lives in `pyproject.toml`; both cover `backend/` and `deploy/`.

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

# 4. Typecheck Python (backend and deploy, non-test modules)
mypy backend deploy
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

Pre-commit hooks are configured in `.pre-commit-config.yaml` and cover:

- **Python (`backend/` and `deploy/`)**: `ruff-check`, `ruff-format`, and `mypy` (pinned to the same Ruff and mypy versions as `backend/requirements-dev.txt`).
- **File & secret hygiene**: `check-yaml`, `check-json`, `check-merge-conflict`, `detect-private-key`, `end-of-file-fixer`, and `trailing-whitespace` (`pre-commit-hooks`).
- **Deployment shell scripts (`deploy/install.sh`, `deploy/backup-daily.sh`)**: `shellcheck` (`shellcheck-py`).
- **Frontend & OpenAPI contract**: local hooks for ESLint (`npm --prefix frontend run lint`, on `^frontend/`), TypeScript (`npm --prefix frontend run typecheck`, on `^frontend/`), and OpenAPI type freshness (`npm --prefix frontend run openapi:check`, on `contracts/openapi.json` and `frontend/src/types/openapi.generated.ts`).

The local frontend hooks require `frontend/node_modules` to be installed (`cd frontend && npm ci`); they are scoped to frontend/OpenAPI paths so backend-only and deploy-only commits do not require Node.js. Full test suites (`pytest`, `npm test`), Vite production builds, bundle hygiene, and Docker builds/compose validation remain outside pre-commit and should still be run manually before pushing.

```bash
# Install git pre-commit hooks
pre-commit install

# Run hooks manually across all files (requires `npm ci` in frontend/)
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
