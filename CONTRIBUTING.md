# Contributing to DOOM PDF

Thanks for contributing! Follow the workflow and checks below to keep changes focused, safe, and easy to review.

## Branch & Pull Request Workflow

1. Create a new branch from `main` using a descriptive prefix:
   - `feat/<short-description>` for new features
   - `fix/<short-description>` for bug fixes
   - `refactor/<short-description>` for structural refactors
   - `docs/<short-description>` for documentation updates
2. Keep commits small and focused. Avoid mixing behavior changes with refactors or unrelated formatting.
3. Never commit secrets, real `.env` files, or API keys. Only update `.env.example` / `server/.env.example` with placeholder or empty values.
4. Open a pull request against `main`. Pull requests automatically run the CI workflow in [.github/workflows/ci.yml](.github/workflows/ci.yml):
   - **frontend:** `npm ci`, `npm run lint`, `npm run build`, `npm run test`
   - **server:** Python 3.11 + `server/requirements.txt` + `pytest httpx`, then `pytest server/`
5. Summarize what changed, how you verified it, and any environment variable changes in the PR description.

## Commands

### Frontend

```bash
npm ci           # Install exact dependencies
npm run dev      # Start Vite dev server (http://localhost:5173)
npm run lint     # Run oxlint across the codebase
npm run build    # Build production bundle into dist/
npm run test     # Run scripts/test-*.js via scripts/run-tests.js
```

### Backend (`server/`)

```bash
pip install -r server/requirements.txt pytest httpx
npm run test:server        # Runs: pytest server/
# Or run directly:
python server/test_server.py
```

### Docker Verification (Backend)

```bash
docker build -t doompdf-server ./server
```

## Notes

- See [TEST_FINDINGS.md](TEST_FINDINGS.md) for current known test baseline issues before opening PRs that touch test scripts.
- See [server/README.md](server/README.md) for backend runtime constraints (single worker, 512 MB RAM target, Linux in Docker).
