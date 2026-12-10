# DOOM PDF — Precision Hybrid Backend Server

Dedicated, Dockerized microservice providing high-fidelity conversion and layout-preserving direct editing for **DOOM PDF**:
- **Word → PDF**: Native LibreOffice Headless with font substitution metrics (`fonts-liberation`, `carlito`, `caladea`).
- **PDF → Word**: Layout and table reconstruction via `pdf2docx`.
- **Direct PDF Text Editor**: PyMuPDF (`fitz`) high-resolution 144 DPI previews and vector redact-and-reinsert text manipulation.

Zero-retention architecture:
- Files reside in temporary server-generated directories `/tmp/doompdf_<uuid>/`.
- Directories are deleted immediately upon request completion.
- Startup sweeps and the background janitor purge orphaned directories safely without touching active jobs.
- Files are never saved, logged, cached, or used for AI training.

> **Single-worker / Single-instance note:** `JOBS`, `ACTIVE_CONVERSION_TASKS`, the PyMuPDF semaphore, and the in-memory rate limiter live in process memory. Keep `UVICORN_WORKERS=1` cleanly sized for 512 MB containers; multi-instance deployments maintain independent per-instance rate-limit windows and require sticky sessions or an external store for `/api/jobs/{job_id}` polling.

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
   When running behind Render/Cloud Run/reverse proxies, optionally set `RATE_LIMIT_TRUST_PROXY=true` (with `RATE_LIMIT_TRUSTED_PROXIES` or `RATE_LIMIT_PROXY_HOPS`) so per-IP rate limiting reads the rightmost proxy-verified client IP instead of the shared load-balancer IP.

---

## 💻 Local Development with Docker

Run locally on port 8000:
```bash
cd server
docker build -t doompdf-server .
docker run -p 8000:8000 --rm doompdf-server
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
    "pdf_editor": "PyMuPDF (fitz) redact-and-reinsert"
  }
}
```
