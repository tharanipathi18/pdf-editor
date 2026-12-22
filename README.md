# DOOM PDF (`pdf-editor`)

Privacy-first PDF and document toolkit combining fast client-side browser processing with a dedicated zero-retention Python backend for high-fidelity conversions and direct PDF text editing.

## Features

### Client-Side Tools (100% in the browser)
- **Organize:** Merge PDF, Split PDF, Organize PDF (reorder/rotate/delete pages)
- **Optimize:** Compress PDF
- **Edit & Sign:** Sign PDF, Watermark & Page Numbers
- **Convert:** JPG to PDF, PDF to JPG, Scan to PDF
- **Security:** Protect & Unlock PDF

### Server-Powered Tools (zero-retention backend)
- **Edit PDF:** Direct text inspection, background-matched redaction, and reflowed text replacement via PyMuPDF (`POST /api/inspect-pdf`, `/api/pdf-layout`, `/api/pdf-edit`, `/api/apply-pdf-edits`)
- **PDF to Word:** Chunked layout and table reconstruction to `.docx` via `pdf2docx` (`POST /api/pdf-to-word`)
- **Word to PDF:** Native `.docx`/`.doc` to PDF via LibreOffice Writer (`POST /api/word-to-pdf`)
- **PPT to PDF:** Native `.pptx`/`.ppt` to PDF via LibreOffice Impress (`POST /api/ppt-to-pdf`)

See [server/README.md](server/README.md) for backend architecture, Docker runtime constraints, resource limits, and deployment notes.

## Architecture

```
┌───────────────────────────┐        HTTPS (REST + X-API-Key)        ┌─────────────────────────────────────┐
│   Frontend (Vercel)       │  ───────────────────────────────────►  │   Backend (Render · Docker)         │
│   React 19 + Vite 8       │                                        │   FastAPI + Uvicorn (1 worker)      │
│   pdf-lib / pdfjs-dist    │  ◄───────────────────────────────────  │   LibreOffice Writer & Impress      │
│   10 local browser tools  │        PDF / DOCX / JSON               │   PyMuPDF + pdf2docx (zero retention)│
└───────────────────────────┘                                        └─────────────────────────────────────┘
```

- **Frontend (`src/`):** React 19, Vite 8, Tailwind CSS v4. Runs 10 tools entirely in the browser and calls the backend only for the 4 precision tools.
- **Backend (`server/`):** Modular FastAPI service (`app.py`, `config.py`, `security.py`, `rate_limit.py`, `jobs.py`, `process_utils.py`, `routes/`) packaged in Docker on Linux with LibreOffice, PyMuPDF, and `pdf2docx`. Temporary files are stored in isolated per-job directories under `/tmp/doompdf_<uuid>/` and deleted immediately after completion or TTL expiry.

## Local Development

### Frontend

Requires Node.js 22+ and npm.

```bash
npm ci
cp .env.example .env.local   # Set VITE_API_URL=http://127.0.0.1:8000 if running backend locally
npm run dev
```

The Vite dev server runs at `http://localhost:5173`.

### Backend

The supported production runtime is **Linux in Docker** (LibreOffice UNO and POSIX process-group cleanup).

```bash
cd server
cp .env.example .env         # Adjust ALLOWED_ORIGINS / API_KEY for local dev
docker build -t doompdf-server .
docker run --rm -p 8000:8000 --env-file .env doompdf-server
```

Verify the backend health probe:

```bash
curl http://localhost:8000/health
```

For quick non-Docker Python checks (without LibreOffice):

```bash
pip install -r server/requirements.txt pytest httpx
cd server
uvicorn app:app --host 127.0.0.1 --port 8000
```

## Environment Variables

Copy the example files and fill in your real values (never commit real secrets):

