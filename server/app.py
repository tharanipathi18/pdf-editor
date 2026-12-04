"""
DOOM PDF — Dedicated Hybrid Conversion & Direct PDF Editing Engine
===================================================================
Production FastAPI server adhering to zero-retention architecture.

Features:
  - POST /api/word-to-pdf: Async Word (.docx/.doc) -> PDF via LibreOffice UNO/headless
  - POST /api/pdf-to-word: Async PDF -> Word (.docx) via chunked pdf2docx
  - GET  /api/jobs/{job_id}: Job status polling endpoint
  - GET  /api/jobs/{job_id}/download: Stream converted file & cleanup temp files
  - POST /api/pdf-layout: Paragraph blocks + 72 DPI perimeter median bg_color sampling
  - POST /api/pdf-edit: Lossless paragraph redaction & reflowed text replacement
  - POST /api/inspect-pdf: High-res page previews (144 DPI base64 PNG) + text spans
  - POST /api/apply-pdf-edits: PyMuPDF redact-then-reinsert layout preserving text editor
  - GET  /health: Availability probe for client fallback & waking sleeping spaces
"""

import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
import gc
import json
import logging
import os
import shutil
import signal
import socket
import statistics
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("doompdf")

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response

MAX_UPLOAD = 50 * 1024 * 1024  # 50 MB
MAX_SEMAPHORE_WAIT_S = 30
MAX_PAGES_INSPECT = 100
CONVERSION_TIMEOUT_S = 300
JOB_TTL_S = 600  # 10 minutes
PDF_CHUNK_SIZE = 10
LARGE_DOCX_RECYCLE_BYTES = 2 * 1024 * 1024  # 2 MB
LO_TEMPLATE_PROFILE = Path("/opt/lo_template_profile")
UNO_HOST = "127.0.0.1"
UNO_PORT = 2002
UNO_CONVERT_SCRIPT = Path(__file__).resolve().parent / "uno_convert.py"

semaphore = asyncio.Semaphore(1)
CONVERSION_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="doompdf-convert")
JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()

