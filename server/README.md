# DOOM PDF — Precision Hybrid Backend Server

Dedicated, Dockerized microservice providing high-fidelity conversion and layout-preserving direct editing for **DOOM PDF**:
- **Word → PDF** (`/api/word-to-pdf`): Native LibreOffice Writer UNO/headless conversion with font substitution metrics (`fonts-liberation`, `carlito`, `caladea`).
- **PowerPoint → PDF** (`/api/ppt-to-pdf`): Native LibreOffice Impress UNO/headless conversion with DejaVu/Noto/Liberation fonts.
- **PDF → Word** (`/api/pdf-to-word`): Single-`Converter` layout and table reconstruction via `pdf2docx`, OCR support for scanned pages (`ocrmypdf` / `tesseract` with English and Tamil packs), strict page error reporting (optional `allow_partial=true` inserts visible placeholders), and Word-safe font mapping with substitution tracking.
  - **`mode="text"` (default):** Editable text flow, tables, and lists with balanced image resolution (`clip_image_res_ratio=2.0`). Best for reports, resumes, and text documents.
  - **`mode="visual"`:** Higher layout fidelity with full-resolution images (`clip_image_res_ratio=4.0`, `min_section_height=10.0`, `connected_border_tolerance=0.5`). Best for diagrams and image-heavy documents.
- **Direct PDF Text Editor** (`/api/inspect-pdf`, `/api/pdf-layout`, `/api/pdf-edit`, `/api/apply-pdf-edits`): PyMuPDF (`fitz`) high-resolution previews and vector redact-and-reinsert manipulation.