- **Frontend:** [.env.example](.env.example)
  - `VITE_API_URL` — Backend API base URL (HTTPS required in production; `http://localhost` allowed for local dev).
  - `VITE_CONVERSION_API_URL` — Optional legacy alias for `VITE_API_URL` (used only when `VITE_API_URL` is unset).
  - `VITE_API_KEY` — Sent as the `X-API-Key` header on expensive backend routes. Leave empty in local dev when the backend `API_KEY` is unset. Note that `VITE_*` variables are bundled into client-side JS at build time.
- **Backend:** [server/.env.example](server/.env.example)
  - `HOST`, `PORT`, `UVICORN_WORKERS`
  - `ALLOWED_ORIGINS` — Comma-separated CORS allowlist (defaults to `https://doom-pdf.vercel.app,http://localhost:5173`).
  - `API_KEY` — Expected `X-API-Key` value for conversion and PDF editing routes (when unset, logs a warning and allows requests for local dev).
  - Runtime/queue limits: `CONVERSION_WORKERS`, `MAX_CONVERSION_QUEUE`, `MAX_STORED_JOBS`, `JOB_TTL_SECONDS`, `STALE_STARTUP_TEMP_AGE_SECONDS`, `PDF_SEMAPHORE_LIMIT`, `SEMAPHORE_WAIT_SECONDS`, `CONVERSION_TIMEOUT_SECONDS`, `PDF_PROCESSING_TIMEOUT_SECONDS`
  - Upload/PDF limits: `MAX_UPLOAD_MB`, `MAX_INSPECT_PAGES`, `MAX_PDF_TO_WORD_PAGES`, `MAX_PDF_EDIT_PAGES`, `MAX_PDF_PAGE_DIMENSION_PT`, `MAX_PAGE_RENDER_PIXELS`, `MAX_TOTAL_RENDER_PIXELS`, `MAX_EDIT_OPERATIONS`
  - Rate limiting: `RATE_LIMIT_ENABLED`, `RATE_LIMIT_WINDOW_SECONDS`, `RATE_LIMIT_CONVERSION_REQUESTS`, `RATE_LIMIT_PROCESSING_REQUESTS`, `RATE_LIMIT_MAX_CLIENTS`, `RATE_LIMIT_TRUST_PROXY`, `RATE_LIMIT_TRUSTED_PROXIES`, `RATE_LIMIT_PROXY_HOPS`

## Deployment

### Backend on Render (Docker)
1. Create a **Web Service** on Render pointing to this repository.
2. Set **Root Directory** to `server` and **Environment** to `Docker`.
3. Set environment variables in the Render dashboard (see [server/.env.example](server/.env.example)):
   - `ALLOWED_ORIGINS` = your Vercel frontend origin(s), comma-separated
   - `API_KEY` = strong random secret (matching `VITE_API_KEY` on Vercel)
   - `RATE_LIMIT_TRUST_PROXY=true` and `RATE_LIMIT_PROXY_HOPS=1` (see [server/README.md](server/README.md#rate-limiting) for details)
4. Render detects `server/Dockerfile`, injects `PORT`, and starts the service with `/app/start.sh` (`--workers 1`).

### Frontend on Vercel
1. Import the repository into Vercel (auto-detected as Vite; build command `npm run build`, output directory `dist`).
2. Set environment variables in Vercel before building:
   - `VITE_API_URL` = your Render backend HTTPS URL
   - `VITE_API_KEY` = the same value configured as `API_KEY` on Render
3. Redeploy after any env var change so Vite injects the updated values.

## Testing

Run the frontend lint, production build, and JavaScript test scripts:

```bash
npm run lint
npm run build
npm run test
```

Run the Python backend test suite (requires Python 3.11+, `server/requirements.txt`, `pytest`, and `httpx`):

```bash
pip install -r server/requirements.txt pytest httpx
npm run test:server
```

You can also run the backend test file directly with `python server/test_server.py`. See [TEST_FINDINGS.md](TEST_FINDINGS.md) for current baseline failures and environment notes.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for branch, pull request, lint, and test guidelines.