@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Manage background janitor lifecycle without deprecated on_event hooks."""
    janitor = asyncio.create_task(janitor_task())
    try:
        yield
    finally:
        janitor.cancel()
        try:
            await janitor
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="DOOM PDF Hybrid API",
    description="High-fidelity document conversion and editing engine with zero retention",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Zero-retention helpers
# ---------------------------------------------------------------------------

def get_temp_base() -> Path:
    """Use /tmp on Linux to avoid consuming /dev/shm RAM, or %TEMP% on Windows."""
    if os.name == "nt":
        return Path(os.environ.get("TEMP", "C:\\temp"))
    return Path("/tmp")


def make_job_dir(job_id: Optional[str] = None) -> Path:
    """Create isolated temp directory in /tmp/doompdf_<uuid4>/."""
    resolved_id = job_id or uuid.uuid4().hex
    job_dir = get_temp_base() / f"doompdf_{resolved_id}"
    job_dir.mkdir(parents=True, exist_ok=True)
    return job_dir


def cleanup(job_dir: Path) -> None:
    """Safely and silently purge the job directory."""
    try:
        if job_dir and job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)
    except Exception:
        pass


async def read_limited_upload(file: UploadFile) -> bytes:
    """Stream upload chunks up to MAX_UPLOAD (50 MB), raising 413 on overflow."""
    chunks = []
    total = 0
    chunk_size = 64 * 1024  # 64 KB chunks
    while True:
        chunk = await file.read(chunk_size)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_UPLOAD:
            raise HTTPException(status_code=413, detail="File exceeds maximum 50 MB upload limit.")
        chunks.append(chunk)
    return b"".join(chunks)


def validate_magic_bytes(data: bytes, expected_type: str) -> None:
    """Validate file content using magic byte signatures."""
    if expected_type == "pdf":
        if not data.startswith(b"%PDF-"):
            raise HTTPException(
                status_code=415,
                detail="Invalid file: Expected PDF document (magic bytes %PDF- mismatch).",
            )
    elif expected_type == "docx":
        # .docx is a zip file starting with PK\x03\x04
        if not data.startswith(b"PK\x03\x04"):
            raise HTTPException(
                status_code=415,
                detail="Invalid file: Expected Word OOXML document (magic bytes PK mismatch).",
            )


async def acquire_semaphore_slot():
    """Acquire the single job slot within 30 seconds or return 503 Retry-After."""
    try:
        await asyncio.wait_for(semaphore.acquire(), timeout=MAX_SEMAPHORE_WAIT_S)
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=503,
            detail="Conversion engine is at maximum capacity. Please retry shortly.",
            headers={"Retry-After": "30"},
        )


# Background Janitor: purge completed/expired jobs and doompdf_* dirs older than 10 minutes
def _cleanup_job_entry(job_id: str, job_dir: Optional[Path] = None) -> None:
    """Remove a job from JOBS and purge its temporary directory."""
    with JOBS_LOCK:
        entry = JOBS.pop(job_id, None)
    target_dir = job_dir or (entry.get("job_dir") if entry else None)
    if target_dir:
        cleanup(target_dir)


async def janitor_task():
    while True:
        await asyncio.sleep(60)
        try:
            now = time.time()
            active_dirs = set()
            expired_jobs = []

            with JOBS_LOCK:
                for jid, job in list(JOBS.items()):
                    status = job.get("status")
                    ref_time = job.get("finished_at") or job.get("created_at", now)
                    age = now - ref_time
                    total_age = now - job.get("created_at", now)

                    if (status != "processing" and age > JOB_TTL_S) or total_age > (JOB_TTL_S + CONVERSION_TIMEOUT_S):
                        expired_jobs.append((jid, job.get("job_dir")))
                        JOBS.pop(jid, None)
                    elif job.get("job_dir"):
                        active_dirs.add(str(job["job_dir"]))

            for _, jdir in expired_jobs:
                if jdir:
                    cleanup(jdir)

            temp_base = get_temp_base()
            threshold = now - JOB_TTL_S  # 10 minutes
            for d in temp_base.glob("doompdf_*"):
                try:
                    if str(d) in active_dirs:
                        continue
                    if d.is_dir() and d.stat().st_mtime < threshold:
                        shutil.rmtree(d, ignore_errors=True)
                except Exception:
                    pass
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Font & Color Helpers for PDF Editing
# ---------------------------------------------------------------------------

def parse_color(color_val: Any) -> tuple:
    """Parse color into (r, g, b) floats in range 0.0 - 1.0."""
    if not color_val:
        return (0.0, 0.0, 0.0)
    if isinstance(color_val, str):
        c = color_val.lstrip("#")
        if len(c) == 6:
            return (int(c[0:2], 16) / 255.0, int(c[2:4], 16) / 255.0, int(c[4:6], 16) / 255.0)
        if len(c) == 3:
            return (int(c[0] * 2, 16) / 255.0, int(c[1] * 2, 16) / 255.0, int(c[2] * 2, 16) / 255.0)
    elif isinstance(color_val, (list, tuple)) and len(color_val) >= 3:
        # Check if 0-255 or 0.0-1.0
        r, g, b = color_val[0], color_val[1], color_val[2]
        if r > 1.0 or g > 1.0 or b > 1.0:
            return (r / 255.0, g / 255.0, b / 255.0)
        return (float(r), float(g), float(b))
    return (0.0, 0.0, 0.0)


def map_to_standard_font(orig_font: str, is_bold: bool, is_italic: bool) -> str:
    """Map arbitrary PDF font names to standard Base-14 font names in PyMuPDF."""
    name = (orig_font or "").lower()
    is_bold = is_bold or any(w in name for w in ["bold", "black", "heavy", "700"])
    is_italic = is_italic or any(w in name for w in ["italic", "oblique", "slanted"])

    if any(s in name for s in ["times", "roman", "serif", "georgia", "garamond", "cambria"]):
        if is_bold and is_italic:
            return "tibi"
        if is_bold:
            return "tibo"
        if is_italic:
            return "tiit"
        return "tiro"
    elif any(c in name for c in ["courier", "mono", "consolas", "menlo"]):
        if is_bold and is_italic:
            return "cobi"
        if is_bold:
            return "cobo"
        if is_italic:
            return "coit"
        return "cour"
    else:
        # Default Helvetica / Sans
        if is_bold and is_italic:
            return "hebi"
        if is_bold:
            return "hebo"
        if is_italic:
            return "heit"
        return "helv"


# ---------------------------------------------------------------------------
# Route: Health Probe
# ---------------------------------------------------------------------------

@app.get("/")
@app.get("/health")
async def health_check():
    """Client pre-flight check and Render wakeup probe (must not block on UNO socket)."""
    soffice_path = shutil.which("soffice")
    return JSONResponse({
        "status": "ok",
        "service": "DOOM PDF Precision Hybrid Engine",
        "version": "2.0.0",
        "engines": {
            "pdf_to_word": "pdf2docx layout engine",
            "word_to_pdf": "LibreOffice Headless" if soffice_path else "LibreOffice binary not found",
            "pdf_editor": "PyMuPDF (fitz) redact-and-reinsert"
        }
    })


# ---------------------------------------------------------------------------
# Route 1: Word to PDF (Persistent LibreOffice UNO Listener + Headless Fallback)
# ---------------------------------------------------------------------------

def _is_uno_listener_ready(host: str = UNO_HOST, port: int = UNO_PORT, timeout: float = 0.25) -> bool:
    """Return True when the background soffice UNO listener is accepting connections."""
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _find_uno_python() -> Optional[str]:
    """Locate Python interpreter with python3-uno (system python3 on Debian/Ubuntu)."""
    for candidate in ("/usr/bin/python3", shutil.which("python3")):
        if candidate and os.path.exists(candidate):
            return candidate
    return None


def _try_uno_convert(in_path: Path, out_pdf: Path, timeout: int = CONVERSION_TIMEOUT_S) -> bool:
    """Convert via the persistent LibreOffice listener on 127.0.0.1:2002."""
    if not UNO_CONVERT_SCRIPT.exists() or not _is_uno_listener_ready():
        return False
    uno_python = _find_uno_python()
    if not uno_python:
        return False

    t0 = time.monotonic()
    logger.info("uno_convert started: input=%s (elapsed=0.00s)", in_path.name)
    try:
        res = subprocess.run(
            [uno_python, str(UNO_CONVERT_SCRIPT), str(in_path), str(out_pdf)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        elapsed = time.monotonic() - t0
        logger.error("uno_convert timed out after %.2fs (limit=%ss)", elapsed, timeout)
        raise TimeoutError(f"LibreOffice conversion timed out after {timeout} seconds.")

    elapsed = time.monotonic() - t0
    if res.returncode == 0 and out_pdf.exists() and out_pdf.stat().st_size > 0:
        logger.info("uno_convert finished: returncode=0 elapsed=%.2fs", elapsed)
        return True

    err_msg = res.stderr.decode("utf-8", errors="ignore").strip()
    logger.warning(
        "uno_convert failed (code=%s, elapsed=%.2fs): %s; falling back to direct soffice",
        res.returncode,
        elapsed,
        err_msg[:300],
    )
    return False


def _run_soffice_convert(soffice_cmd: str, job_dir: Path, in_path: Path) -> Path:
    """Synchronous worker executed via single-worker ThreadPoolExecutor."""
    out_pdf = job_dir / f"{in_path.stem}.pdf"
    if _try_uno_convert(in_path, out_pdf, timeout=CONVERSION_TIMEOUT_S):
        return out_pdf

    lo_profile_dir = job_dir / "lo_profile"
    if LO_TEMPLATE_PROFILE.exists():
        shutil.copytree(LO_TEMPLATE_PROFILE, lo_profile_dir, dirs_exist_ok=True)
    else:
        lo_profile_dir.mkdir(parents=True, exist_ok=True)

    user_install_uri = (
        f"file://{job_dir}/lo_profile"
        if os.name != "nt"
        else lo_profile_dir.as_uri()
    )

    cmd = [
        soffice_cmd,
        "--headless",
        "--invisible",
        "--nologo",
        "--nodefault",
        "--nofirststartwizard",
        "--nolockcheck",
        "--norestore",
        f"-env:UserInstallation={user_install_uri}",
        "--convert-to",
        "pdf",
        "--outdir",
        str(job_dir),
        str(in_path),
    ]

    env = {
        **os.environ,
        "SAL_USE_VCLPLUGIN": "svp",
        "SAL_DISABLESKIA": "1",
        "HOME": "/tmp" if os.name != "nt" else str(job_dir),
    }

    # Process execution with 300s timeout
    t0 = time.monotonic()
    logger.info("soffice started: input=%s (elapsed=0.00s)", in_path.name)
    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            start_new_session=True if os.name != "nt" else False
        )
        try:
            stdout, stderr = proc.communicate(timeout=CONVERSION_TIMEOUT_S)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            elapsed = time.monotonic() - t0
            logger.error("soffice timed out after %.2fs (limit=%ss)", elapsed, CONVERSION_TIMEOUT_S)
            raise TimeoutError(f"LibreOffice conversion timed out after {CONVERSION_TIMEOUT_S} seconds.")

        elapsed = time.monotonic() - t0
        logger.info("soffice finished: returncode=%s elapsed=%.2fs", proc.returncode, elapsed)

        if proc.returncode != 0:
            err_msg = stderr.decode("utf-8", errors="ignore")
            raise RuntimeError(f"LibreOffice failed (code {proc.returncode}): {err_msg[:400]}")

        out_pdf = job_dir / f"{in_path.stem}.pdf"
        if not out_pdf.exists() or out_pdf.stat().st_size == 0:
            # Fallback search for any generated pdf
            pdfs = list(job_dir.glob("*.pdf"))
            if pdfs and pdfs[0].stat().st_size > 0:
                out_pdf = pdfs[0]
            else:
                raise RuntimeError("LibreOffice produced an empty or missing PDF file.")

        return out_pdf

    except Exception:
        raise


def _recycle_soffice_listener() -> None:
    """Terminate running soffice.bin processes so start.sh respawns a fresh 0 MB instance."""
    if os.name == "nt":
        return
    try:
        proc_root = Path("/proc")
        if not proc_root.exists():
            return
        my_pid = os.getpid()
        killed_pids: List[int] = []
        for entry in proc_root.iterdir():
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            if pid == my_pid:
                continue
            try:
                comm = (entry / "comm").read_text(encoding="utf-8", errors="ignore").strip()
                cmdline = (entry / "cmdline").read_bytes().replace(b"\x00", b" ").decode("utf-8", errors="ignore")
                if "soffice.bin" in comm or "soffice.bin" in cmdline:
                    os.kill(pid, signal.SIGTERM)
                    killed_pids.append(pid)
            except (FileNotFoundError, ProcessLookupError, PermissionError):
                continue

        if killed_pids:
            # Give soffice.bin up to 1s to exit gracefully before forcing SIGKILL
            deadline = time.monotonic() + 1.0
            for pid in killed_pids:
                while time.monotonic() < deadline and Path(f"/proc/{pid}").exists():
                    time.sleep(0.1)
                if Path(f"/proc/{pid}").exists():
                    try:
                        os.kill(pid, signal.SIGKILL)
                    except (ProcessLookupError, PermissionError):
                        pass
            logger.info("Recycled soffice.bin process(es) %s after heavy (>2 MB) conversion", killed_pids)
    except Exception as exc:
        logger.warning("Failed to recycle soffice.bin: %s", exc)


def _word_to_pdf_job(job_id: str, soffice_path: str, job_dir: Path, in_path: Path) -> None:
    """Background worker for Word -> PDF jobs on single-worker executor."""
    gc.collect()
    input_size = 0
    try:
        input_size = in_path.stat().st_size if in_path.exists() else 0
        out_pdf_path = _run_soffice_convert(soffice_path, job_dir, in_path)
        try:
            in_path.unlink(missing_ok=True)
        except Exception:
            pass
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "done"
                JOBS[job_id]["output_path"] = out_pdf_path
                JOBS[job_id]["finished_at"] = time.time()
    except Exception as exc:
        logger.exception("Word-to-PDF job %s failed", job_id)
        cleanup(job_dir)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "error"
                JOBS[job_id]["error"] = str(exc)
                JOBS[job_id]["finished_at"] = time.time()
    finally:
        if input_size > LARGE_DOCX_RECYCLE_BYTES:
            _recycle_soffice_listener()
        gc.collect()


@app.post("/api/word-to-pdf", status_code=202)
async def convert_word_to_pdf(
    file: UploadFile = File(...)
):
    lower_filename = (file.filename or "").lower()
    if not (lower_filename.endswith(".docx") or lower_filename.endswith(".doc")):
        raise HTTPException(status_code=415, detail="Expected a Word document (.docx or .doc).")

    content = await read_limited_upload(file)
    if lower_filename.endswith(".docx"):
        validate_magic_bytes(content, "docx")

    soffice_path = shutil.which("soffice")
    if not soffice_path:
        # Check standard installation locations
        for candidate in [
            "/usr/bin/soffice",
            "/usr/lib/libreoffice/program/soffice",
            "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
            "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
        ]:
            if os.path.exists(candidate):
                soffice_path = candidate
                break

    if not soffice_path and not _is_uno_listener_ready():
        raise HTTPException(
            status_code=501,
            detail="LibreOffice is not installed on this server. Deploy with Docker to enable Word -> PDF."
        )

    job_id = uuid.uuid4().hex
    job_dir = make_job_dir(job_id)

    try:
        input_filename = "input.docx" if lower_filename.endswith(".docx") else "input.doc"
        in_path = job_dir / input_filename
        in_path.write_bytes(content)

        stem = Path(file.filename or "document").stem
        with JOBS_LOCK:
            JOBS[job_id] = {
                "job_id": job_id,
                "status": "processing",
                "error": None,
                "job_dir": job_dir,
                "output_path": None,
                "download_filename": f"DOOM_PDF_{stem}.pdf",
                "media_type": "application/pdf",
                "created_at": time.time(),
                "finished_at": None,
            }

        CONVERSION_EXECUTOR.submit(
            _word_to_pdf_job,
            job_id,
            soffice_path or "soffice",
            job_dir,
            in_path,
        )
        return JSONResponse(status_code=202, content={"job_id": job_id, "status": "processing"})
    except Exception as exc:
        cleanup(job_dir)
        with JOBS_LOCK:
            JOBS.pop(job_id, None)
        raise HTTPException(status_code=500, detail=f"Failed to queue Word to PDF conversion: {str(exc)}")


# ---------------------------------------------------------------------------
# Route 2: PDF to Word (Chunked pdf2docx)
# ---------------------------------------------------------------------------

def _run_pdf2docx_convert(in_pdf: Path, out_docx: Path) -> None:
    """Convert PDF to DOCX in 10-page chunks with gc.collect() to stay under 512 MB RAM."""
    import pymupdf as fitz
    from docx import Document
    from pdf2docx import Converter

    t0 = time.monotonic()
    with fitz.open(str(in_pdf)) as doc:
        total_pages = len(doc)

    if total_pages == 0:
        raise RuntimeError("PDF has zero pages.")

    logger.info("pdf2docx started: pages=%d chunk_size=%d", total_pages, PDF_CHUNK_SIZE)
    docx_file = Document()
    converted_pages = 0

    for chunk_start in range(0, total_pages, PDF_CHUNK_SIZE):
        if time.monotonic() - t0 > CONVERSION_TIMEOUT_S:
            raise TimeoutError(f"PDF to Word conversion timed out after {CONVERSION_TIMEOUT_S} seconds.")

        chunk_end = min(chunk_start + PDF_CHUNK_SIZE, total_pages)
        cv = Converter(str(in_pdf))
        try:
            settings = cv.default_settings
            cv.parse(start=chunk_start, end=chunk_end, **settings)
            for page in cv.pages:
                if not page.finalized:
                    continue
                try:
                    page.make_docx(docx_file)
                    converted_pages += 1
                except Exception as exc:
                    if not settings.get("ignore_page_error", True):
                        raise
                    logger.warning("Ignoring page %d make_docx error: %s", page.id + 1, exc)
        finally:
            cv.close()
            del cv
            gc.collect()

        logger.info(
            "pdf2docx chunk done: pages %d-%d/%d elapsed=%.2fs",
            chunk_start + 1,
            chunk_end,
            total_pages,
            time.monotonic() - t0,
        )

    if converted_pages == 0:
        raise RuntimeError("Conversion produced no valid pages.")

    docx_file.save(str(out_docx))
    del docx_file
    gc.collect()
    logger.info("pdf2docx finished: pages=%d elapsed=%.2fs", total_pages, time.monotonic() - t0)


def _pdf_to_word_job(job_id: str, job_dir: Path, in_pdf: Path, out_docx: Path) -> None:
    """Background worker for PDF -> Word jobs on single-worker executor."""
    gc.collect()
    try:
        _run_pdf2docx_convert(in_pdf, out_docx)
        if not out_docx.exists() or out_docx.stat().st_size == 0:
            raise RuntimeError("Conversion generated an empty Word document.")
        try:
            in_pdf.unlink(missing_ok=True)
        except Exception:
            pass
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "done"
                JOBS[job_id]["output_path"] = out_docx
                JOBS[job_id]["finished_at"] = time.time()
    except Exception as exc:
        logger.exception("PDF-to-Word job %s failed", job_id)
        cleanup(job_dir)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "error"
                JOBS[job_id]["error"] = str(exc)
                JOBS[job_id]["finished_at"] = time.time()
    finally:
        gc.collect()


@app.post("/api/pdf-to-word", status_code=202)
async def convert_pdf_to_word(
    file: UploadFile = File(...)
):
    lower_filename = (file.filename or "").lower()
    if not lower_filename.endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Expected a PDF document (.pdf).")

    content = await read_limited_upload(file)
    validate_magic_bytes(content, "pdf")

    job_id = uuid.uuid4().hex
    job_dir = make_job_dir(job_id)

    try:
        in_pdf = job_dir / "input.pdf"
        out_docx = job_dir / "output.docx"
        in_pdf.write_bytes(content)

        # Check for password encryption via fitz before enqueuing
        import pymupdf as fitz

        try:
            with fitz.open(str(in_pdf)) as doc:
                if doc.is_encrypted and not doc.authenticate(""):
                    raise HTTPException(
                        status_code=422,
                        detail="This PDF is password-protected. Please unlock it before converting."
                    )
        except fitz.FileDataError:
            raise HTTPException(status_code=422, detail="Corrupted or invalid PDF structure.")

        stem = Path(file.filename or "document").stem
        with JOBS_LOCK:
            JOBS[job_id] = {
                "job_id": job_id,
                "status": "processing",
                "error": None,
                "job_dir": job_dir,
                "output_path": None,
                "download_filename": f"DOOM_PDF_{stem}.docx",
                "media_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "created_at": time.time(),
                "finished_at": None,
            }

        CONVERSION_EXECUTOR.submit(_pdf_to_word_job, job_id, job_dir, in_pdf, out_docx)
        return JSONResponse(status_code=202, content={"job_id": job_id, "status": "processing"})

    except HTTPException:
        cleanup(job_dir)
        with JOBS_LOCK:
            JOBS.pop(job_id, None)
        raise
    except Exception as exc:
        cleanup(job_dir)
        with JOBS_LOCK:
            JOBS.pop(job_id, None)
        raise HTTPException(status_code=500, detail=f"Failed to queue PDF to Word conversion: {str(exc)}")


# ---------------------------------------------------------------------------
# Route 2b: Background Job Status & Download
# ---------------------------------------------------------------------------

@app.get("/api/jobs/{job_id}")
async def get_job_status(job_id: str):
    """Poll status of an async Word/PDF conversion job."""
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found or expired.")
        return JSONResponse({
            "job_id": job_id,
            "status": job["status"],
            "error": job.get("error"),
        })


@app.get("/api/jobs/{job_id}/download")
async def download_job_result(job_id: str, background_tasks: BackgroundTasks):
    """Stream completed conversion artifact and purge temp files immediately afterward."""
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found or expired.")
        status = job["status"]
        error = job.get("error")
        output_path = job.get("output_path")
        job_dir = job.get("job_dir")
        download_filename = job.get("download_filename") or "DOOM_PDF_output"
        media_type = job.get("media_type") or "application/octet-stream"

    if status == "processing":
        raise HTTPException(status_code=409, detail="Job is still processing.")
    if status == "error":
        raise HTTPException(status_code=500, detail=error or "Conversion job failed.")
    if not output_path or not Path(output_path).exists() or Path(output_path).stat().st_size == 0:
        _cleanup_job_entry(job_id, job_dir)
        raise HTTPException(status_code=404, detail="Converted file is missing or expired.")

    background_tasks.add_task(_cleanup_job_entry, job_id, job_dir)
    return FileResponse(
        path=str(output_path),
        media_type=media_type,
        filename=download_filename,
        background=background_tasks,
    )


# ---------------------------------------------------------------------------
# Route 3a: PDF Paragraph Layout + Zero-Memory Vector Background Sampling
# ---------------------------------------------------------------------------

def _normalize_font_family(raw_font: str) -> str:
    """Normalize arbitrary PDF font name into sans, serif, or mono."""
    name = (raw_font or "").lower()
    if any(s in name for s in ["times", "roman", "serif", "georgia", "garamond", "cambria", "palatino"]):
        return "serif"
    if any(c in name for c in ["courier", "mono", "consolas", "menlo", "fira", "inconsolata"]):
        return "mono"
    return "sans"


def _fill_to_hex(fill: Any) -> str:
    """Convert a PyMuPDF drawing fill tuple to #rrggbb."""
    if isinstance(fill, (list, tuple)):
        if len(fill) >= 3:
            r, g, b = [max(0, min(255, int(round(float(c) * 255)))) for c in fill[:3]]
            return f"#{r:02x}{g:02x}{b:02x}"
        if len(fill) == 1:
            v = max(0, min(255, int(round(float(fill[0]) * 255))))
            return f"#{v:02x}{v:02x}{v:02x}"
    return "#ffffff"