Zero-retention & crash-recovery architecture:
- Files reside in isolated server-generated directories (`/tmp/doompdf_<uuid>/` on Linux, `%TEMP%\doompdf_<uuid>\` on Windows) with atomic `.doompdf_owner.json` PID/worker/lease metadata.
- Directories are deleted immediately upon request completion, job download, error, or background thread completion.
- Startup sweeps and the 60-second background janitor purge expired jobs (`JOB_TTL_SECONDS`) and dead-worker orphan directories without deleting active jobs owned by other live worker processes.
- Files are never saved, logged, cached, or used for AI training; global exception/validation handlers return generic messages without leaking stack traces or user data.

> **Single-worker / Single-instance recommendation:** `JOBS`, `ACTIVE_CONVERSION_TASKS`, the PyMuPDF concurrency semaphore (`PDF_SEMAPHORE_LIMIT`), and the in-memory sliding-window rate limiter live inside process memory. Run with `UVICORN_WORKERS=1` and a single backend replica inside 512 MB containers; multi-worker/multi-instance deployments do not share job status (`/api/jobs/{job_id}`) or rate-limit counters and will contend on LibreOffice UNO's single listener (`127.0.0.1:2002` / `/tmp/lo_profile`) unless backed by external coordination. Horizontal scaling is not supported out of the box.

---

## ⚙️ Environment Configuration & Limits

All server reliability limits are configurable via environment variables (`server/app.py` and `server/start.sh`):

### Runtime, Concurrency & Queue Limits
- `HOST` (default `0.0.0.0`), `PORT` (default `8000`), `UVICORN_WORKERS` (default `1`, production `uvicorn` without `--reload`)
- `CONVERSION_WORKERS` (default `1`, min `1`): Bounded `ThreadPoolExecutor` workers for LibreOffice / `pdf2docx` jobs.
- `MAX_CONVERSION_QUEUE` (default `10`, min `1`): Maximum active + queued conversion jobs; excess requests are rejected immediately with HTTP `503`.
- `MAX_STORED_JOBS` (default `100`, min `10`): Maximum entries held in `JOBS`; expired jobs are pruned before admission and periodically every 60s.
- `JOB_TTL_SECONDS` (default `600`, min `30`): Retention window before completed/failed jobs and temp files expire (`404` on expired download).
- `STALE_STARTUP_TEMP_AGE_SECONDS` (default `60.0`, min `0.0`): Age threshold for purging stale `doompdf_*` leftovers on startup.
- `PDF_SEMAPHORE_LIMIT` (default `1`, min `1`): Concurrent heavy PyMuPDF operation slots.
- `SEMAPHORE_WAIT_SECONDS` (default `30`, min `1`): Wait timeout before returning HTTP `503` (`Retry-After: 30`).
- `CONVERSION_TIMEOUT_SECONDS` (default `300`, min `10`): Timeout for Word/PPT/PDF conversions.
- `PDF_PROCESSING_TIMEOUT_SECONDS` (default `90`, min `5`): Request timeout for PyMuPDF layout/inspect/edit routes (returns HTTP `504` promptly while keeping the semaphore slot and temp dir held until the background worker thread finishes).

### Upload & PDF Resource Limits
- `MAX_UPLOAD_MB` (default `50`, min `1`): Streaming upload cap (HTTP `413`).
- `MAX_INSPECT_PAGES` (default `100`, min `1`), `MAX_PDF_TO_WORD_PAGES` (default `150`, min `1`), `MAX_PDF_EDIT_PAGES` (default `200`, min `1`): Maximum PDF page counts per operation.
- `MAX_PDF_PAGE_DIMENSION_PT` (default `5000.0`, min `100.0`): Rejects oversized page coordinates in points.
- `MAX_PAGE_RENDER_PIXELS` (default `16000000`, min `100000`) & `MAX_TOTAL_RENDER_PIXELS` (default `120000000`, min `500000`): Caps rendered PNG pixel budgets to bound PyMuPDF memory usage.
- `MAX_EDIT_OPERATIONS` (default `1000`, min `1`): Maximum edit instructions per `/api/apply-pdf-edits` or `/api/pdf-edit` request.

### Rate Limiting
- `RATE_LIMIT_ENABLED` (default `true`): Enables sliding-window per-IP rate limiting (HTTP `429` with `Retry-After`).
- `RATE_LIMIT_WINDOW_SECONDS` (default `60`, min `1`), `RATE_LIMIT_CONVERSION_REQUESTS` (default `20`, min `1`), `RATE_LIMIT_PROCESSING_REQUESTS` (default `60`, min `1`).
- `RATE_LIMIT_MAX_CLIENTS` (default `10000`, min `100`): Bounds in-memory bucket count with expired-bucket pruning and oldest-key eviction.
- `RATE_LIMIT_TRUST_PROXY` (default `false`), `RATE_LIMIT_TRUSTED_PROXIES` (default `""`), `RATE_LIMIT_PROXY_HOPS` (default `1`):
  - When `RATE_LIMIT_TRUST_PROXY=false` (default), `X-Forwarded-For` is ignored and rate limiting keys strictly on the direct peer IP (`request.client.host`). This prevents spoofed `X-Forwarded-For` headers when the server is exposed directly.
  - When `RATE_LIMIT_TRUST_PROXY=true` behind a reverse proxy:
    - If `RATE_LIMIT_TRUSTED_PROXIES` is set (comma-separated CIDRs/IPs), `X-Forwarded-For` is honored only when `request.client.host` falls within those CIDRs, and the server walks `X-Forwarded-For` right-to-left to pick the first IP outside the trusted CIDRs (or the leftmost valid IP if all entries are trusted).
    - If `RATE_LIMIT_TRUSTED_PROXIES` is empty, the server picks the entry at `max(0, len(valid_ips) - RATE_LIMIT_PROXY_HOPS)` from `X-Forwarded-For` (e.g. `1` = rightmost proxy-appended client IP).
    - If `X-Forwarded-For` is missing or contains no valid IPs, it falls back to `request.client.host`.

---

## 🐳 Docker Runtime, LibreOffice & Known Limitations

- **Container Runtime:** The supported runtime is **Linux in Docker**. The container runs as non-root user `doompdf` (`UID 1000`) under `/usr/bin/tini` as PID 1 (reaps zombie descendants properly). Built-in `HEALTHCHECK` probes `GET /health` on `127.0.0.1:${PORT:-8000}` every `30s` (`--timeout=5s --start-period=15s --retries=3`).
- **LibreOffice UNO Constraint:** System `/usr/bin/python3` runs `uno_convert.py` (`python3-uno` is installed for system Python, not a virtualenv) and connects to `127.0.0.1:2002` with profile `/tmp/lo_profile`. Keeping `CONVERSION_WORKERS=1` prevents concurrent UNO listener/profile collisions. On timeout or heavy (>2 MB) conversions, `_recycle_soffice_listener` targets only DOOM PDF's own LibreOffice processes, preferring Linux `os.pidfd_open()` + `signal.pidfd_send_signal()` and falling back to `/proc/<pid>/stat` (`starttime` + UID + `comm`/`cmdline`) identity checks; if termination cannot be confirmed, profile directory removal is skipped.
- **Known Operational Limitations:**
  - **Linux without `/proc` or blocked `pidfd`:** If `pidfd_open` is blocked by seccomp/kernel policy and fallback `/proc` identity verification runs before `os.kill`, a tiny TOCTOU window remains between identity validation and signaling.
  - **POSIX PGID cleanup:** `_terminate_posix_pgid` retains spawned `(pgid, sid)` to reap children even after a parent exits, but cannot catch processes that detach via `setsid()` outside LibreOffice listener tracking or guarantee safety across extreme kernel PID/PGID wraparound without `/proc`.

---

## 🚀 1-Click Deployment Options

### Option 1: Hugging Face Spaces (Free Docker SDK)
Hugging Face Spaces offers free 16 GB RAM containers with Docker support:
1. Go to [Hugging Face Spaces](https://huggingface.co/spaces) -> **Create new Space**.
2. Select **Space SDK: Docker** -> **Blank**.
3. In your Space's repository, add the files from `server/` (`Dockerfile`, `app.py`, `requirements.txt`).
4. Hugging Face Spaces uses non-root `UID 1000` and binds automatically to port `7860`, matching this `Dockerfile` directly with zero config changes.
5. In your frontend repository, configure:
   ```bash
   VITE_API_URL=https://<your-username>-<your-space-name>.hf.space
   ```

---

### Option 2: Render (Web Service Docker)
1. On [Render](https://render.com), select **New +** -> **Web Service**.
2. Connect your repository.
3. Configure settings:
   - **Root Directory**: `server`
   - **Environment**: `Docker`
   - **Plan**: Free or Starter
4. Render detects `Dockerfile`, sets `PORT` automatically (defaulting to `8000` when unset), and starts via `/app/start.sh` (`--workers 1`).
5. In your frontend configuration or hosting dashboard, set:
   ```bash
   VITE_API_URL=https://<your-service>.onrender.com
   ```
   When running behind Render's reverse proxy, set `RATE_LIMIT_TRUST_PROXY=true` so per-IP rate limiting reads the client IP from `X-Forwarded-For` instead of the shared Render load-balancer IP (if you do not configure `RATE_LIMIT_TRUSTED_PROXIES`, leave `RATE_LIMIT_PROXY_HOPS=1` so the rightmost proxy-appended IP is selected; use `2` if another proxy such as Cloudflare sits in front of Render). Leave `RATE_LIMIT_TRUST_PROXY=false` (the default) when running directly without a reverse proxy:
   ```bash
   # Render Web Service environment example (single proxy hop)
   RATE_LIMIT_TRUST_PROXY=true
   RATE_LIMIT_PROXY_HOPS=1
   # Optional: restrict proxy trust to specific proxy CIDRs (comma-separated)
   # RATE_LIMIT_TRUSTED_PROXIES=10.0.0.0/8,172.16.0.0/12
   ```

---

## 💻 Local Development with Docker

Run locally on port 8000:
```bash
cd server
docker build -t doompdf-server .
docker run -d --name doompdf-server -p 8000:8000 doompdf-server
docker inspect --format "{{.State.Health.Status}}" doompdf-server
```

Verify health:
```bash
curl http://localhost:8000/health
```

Expected response:
```json
{
  "status": "ok",
  "service": "DOOM PDF Precision Hybrid Engine",
  "version": "2.0.0",
  "engines": {
    "pdf_to_word": "pdf2docx layout engine",
    "word_to_pdf": "LibreOffice Headless",
    "ppt_to_pdf": "LibreOffice Impress Headless",
    "pdf_editor": "PyMuPDF (fitz) redact-and-reinsert"
  }
}
```