def _sample_clipped_border_median(pix: Any) -> str:
    """Compute median RGB along the 1px outer border of a tiny clipped pixmap."""
    try:
        pw = max(1, int(pix.width))
        ph = max(1, int(pix.height))
        mv = memoryview(pix.samples)
        stride = pix.stride
        n = pix.n

        r_vals: List[int] = []
        g_vals: List[int] = []
        b_vals: List[int] = []

        x_step = max(1, pw // 16)
        y_step = max(1, ph // 12)
        coords: List[tuple[int, int]] = []
        for px in range(0, pw, x_step):
            coords.append((px, 0))
            coords.append((px, ph - 1))
        for py in range(0, ph, y_step):
            coords.append((0, py))
            coords.append((pw - 1, py))

        for px, py in coords:
            offset = py * stride + px * n
            r_vals.append(mv[offset])
            g_vals.append(mv[offset + 1])
            b_vals.append(mv[offset + 2])

        if not r_vals:
            return "#ffffff"

        med_r = int(round(statistics.median(r_vals)))
        med_g = int(round(statistics.median(g_vals)))
        med_b = int(round(statistics.median(b_vals)))
        return f"#{med_r:02x}{med_g:02x}{med_b:02x}"
    except Exception:
        return "#ffffff"


def _detect_block_bg_color(
    fitz_module: Any,
    page: Any,
    bbox: List[float],
    drawings: List[Dict[str, Any]],
    has_images: bool,
) -> str:
    """Detect paragraph bg_color via vector drawings first, with tiny clipped fallback only for image pages."""
    bbox_rect = fitz_module.Rect(bbox)
    bbox_area = max(1.0, float(bbox_rect.width) * float(bbox_rect.height))

    # Check vector drawings in reverse z-order (topmost filled background first)
    for d in reversed(drawings):
        fill = d.get("fill")
        if fill is None:
            continue
        opacity = d.get("fill_opacity", 1.0)
        if opacity is not None and float(opacity) <= 0.05:
            continue
        d_rect = d.get("rect")
        if not d_rect:
            continue
        if d_rect.contains(bbox_rect):
            return _fill_to_hex(fill)
        overlap = d_rect & bbox_rect
        if not overlap.is_empty:
            overlap_area = float(overlap.width) * float(overlap.height)
            if overlap_area >= 0.5 * bbox_area:
                return _fill_to_hex(fill)

    if not has_images:
        return "#ffffff"

    # Tiny clipped dpi=36 sample strictly around bbox when raster images exist
    clip_rect = fitz_module.Rect(
        max(float(page.rect.x0), bbox[0] - 2.0),
        max(float(page.rect.y0), bbox[1] - 2.0),
        min(float(page.rect.x1), bbox[2] + 2.0),
        min(float(page.rect.y1), bbox[3] + 2.0),
    )
    if clip_rect.is_empty:
        return "#ffffff"

    pix = page.get_pixmap(dpi=36, clip=clip_rect, alpha=False)
    try:
        return _sample_clipped_border_median(pix)
    finally:
        del pix


def _extract_block_paragraph(block: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Extract paragraph text and dominant style metadata from a PyMuPDF text block."""
    block_bbox = block.get("bbox")
    if not block_bbox or len(block_bbox) != 4:
        return None

    lines = block.get("lines", [])
    if not lines:
        return None

    line_entries: List[tuple[str, float, float]] = []
    style_weights: Dict[tuple[str, float, str, bool, bool], int] = {}

    for line in lines:
        line_parts: List[str] = []
        line_bbox = line.get("bbox") or block_bbox
        max_line_size = 11.0
        for span in line.get("spans", []):
            raw_text = span.get("text", "")
            if not raw_text:
                continue
            line_parts.append(raw_text)
            stripped = raw_text.strip()
            if not stripped:
                continue

            span_font = str(span.get("font", "Helvetica"))
            span_size = float(span.get("size", 11.0))
            max_line_size = max(max_line_size, span_size)
            color_int = int(span.get("color", 0))
            span_color = f"#{color_int:06x}"
            flags = int(span.get("flags", 0))
            font_lower = span_font.lower()
            is_bold = bool(flags & 16) or any(w in font_lower for w in ["bold", "black", "heavy", "700", "semibold"])
            is_italic = bool(flags & 2) or any(w in font_lower for w in ["italic", "oblique", "slanted"])
            family = _normalize_font_family(span_font)

            key = (family, round(span_size, 2), span_color, is_bold, is_italic)
            style_weights[key] = style_weights.get(key, 0) + len(stripped)

        joined_line = "".join(line_parts).rstrip()
        if joined_line.strip():
            line_entries.append((joined_line, float(line_bbox[2]), max_line_size))

    if not line_entries or not style_weights:
        return None

    dom_family, dom_size, dom_color, dom_bold, dom_italic = max(
        style_weights.items(), key=lambda item: item[1]
    )[0]

    # Join lines cleanly: unwrap prose lines that reach the block's right margin while
    # preserving intentional breaks (headings, short lines, bullet items).
    block_right = float(block_bbox[2])
    paragraph_parts = [line_entries[0][0]]
    for idx in range(len(line_entries) - 1):
        curr_text, curr_x1, curr_size = line_entries[idx]
        next_text, _, _ = line_entries[idx + 1]
        next_stripped = next_text.lstrip()
        looks_like_list = next_stripped.startswith(("•", "-", "*", "–", "—")) or (
            len(next_stripped) >= 2 and next_stripped[0].isdigit() and next_stripped[1] in ".)"
        )
        reached_margin = curr_x1 >= (block_right - max(18.0, curr_size * 1.8))
        if reached_margin and not looks_like_list and not curr_text.endswith(":"):
            if curr_text.endswith("-") and len(curr_text) >= 2 and curr_text[-2].isalpha():
                paragraph_parts[-1] = curr_text[:-1] + next_stripped
            else:
                paragraph_parts[-1] = f"{paragraph_parts[-1]} {next_stripped}"
        else:
            paragraph_parts.append(next_text)

    paragraph_text = "\n".join(paragraph_parts)
    if not paragraph_text.strip():
        return None

    return {
        "bbox": [round(float(v), 2) for v in block_bbox],
        "text": paragraph_text,
        "font_family": dom_family,
        "font_size": dom_size,
        "color": dom_color,
        "bold": dom_bold,
        "italic": dom_italic,
    }


def _run_pdf_layout(in_pdf: Path, page_num: int = 1) -> Dict[str, Any]:
    """Extract paragraph blocks for a single requested page (1-indexed) using <5 MB RAM."""
    import pymupdf as fitz

    with fitz.open(str(in_pdf)) as doc:
        if doc.is_encrypted and not doc.authenticate(""):
            raise HTTPException(status_code=422, detail="This PDF is password-protected.")

        total_pages = len(doc)
        if page_num < 1 or page_num > total_pages:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid page_num {page_num}. PDF has {total_pages} pages.",
            )

        page_idx = page_num - 1
        page = doc[page_idx]
        drawings = page.get_drawings()
        has_images = bool(page.get_images())
        text_dict = page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE)

        blocks_out: List[Dict[str, Any]] = []
        for block_idx, block in enumerate(text_dict.get("blocks", [])):
            if block.get("type") != 0:
                continue
            extracted = _extract_block_paragraph(block)
            if not extracted:
                continue
            bg_color = _detect_block_bg_color(fitz, page, extracted["bbox"], drawings, has_images)
            blocks_out.append({
                "id": f"p{page_idx}_b{block_idx}",
                "page": page_idx,
                **extracted,
                "bg_color": bg_color,
            })

        result = {
            "page": page_idx,
            "page_num": page_num,
            "total_pages": total_pages,
            "width": float(page.rect.width),
            "height": float(page.rect.height),
            "blocks": blocks_out,
        }

    gc.collect()
    return result


@app.post("/api/pdf-layout")
async def get_pdf_layout(
    file: UploadFile = File(...),
    page_num: int = Form(1),
):
    """Extract paragraph blocks for a single page with zero-memory vector bg_color detection."""
    lower_filename = (file.filename or "").lower()
    if not lower_filename.endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Expected a PDF document (.pdf).")
    if page_num < 1:
        raise HTTPException(status_code=422, detail="page_num must be >= 1.")

    await acquire_semaphore_slot()
    job_dir = make_job_dir()

    try:
        content = await read_limited_upload(file)
        validate_magic_bytes(content, "pdf")

        in_pdf = job_dir / "input.pdf"
        in_pdf.write_bytes(content)
        del content

        page_data = await asyncio.to_thread(_run_pdf_layout, in_pdf, page_num)
        gc.collect()
        return JSONResponse(page_data)

    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"PDF layout extraction failed: {str(exc)}")
    finally:
        cleanup(job_dir)
        semaphore.release()


# ---------------------------------------------------------------------------
# Route 3b: Inspect PDF (PyMuPDF - 144 DPI previews + text spans)
# ---------------------------------------------------------------------------

def _run_inspect_pdf(in_pdf: Path) -> List[Dict[str, Any]]:
    """Synchronous worker executed via asyncio.to_thread."""
    import pymupdf as fitz

    pages_result = []
    with fitz.open(str(in_pdf)) as doc:
        if doc.is_encrypted and not doc.authenticate(""):
            raise HTTPException(status_code=422, detail="This PDF is password-protected.")

        page_count = min(len(doc), MAX_PAGES_INSPECT)
        for page_idx in range(page_count):
            page = doc[page_idx]

            # Render 144 DPI preview (scale 2.0 on 72 dpi)
            matrix = fitz.Matrix(2.0, 2.0)
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            png_bytes = pix.tobytes("png")
            preview_b64 = f"data:image/png;base64,{base64.b64encode(png_bytes).decode('ascii')}"

            # Extract structured text spans
            text_dict = page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE)
            spans = []
            span_counter = 0

            for block in text_dict.get("blocks", []):
                if block.get("type") != 0:  # 0 is text block
                    continue
                for line in block.get("lines", []):
                    for span in line.get("spans", []):
                        text = span.get("text", "")
                        if not text or not text.strip():
                            continue

                        # Convert integer color to hex
                        color_int = span.get("color", 0)
                        hex_color = f"#{color_int:06x}"

                        spans.append({
                            "id": f"p{page_idx}_s{span_counter}",
                            "page": page_idx,
                            "text": text,
                            "bbox": span.get("bbox", [0, 0, 0, 0]),
                            "font": span.get("font", "Helvetica"),
                            "size": span.get("size", 11),
                            "color": hex_color,
                            "flags": span.get("flags", 0),
                        })
                        span_counter += 1

            pages_result.append({
                "page": page_idx,
                "width": page.rect.width,
                "height": page.rect.height,
                "preview": preview_b64,
                "spans": spans,
            })

    return pages_result


@app.post("/api/inspect-pdf")
async def inspect_pdf(file: UploadFile = File(...)):
    lower_filename = (file.filename or "").lower()
    if not lower_filename.endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Expected a PDF document (.pdf).")

    await acquire_semaphore_slot()
    job_dir = make_job_dir()

    try:
        content = await read_limited_upload(file)
        validate_magic_bytes(content, "pdf")

        in_pdf = job_dir / "input.pdf"
        in_pdf.write_bytes(content)

        pages_data = await asyncio.to_thread(_run_inspect_pdf, in_pdf)
        return JSONResponse({"pages": pages_data})

    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"PDF inspection failed: {str(exc)}")
    finally:
        if job_dir and job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)
        semaphore.release()


# ---------------------------------------------------------------------------
# Route 3c: Apply PDF Edits / Lossless Paragraph Replacement
# ---------------------------------------------------------------------------

def _measure_wrapped_height(
    fitz_module: Any,
    text: str,
    box_width: float,
    font_name: str,
    font_size: float,
    line_height: float = 1.25,
) -> float:
    """Measure height needed to wrap multi-line paragraph text within box_width."""
    avail_w = max(20.0, float(box_width))
    font_obj = fitz_module.Font(fontname=font_name)
    total_lines = 0

    for raw_line in text.split("\n"):
        if not raw_line:
            total_lines += 1
            continue
        words = raw_line.split(" ")
        current = ""
        line_count = 0
        for word in words:
            candidate = word if not current else f"{current} {word}"
            if font_obj.text_length(candidate, fontsize=font_size) <= avail_w:
                current = candidate
            else:
                if current:
                    line_count += 1
                    current = word
                else:
                    # Single token wider than box width: estimate wrapped lines
                    w_len = font_obj.text_length(word, fontsize=font_size)
                    line_count += max(1, int(w_len / avail_w) + 1)
                    current = ""
        if current:
            line_count += 1
        total_lines += max(1, line_count)

    return max(font_size * line_height + 2.0, total_lines * font_size * line_height + 4.0)


def _run_apply_edits(in_pdf: Path, out_pdf: Path, edits_list: List[Dict[str, Any]]):
    """Synchronous worker executed via asyncio.to_thread."""
    import pymupdf as fitz

    with fitz.open(str(in_pdf)) as doc:
        if doc.is_encrypted and not doc.authenticate(""):
            raise HTTPException(status_code=422, detail="This PDF is password-protected.")

        # Group edits by page
        edits_by_page: Dict[int, List[Dict[str, Any]]] = {}
        for edit in edits_list:
            p = int(edit.get("page", 0))
            if p < 0 or p >= len(doc):
                raise HTTPException(status_code=422, detail=f"Invalid page index {p}. PDF has {len(doc)} pages.")
            edits_by_page.setdefault(p, []).append(edit)

        for page_idx, page_edits in edits_by_page.items():
            page = doc[page_idx]
            prepared_replacements: List[Dict[str, Any]] = []

            # Step 1: Apply ALL redactions on this page FIRST (covering expanded paragraph height)
            for edit in page_edits:
                is_new = bool(edit.get("is_new", False)) and edit.get("op") != "replace_paragraph"
                if is_new:
                    continue

                orig_bbox = edit.get("bbox") or edit.get("orig_bbox")
                if not orig_bbox or len(orig_bbox) != 4:
                    raise HTTPException(status_code=422, detail=f"Invalid bbox for edit on page {page_idx}.")

                x0, y0, x1, y1 = [float(v) for v in orig_bbox]
                new_text = str(edit.get("new_text") if "new_text" in edit else edit.get("text", ""))
                font_size = float(edit.get("font_size") or edit.get("fontsize") or edit.get("size") or 11)
                font_family = str(edit.get("font_family") or edit.get("font") or "sans")
                is_bold = bool(edit.get("bold") if "bold" in edit else edit.get("is_bold"))
                is_italic = bool(edit.get("italic") if "italic" in edit else edit.get("is_italic"))
                font_name = map_to_standard_font(font_family, is_bold, is_italic)
                color = parse_color(edit.get("color", "#000000"))
                bg_color = parse_color(edit.get("bg_color", "#FFFFFF"))

                is_paragraph_op = edit.get("op") == "replace_paragraph" or "\n" in new_text
                if is_paragraph_op:
                    box_w = max(20.0, x1 - x0)
                else:
                    # Legacy single-line span edits expand horizontally when text grows
                    approx_w = fitz.Font(fontname=font_name).text_length(new_text, fontsize=font_size) + 6.0
                    box_w = max(20.0, x1 - x0, approx_w)

                if new_text.strip():
                    needed_h = _measure_wrapped_height(fitz, new_text, box_w, font_name, font_size, line_height=1.25)
                    expanded_y1 = min(float(page.rect.y1), max(y1 + 2.0, y0 + needed_h))
                else:
                    expanded_y1 = y1

                redact_rect = fitz.Rect(x0, y0, min(float(page.rect.x1), x0 + box_w), expanded_y1)
                page.add_redact_annot(redact_rect, fill=bg_color)
                prepared_replacements.append({
                    "rect": redact_rect,
                    "new_text": new_text,
                    "font_name": font_name,
                    "font_size": font_size,
                    "color": color,
                })

            if prepared_replacements:
                page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)

            # Step 2: Insert replacement paragraphs and newly added text cleanly
            for rep in prepared_replacements:
                new_text = rep["new_text"]
                if not new_text or not new_text.strip():
                    continue
                target_rect = fitz.Rect(rep["rect"])
                font_name = rep["font_name"]
                font_size = rep["font_size"]
                color = rep["color"]

                rc = page.insert_textbox(
                    target_rect,
                    new_text,
                    fontname=font_name,
                    fontsize=font_size,
                    color=color,
                    align=0,
                    lineheight=1.25,
                )
                if rc < 0:
                    taller_rect = fitz.Rect(
                        target_rect.x0,
                        target_rect.y0,
                        target_rect.x1,
                        min(float(page.rect.y1), target_rect.y1 + font_size * 3.0),
                    )
                    rc = page.insert_textbox(
                        taller_rect,
                        new_text,
                        fontname=font_name,
                        fontsize=font_size,
                        color=color,
                        align=0,
                        lineheight=1.25,
                    )
                    if rc < 0:
                        scaled_size = max(6.0, font_size * 0.85)
                        page.insert_textbox(
                            taller_rect,
                            new_text,
                            fontname=font_name,
                            fontsize=scaled_size,
                            color=color,
                            align=0,
                            lineheight=1.25,
                        )

            for edit in page_edits:
                is_new = bool(edit.get("is_new", False)) and edit.get("op") != "replace_paragraph"
                if not is_new:
                    continue
                new_text = str(edit.get("new_text") if "new_text" in edit else edit.get("text", ""))
                if not new_text:
                    continue
                font_size = float(edit.get("font_size") or edit.get("fontsize") or edit.get("size") or 11)
                color = parse_color(edit.get("color", "#000000"))
                x = float(edit.get("x", 50))
                y = float(edit.get("y", 100))
                font_name = map_to_standard_font(
                    str(edit.get("font_family") or edit.get("font") or "helv"),
                    bool(edit.get("bold") if "bold" in edit else edit.get("is_bold")),
                    bool(edit.get("italic") if "italic" in edit else edit.get("is_italic")),
                )
                page.insert_text((x, y), new_text, fontname=font_name, fontsize=font_size, color=color)

        doc.save(str(out_pdf), garbage=3, deflate=True)


@app.post("/api/pdf-edit")
@app.post("/api/apply-pdf-edits")
async def apply_pdf_edits(
    file: UploadFile = File(...),
    edits: str = Form(...)
):
    lower_filename = (file.filename or "").lower()
    if not lower_filename.endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Expected a PDF document (.pdf).")

    try:
        edits_list = json.loads(edits)
        if not isinstance(edits_list, list):
            raise ValueError("Edits payload must be a JSON array.")
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Invalid edits JSON payload: {str(exc)}")

    await acquire_semaphore_slot()
    job_dir = make_job_dir()

    try:
        content = await read_limited_upload(file)
        validate_magic_bytes(content, "pdf")

        in_pdf = job_dir / "input.pdf"
        out_pdf = job_dir / "output.pdf"
        in_pdf.write_bytes(content)

        await asyncio.to_thread(_run_apply_edits, in_pdf, out_pdf, edits_list)

        if not out_pdf.exists() or out_pdf.stat().st_size == 0:
            raise HTTPException(status_code=500, detail="Edited PDF generation failed.")

        pdf_bytes = out_pdf.read_bytes()
        stem = Path(file.filename or "document").stem
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="DOOM_PDF_{stem}_edited.pdf"'}
        )

    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Applying PDF edits failed: {str(exc)}")
    finally:
        if job_dir and job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)
        semaphore.release()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="0.0.0.0", port=7860, reload=True)
