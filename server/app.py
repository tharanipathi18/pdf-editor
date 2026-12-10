"""
DOOM PDF — Dedicated Hybrid Conversion & Direct PDF Editing Engine
===================================================================
Production FastAPI server adhering to zero-retention architecture.

Features:
  - POST /api/word-to-pdf: Async Word (.docx/.doc) -> PDF via LibreOffice UNO/headless
  - POST /api/ppt-to-pdf: PowerPoint (.pptx/.ppt) -> PDF via LibreOffice Impress headless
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
import re
import shutil
import signal
import socket
import statistics
import struct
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
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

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

@app.middleware("http")
async def gc_after_request(request: Any, call_next: Any) -> Any:
    """Trigger garbage collection after every request to keep RSS under 512 MB."""
    try:
        return await call_next(request)
    finally:
        gc.collect()


@app.exception_handler(Exception)
async def global_exception_handler(_request: Any, _exc: Exception) -> JSONResponse:
    """Return generic JSON 500 with explicit CORS header while logging details server-side."""
    logger.exception("Unhandled server exception")
    return JSONResponse(
        status_code=500,
        content={"detail": "An internal server error occurred. Please try again."},
        headers={"Access-Control-Allow-Origin": "*"},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Any, exc: RequestValidationError) -> JSONResponse:
    """Return generic 422 without reflecting raw request inputs back to clients."""
    logger.warning("Request validation error (%d issues)", len(exc.errors()))
    return JSONResponse(
        status_code=422,
        content={"detail": "Invalid request payload."},
        headers={"Access-Control-Allow-Origin": "*"},
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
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


def cleanup(job_dir: Optional[Path]) -> None:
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


async def write_limited_upload(
    file: UploadFile,
    dest_path: Path,
    expected_magic: Optional[str] = None,
) -> int:
    """Stream upload chunks directly to disk up to MAX_UPLOAD (50 MB) to avoid RAM spikes."""
    total = 0
    chunk_size = 64 * 1024  # 64 KB chunks
    first_chunk = True
    with dest_path.open("wb") as out_f:
        while True:
            chunk = await file.read(chunk_size)
            if not chunk:
                break
            if first_chunk:
                first_chunk = False
                if expected_magic:
                    validate_magic_bytes(chunk, expected_magic)
            total += len(chunk)
            if total > MAX_UPLOAD:
                raise HTTPException(status_code=413, detail="File exceeds maximum 50 MB upload limit.")
            out_f.write(chunk)
    if first_chunk and expected_magic:
        validate_magic_bytes(b"", expected_magic)
    return total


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
    elif expected_type == "doc":
        # Legacy .doc (OLE2 CFBF), OOXML renamed .doc, or RTF renamed .doc
        is_ole2 = data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
        is_ooxml = data.startswith(b"PK\x03\x04")
        is_rtf = data.lstrip().startswith(b"{\\rtf")
        if not (is_ole2 or is_ooxml or is_rtf):
            raise HTTPException(
                status_code=415,
                detail="Invalid file: Expected Word document (.doc signature mismatch).",
            )
    elif expected_type == "pptx":
        if not data.startswith(b"PK\x03\x04"):
            raise HTTPException(
                status_code=415,
                detail="Invalid file: Expected PowerPoint presentation (.pptx OOXML signature mismatch).",
            )
    elif expected_type == "ppt":
        is_ole2 = data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
        is_ooxml = data.startswith(b"PK\x03\x04")
        if not (is_ole2 or is_ooxml):
            raise HTTPException(
                status_code=415,
                detail="Invalid file: Expected PowerPoint presentation (.ppt signature mismatch).",
            )


def _strip_subset_prefix(font_name: str) -> str:
    """Strip 6-char uppercase subset prefix like 'ABCDEF+' from PDF font names."""
    return re.sub(r"^[A-Z]{6}\+", "", (font_name or "").strip())


def _resolve_system_font_file(
    stripped_font: str,
    flags: int,
    is_bold: bool,
    is_italic: bool,
    family_hint: Optional[str] = None,
) -> tuple[Optional[str], str, str]:
    """
    Resolve a system .ttf path and Base-14 fallback on demand without global RAM caching.
    Returns (ttf_path_or_none, base14_name, normalized_family).
    """
    name = (stripped_font or "").lower()
    is_bold = bool(is_bold) or bool(flags & 16) or any(
        w in name for w in ["bold", "black", "heavy", "semibold", "demi", "700"]
    )
    is_italic = bool(is_italic) or bool(flags & 2) or any(
        w in name for w in ["italic", "oblique", "slanted"]
    )

    if family_hint in ("sans", "serif", "mono"):
        family = family_hint
    elif bool(flags & 8) or any(c in name for c in ["courier", "mono", "consolas", "menlo", "fira", "inconsolata"]):
        family = "mono"
    elif bool(flags & 4) or any(s in name for s in ["times", "roman", "serif", "georgia", "garamond", "cambria", "caladea", "palatino"]):
        family = "serif"
    else:
        family = "sans"

    variant = (
        "bold_italic" if (is_bold and is_italic)
        else "bold" if is_bold
        else "italic" if is_italic
        else "regular"
    )

    base14_map = {
        "sans": {"regular": "helv", "bold": "hebo", "italic": "heit", "bold_italic": "hebi"},
        "serif": {"regular": "tiro", "bold": "tibo", "italic": "tiit", "bold_italic": "tibi"},
        "mono": {"regular": "cour", "bold": "cobo", "italic": "coit", "bold_italic": "cobi"},
    }
    base14 = base14_map[family][variant]

    liberation_suffix = {
        "regular": "Regular",
        "bold": "Bold",
        "italic": "Italic",
        "bold_italic": "BoldItalic",
    }[variant]
    dejavu_sans_suffix = {
        "regular": "",
        "bold": "-Bold",
        "italic": "-Oblique",
        "bold_italic": "-BoldOblique",
    }[variant]
    dejavu_serif_suffix = {
        "regular": "",
        "bold": "-Bold",
        "italic": "-Italic",
        "bold_italic": "-BoldItalic",
    }[variant]

    candidates: List[str] = []
    if family == "serif":
        if "caladea" in name or "cambria" in name:
            candidates.append(f"/usr/share/fonts/truetype/crosextra/Caladea-{liberation_suffix}.ttf")
        if "dejavu" in name:
            candidates.append(f"/usr/share/fonts/truetype/dejavu/DejaVuSerif{dejavu_serif_suffix}.ttf")
        candidates.extend([
            f"/usr/share/fonts/truetype/liberation/LiberationSerif-{liberation_suffix}.ttf",
            f"/usr/share/fonts/truetype/liberation2/LiberationSerif-{liberation_suffix}.ttf",
            f"/usr/share/fonts/truetype/dejavu/DejaVuSerif{dejavu_serif_suffix}.ttf",
            {
                "regular": "C:\\Windows\\Fonts\\times.ttf",
                "bold": "C:\\Windows\\Fonts\\timesbd.ttf",
                "italic": "C:\\Windows\\Fonts\\timesi.ttf",
                "bold_italic": "C:\\Windows\\Fonts\\timesbi.ttf",
            }[variant],
        ])
    elif family == "mono":
        if "dejavu" in name:
            candidates.append(f"/usr/share/fonts/truetype/dejavu/DejaVuSansMono{dejavu_sans_suffix}.ttf")
        candidates.extend([
            f"/usr/share/fonts/truetype/liberation/LiberationMono-{liberation_suffix}.ttf",
            f"/usr/share/fonts/truetype/liberation2/LiberationMono-{liberation_suffix}.ttf",
            f"/usr/share/fonts/truetype/dejavu/DejaVuSansMono{dejavu_sans_suffix}.ttf",
            {
                "regular": "C:\\Windows\\Fonts\\cour.ttf",
                "bold": "C:\\Windows\\Fonts\\courbd.ttf",
                "italic": "C:\\Windows\\Fonts\\couri.ttf",
                "bold_italic": "C:\\Windows\\Fonts\\courbi.ttf",
            }[variant],
        ])
    else:
        if "carlito" in name or "calibri" in name:
            candidates.append(f"/usr/share/fonts/truetype/crosextra/Carlito-{liberation_suffix}.ttf")
        if "dejavu" in name:
            candidates.append(f"/usr/share/fonts/truetype/dejavu/DejaVuSans{dejavu_sans_suffix}.ttf")
        candidates.extend([
            f"/usr/share/fonts/truetype/liberation/LiberationSans-{liberation_suffix}.ttf",
            f"/usr/share/fonts/truetype/liberation2/LiberationSans-{liberation_suffix}.ttf",
            f"/usr/share/fonts/truetype/dejavu/DejaVuSans{dejavu_sans_suffix}.ttf",
            {
                "regular": "C:\\Windows\\Fonts\\arial.ttf",
                "bold": "C:\\Windows\\Fonts\\arialbd.ttf",
                "italic": "C:\\Windows\\Fonts\\ariali.ttf",
                "bold_italic": "C:\\Windows\\Fonts\\arialbi.ttf",
            }[variant],
        ])

    for path in candidates:
        if os.path.exists(path):
            return path, base14, family

    return None, base14, family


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

def _find_soffice_path() -> Optional[str]:
    """Locate LibreOffice soffice binary across PATH and standard install paths."""
    soffice_path = shutil.which("soffice")
    if soffice_path:
        return soffice_path
    for candidate in (
        "/usr/bin/soffice",
        "/usr/lib/libreoffice/program/soffice",
        "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
        "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    ):
        if os.path.exists(candidate):
            return candidate
    return None


@app.get("/health")
@app.head("/health", include_in_schema=False)
@app.get("/", include_in_schema=False)
@app.head("/", include_in_schema=False)
async def health_check():
    """Client pre-flight check and Render wakeup probe (must not block on UNO socket)."""
    soffice_path = _find_soffice_path()
    return JSONResponse({
        "status": "ok",
        "service": "DOOM PDF Precision Hybrid Engine",
        "version": "2.0.0",
        "engines": {
            "pdf_to_word": "pdf2docx layout engine",
            "word_to_pdf": "LibreOffice Headless" if soffice_path else "LibreOffice binary not found",
            "ppt_to_pdf": "LibreOffice Impress Headless" if soffice_path else "LibreOffice binary not found",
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
    """Convert via UNO helper on 127.0.0.1:2002 (launches LibreOffice on demand)."""
    if not UNO_CONVERT_SCRIPT.exists():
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
            _, stderr = proc.communicate(timeout=CONVERSION_TIMEOUT_S)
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
                        sigkill = getattr(signal, "SIGKILL", signal.SIGTERM)
                        os.kill(pid, sigkill)
                    except (ProcessLookupError, PermissionError):
                        pass
            logger.info("Recycled soffice.bin process(es) %s after heavy (>2 MB) conversion", killed_pids)
    except Exception as exc:
        logger.warning("Failed to recycle soffice.bin: %s", exc)


def _convert_office_sync(soffice_path: str, job_dir: Path, in_path: Path) -> Path:
    """Run headless LibreOffice conversion synchronously with immediate input purge & RAM recycling."""
    gc.collect()
    input_size = in_path.stat().st_size if in_path.exists() else 0
    try:
        out_pdf_path = _run_soffice_convert(soffice_path, job_dir, in_path)
        try:
            in_path.unlink(missing_ok=True)
        except Exception:
            pass
        return out_pdf_path
    finally:
        if input_size > LARGE_DOCX_RECYCLE_BYTES:
            _recycle_soffice_listener()
        gc.collect()


def _word_to_pdf_job(job_id: str, soffice_path: str, job_dir: Path, in_path: Path) -> None:
    """Background worker for Word -> PDF jobs on single-worker executor."""
    try:
        out_pdf_path = _convert_office_sync(soffice_path, job_dir, in_path)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "done"
                JOBS[job_id]["output_path"] = out_pdf_path
                JOBS[job_id]["finished_at"] = time.time()
    except TimeoutError:
        logger.exception("Word-to-PDF job %s timed out", job_id)
        cleanup(job_dir)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "error"
                JOBS[job_id]["error"] = "Word to PDF conversion timed out. Please try again."
                JOBS[job_id]["finished_at"] = time.time()
    except Exception:
        logger.exception("Word-to-PDF job %s failed", job_id)
        cleanup(job_dir)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "error"
                JOBS[job_id]["error"] = "Word to PDF conversion failed. Please verify the file and try again."
                JOBS[job_id]["finished_at"] = time.time()


@app.post("/api/word-to-pdf", status_code=202)
async def convert_word_to_pdf(
    file: UploadFile = File(...)
):
    lower_filename = (file.filename or "").lower()
    if not (lower_filename.endswith(".docx") or lower_filename.endswith(".doc")):
        raise HTTPException(status_code=415, detail="Expected a Word document (.docx or .doc).")

    content = await read_limited_upload(file)
    validate_magic_bytes(content, "docx" if lower_filename.endswith(".docx") else "doc")

    soffice_path = _find_soffice_path()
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
        del content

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
    except HTTPException:
        cleanup(job_dir)
        with JOBS_LOCK:
            JOBS.pop(job_id, None)
        raise
    except Exception:
        logger.exception("Failed to queue Word-to-PDF conversion job=%s", job_id)
        cleanup(job_dir)
        with JOBS_LOCK:
            JOBS.pop(job_id, None)
        raise HTTPException(status_code=500, detail="Failed to queue Word to PDF conversion.")


# ---------------------------------------------------------------------------
# Route 1b: PowerPoint to PDF (LibreOffice Impress Headless / UNO)
# ---------------------------------------------------------------------------

@app.post("/api/ppt-to-pdf")
async def convert_ppt_to_pdf(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    """Convert .ppt or .pptx presentation to PDF via LibreOffice Impress headless."""
    lower_filename = (file.filename or "").lower()
    if not (lower_filename.endswith(".pptx") or lower_filename.endswith(".ppt")):
        raise HTTPException(status_code=415, detail="Expected a PowerPoint presentation (.ppt or .pptx).")

    soffice_path = _find_soffice_path()
    if not soffice_path and not _is_uno_listener_ready():
        raise HTTPException(
            status_code=501,
            detail="LibreOffice Impress is not installed on this server. Deploy with Docker to enable PPT -> PDF.",
        )

    job_dir = make_job_dir()

    try:
        is_pptx = lower_filename.endswith(".pptx")
        in_path = job_dir / ("input.pptx" if is_pptx else "input.ppt")
        await write_limited_upload(file, in_path, expected_magic="pptx" if is_pptx else "ppt")

        loop = asyncio.get_running_loop()
        out_pdf = await loop.run_in_executor(
            CONVERSION_EXECUTOR,
            _convert_office_sync,
            soffice_path or "soffice",
            job_dir,
            in_path,
        )

        if not out_pdf.exists() or out_pdf.stat().st_size == 0:
            raise HTTPException(status_code=500, detail="PowerPoint to PDF conversion generated an empty file.")

        stem = Path(file.filename or "presentation").stem
        background_tasks.add_task(cleanup, job_dir)
        return FileResponse(
            path=str(out_pdf),
            media_type="application/pdf",
            filename=f"DOOM_PDF_{stem}.pdf",
            background=background_tasks,
        )
    except HTTPException:
        cleanup(job_dir)
        raise
    except TimeoutError:
        logger.warning("PPT-to-PDF conversion timed out")
        cleanup(job_dir)
        raise HTTPException(status_code=504, detail="PowerPoint to PDF conversion timed out. Please try again.")
    except Exception:
        logger.exception("PPT-to-PDF conversion failed")
        cleanup(job_dir)
        raise HTTPException(status_code=500, detail="PowerPoint to PDF conversion failed.")
    finally:
        gc.collect()


# ---------------------------------------------------------------------------
# Route 2: PDF to Word (Chunked pdf2docx)
# ---------------------------------------------------------------------------

def _run_pdf2docx_convert(in_pdf: Path, out_docx: Path, mode: str = "text") -> None:
    """Convert PDF to DOCX in 10-page chunks with gc.collect() to stay under 512 MB RAM."""
    import pymupdf as fitz
    from docx import Document
    from pdf2docx import Converter

    t0 = time.monotonic()
    normalized_mode = "visual" if str(mode or "").strip().lower() == "visual" else "text"
    with fitz.open(str(in_pdf)) as doc:
        total_pages = len(doc)

    if total_pages == 0:
        raise RuntimeError("PDF has zero pages.")

    logger.info(
        "pdf2docx started: pages=%d chunk_size=%d mode=%s",
        total_pages,
        PDF_CHUNK_SIZE,
        normalized_mode,
    )
    docx_file = Document()
    converted_pages = 0

    for chunk_start in range(0, total_pages, PDF_CHUNK_SIZE):
        if time.monotonic() - t0 > CONVERSION_TIMEOUT_S:
            raise TimeoutError(f"PDF to Word conversion timed out after {CONVERSION_TIMEOUT_S} seconds.")

        chunk_end = min(chunk_start + PDF_CHUNK_SIZE, total_pages)
        cv = Converter(str(in_pdf))
        try:
            settings = cv.default_settings
            settings["parse_lattice_table"] = True
            settings["parse_stream_table"] = True
            settings["list_not_table"] = True
            if normalized_mode == "visual":
                settings["clip_image_res_ratio"] = 4.0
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


def _pdf_to_word_job(job_id: str, job_dir: Path, in_pdf: Path, out_docx: Path, mode: str = "text") -> None:
    """Background worker for PDF -> Word jobs on single-worker executor."""
    gc.collect()
    try:
        _run_pdf2docx_convert(in_pdf, out_docx, mode=mode)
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
    except TimeoutError:
        logger.exception("PDF-to-Word job %s timed out", job_id)
        cleanup(job_dir)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "error"
                JOBS[job_id]["error"] = "PDF to Word conversion timed out. Please try again."
                JOBS[job_id]["finished_at"] = time.time()
    except Exception:
        logger.exception("PDF-to-Word job %s failed", job_id)
        cleanup(job_dir)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "error"
                JOBS[job_id]["error"] = "PDF to Word conversion failed. Please verify the file and try again."
                JOBS[job_id]["finished_at"] = time.time()
    finally:
        gc.collect()


@app.post("/api/pdf-to-word", status_code=202)
async def convert_pdf_to_word(
    file: UploadFile = File(...),
    mode: str = Form("text"),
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
        del content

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

        CONVERSION_EXECUTOR.submit(_pdf_to_word_job, job_id, job_dir, in_pdf, out_docx, mode)
        return JSONResponse(status_code=202, content={"job_id": job_id, "status": "processing"})

    except HTTPException:
        cleanup(job_dir)
        with JOBS_LOCK:
            JOBS.pop(job_id, None)
        raise
    except Exception:
        logger.exception("Failed to queue PDF-to-Word conversion job=%s", job_id)
        cleanup(job_dir)
        with JOBS_LOCK:
            JOBS.pop(job_id, None)
        raise HTTPException(status_code=500, detail="Failed to queue PDF to Word conversion.")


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

    # Estimate line_height from consecutive line first-span baselines
    line_baselines: List[float] = []
    for line in lines:
        for span in line.get("spans", []):
            if (span.get("text") or "").strip() and span.get("origin"):
                line_baselines.append(float(span["origin"][1]))
                break

    line_height = 1.25
    if len(line_baselines) >= 2 and dom_size > 0:
        deltas = [
            line_baselines[i + 1] - line_baselines[i]
            for i in range(len(line_baselines) - 1)
            if (line_baselines[i + 1] - line_baselines[i]) > 0
        ]
        if deltas:
            med_delta = statistics.median(deltas)
            line_height = round(max(1.0, min(2.0, med_delta / dom_size)), 3)

    return {
        "bbox": [round(float(v), 2) for v in block_bbox],
        "text": paragraph_text,
        "font_family": dom_family,
        "font_size": dom_size,
        "color": dom_color,
        "bold": dom_bold,
        "italic": dom_italic,
        "line_height": line_height,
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
    except Exception:
        logger.exception("PDF layout extraction failed")
        raise HTTPException(status_code=500, detail="PDF layout extraction failed.")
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
        del content

        pages_data = await asyncio.to_thread(_run_inspect_pdf, in_pdf)
        return JSONResponse({"pages": pages_data})

    except HTTPException:
        raise
    except Exception:
        logger.exception("PDF inspection failed")
        raise HTTPException(status_code=500, detail="PDF inspection failed.")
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
    font_file: Optional[str] = None,
    line_height: float = 1.25,
) -> tuple[float, int]:
    """Measure wrapped height and line count for text within box_width."""
    avail_w = max(20.0, float(box_width))
    font_obj = fitz_module.Font(fontfile=font_file) if font_file else fitz_module.Font(fontname=font_name)
    total_lines = 0

    try:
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
                        w_len = font_obj.text_length(word, fontsize=font_size)
                        line_count += max(1, int(w_len / avail_w) + 1)
                        current = ""
            if current:
                line_count += 1
            total_lines += max(1, line_count)
    finally:
        del font_obj

    needed_h = max(font_size * line_height + 2.0, total_lines * font_size * line_height + 4.0)
    return needed_h, total_lines


def _parse_tounicode_cmap(tu_bytes: bytes) -> Dict[int, int]:
    """Parse PDF /ToUnicode CMap bytes into {unicode_int: glyph_id_or_code_int}."""
    u2g: Dict[int, int] = {}
    try:
        text = tu_bytes.decode("latin1", errors="ignore")
    except Exception:
        return u2g

    for block in re.findall(r"beginbfchar\s*(.*?)\s*endbfchar", text, flags=re.S):
        for src_hex, dst_hex in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", block):
            if len(dst_hex) <= 4:
                code = int(src_hex, 16)
                uni = int(dst_hex, 16)
                if uni not in u2g:
                    u2g[uni] = code

    for block in re.findall(r"beginbfrange\s*(.*?)\s*endbfrange", text, flags=re.S):
        for line in block.splitlines():
            line = line.strip()
            if not line:
                continue
            m = re.match(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", line)
            if m:
                start_code = int(m.group(1), 16)
                end_code = int(m.group(2), 16)
                start_uni = int(m.group(3), 16)
                count = min(4096, max(0, end_code - start_code + 1))
                for offset in range(count):
                    uni = start_uni + offset
                    if uni not in u2g:
                        u2g[uni] = start_code + offset
    return u2g


def _parse_font_widths(doc: Any, font_xref: int, subtype: str) -> tuple[Dict[int, float], float]:
    """Extract per-glyph width table (in 1/1000 em) and default width from PDF font xref."""
    widths: Dict[int, float] = {}
    default_w = 500.0
    try:
        obj_str = doc.xref_object(font_xref)
        if "Type0" in subtype:
            desc_match = re.search(r"/DescendantFonts\s*\[\s*(\d+)\s+0\s+R", obj_str)
            if desc_match:
                desc_xref = int(desc_match.group(1))
                desc_str = doc.xref_object(desc_xref)
                dw_m = re.search(r"/DW\s+([0-9.]+)", desc_str)
                if dw_m:
                    default_w = float(dw_m.group(1))
                w_key = doc.xref_get_key(desc_xref, "W")
                w_str = ""
                if w_key[0] == "array":
                    w_str = w_key[1]
                elif w_key[0] == "xref":
                    w_xref = int(w_key[1].split()[0])
                    w_str = doc.xref_object(w_xref)
                if w_str:
                    tokens = re.findall(r"\[[^\]]*\]|[-+]?\d*\.?\d+", w_str)
                    idx = 0
                    while idx < len(tokens) - 1:
                        if tokens[idx].startswith("["):
                            idx += 1
                            continue
                        c_start = int(float(tokens[idx]))
                        nxt = tokens[idx + 1]
                        if nxt.startswith("["):
                            arr_vals = [float(x) for x in re.findall(r"[-+]?\d*\.?\d+", nxt)]
                            for off, val in enumerate(arr_vals):
                                widths[c_start + off] = val
                            idx += 2
                        elif idx + 2 < len(tokens):
                            c_end = int(float(nxt))
                            val = float(tokens[idx + 2])
                            for c in range(c_start, min(c_start + 2048, c_end + 1)):
                                widths[c] = val
                            idx += 3
                        else:
                            break
        else:
            fc_m = re.search(r"/FirstChar\s+(\d+)", obj_str)
            first_char = int(fc_m.group(1)) if fc_m else 0
            w_key = doc.xref_get_key(font_xref, "Widths")
            w_str = ""
            if w_key[0] == "array":
                w_str = w_key[1]
            elif w_key[0] == "xref":
                w_xref = int(w_key[1].split()[0])
                w_str = doc.xref_object(w_xref)
            if w_str:
                vals = [float(x) for x in re.findall(r"[-+]?\d*\.?\d+", w_str)]
                for off, val in enumerate(vals):
                    widths[first_char + off] = val
    except Exception:
        pass
    return widths, default_w


def _extract_cid_non_empty_codes(doc: Any, font_xref: int) -> Optional[set[int]]:
    """Return set of CID/GID codes that have non-empty TrueType glyph outlines.

    PyMuPDF/Word subsetted Type0 fonts often retain full ToUnicode/W tables even
    when unreferenced glyph outlines in FontFile2 are emptied (loca[g] == loca[g+1]).
    Returns None when FontFile2/loca cannot be inspected (e.g. CFF/FontFile3).
    """
    buf: Optional[bytes] = None
    c2g_bytes: Optional[bytes] = None
    try:
        obj_str = doc.xref_object(font_xref)
        desc_match = re.search(r"/DescendantFonts\s*\[\s*(\d+)\s+0\s+R", obj_str)
        if not desc_match:
            return None
        desc_xref = int(desc_match.group(1))
        desc_str = doc.xref_object(desc_xref)

        fd_match = re.search(r"/FontDescriptor\s+(\d+)\s+0\s+R", desc_str)
        if not fd_match:
            return None
        fd_xref = int(fd_match.group(1))

        ff2_key = doc.xref_get_key(fd_xref, "FontFile2")
        if ff2_key[0] != "xref":
            return None
        ff2_xref = int(ff2_key[1].split()[0])
        buf = doc.xref_stream(ff2_xref)
        if not buf or len(buf) < 12:
            return None

        sfnt_tag = buf[:4]
        if sfnt_tag not in (b"\x00\x01\x00\x00", b"true"):
            return None

        num_tables = struct.unpack_from(">H", buf, 4)[0]
        if len(buf) < 12 + num_tables * 16:
            return None

        tables: Dict[str, tuple[int, int]] = {}
        for i in range(num_tables):
            off = 12 + i * 16
            tag = buf[off : off + 4].decode("latin1")
            t_off, t_len = struct.unpack_from(">II", buf, off + 8)
            tables[tag] = (t_off, t_len)

        if "head" not in tables or "maxp" not in tables or "loca" not in tables:
            return None

        head_off = tables["head"][0]
        maxp_off = tables["maxp"][0]
        loca_off, loca_len = tables["loca"]
        if head_off + 52 > len(buf) or maxp_off + 6 > len(buf):
            return None

        idx_fmt = struct.unpack_from(">h", buf, head_off + 50)[0]
        nglyphs = struct.unpack_from(">H", buf, maxp_off + 4)[0]
        fmt_ch = "I" if idx_fmt == 1 else "H"
        entry_sz = 4 if idx_fmt == 1 else 2
        if loca_off + (nglyphs + 1) * entry_sz > len(buf) or loca_len < (nglyphs + 1) * entry_sz:
            return None

        offs = struct.unpack_from(f">{nglyphs + 1}{fmt_ch}", buf, loca_off)
        non_empty_gids = {g for g in range(nglyphs) if offs[g] < offs[g + 1]}

        c2g_key = doc.xref_get_key(desc_xref, "CIDToGIDMap")
        if c2g_key[0] == "xref":
            c2g_xref = int(c2g_key[1].split()[0])
            c2g_bytes = doc.xref_stream(c2g_xref)
            if c2g_bytes:
                total_cids = len(c2g_bytes) // 2
                gids = struct.unpack_from(f">{total_cids}H", c2g_bytes, 0)
                return {cid for cid, gid in enumerate(gids) if gid in non_empty_gids}

        return non_empty_gids
    except Exception:
        return None
    finally:
        if buf is not None:
            del buf
        if c2g_bytes is not None:
            del c2g_bytes


class _PageFontInfo:
    """Lightweight per-page handle for an embedded PDF font resource (never cached globally)."""

    def __init__(
        self,
        res_name: str,
        xref: int,
        subtype: str,
        basefont: str,
        encoding: str,
        u2g: Dict[int, int],
        widths: Dict[int, float],
        default_w: float,
        font_has_cmap: Optional[set[int]] = None,
        non_empty_gids: Optional[set[int]] = None,
    ) -> None:
        self.res_name = res_name
        self.xref = xref
        self.subtype = subtype
        self.basefont = basefont
        self.encoding = encoding
        self.is_cid = "Type0" in subtype or "Identity" in encoding
        self.u2g = u2g
        self.widths = widths
        self.default_w = default_w
        self.font_has_cmap = font_has_cmap
        self.non_empty_gids = non_empty_gids

    def _lookup_code(self, ch: str) -> Optional[int]:
        uni = ord(ch)
        if self.is_cid:
            code: Optional[int] = None
            if uni in self.u2g:
                code = self.u2g[uni]
            elif ch == " " and 0x00A0 in self.u2g:
                code = self.u2g[0x00A0]
            if code is None:
                return None
            if not ch.isspace() and self.non_empty_gids is not None:
                if code == 0 or code not in self.non_empty_gids:
                    return None
            return code

        if uni in self.u2g:
            return self.u2g[uni]
        if self.encoding in ("WinAnsiEncoding", ""):
            try:
                b = ch.encode("cp1252")
                if len(b) == 1:
                    code = b[0]
                    if self.font_has_cmap is not None and uni not in self.font_has_cmap:
                        return None
                    if self.widths and code not in self.widths:
                        return None
                    return code
            except UnicodeEncodeError:
                return None
        return None

    def can_encode(self, text: str) -> bool:
        if not text:
            return True
        if not self.u2g and self.is_cid:
            return False
        for ch in text:
            if ch == "\n":
                continue
            if self._lookup_code(ch) is None:
                return False
        return True

    def encode_tj_hex(self, text: str) -> str:
        parts: List[str] = []
        fmt = "{:04X}" if self.is_cid else "{:02X}"
        for ch in text:
            code = self._lookup_code(ch)
            parts.append(fmt.format(0 if code is None else code))
        return "".join(parts)

    def text_width(self, text: str, font_size: float, tz: float = 100.0, tc: float = 0.0) -> float:
        scale = (tz / 100.0) * (font_size / 1000.0)
        total = 0.0
        for ch in text:
            code = self._lookup_code(ch)
            w = self.widths.get(code, self.default_w) if code is not None else self.default_w
            total += w * scale + tc * (tz / 100.0)
        return total


def _build_page_font_infos(
    fitz_module: Any,
    doc: Any,
    page_idx: int,
    traces: List[Dict[str, Any]],
) -> Dict[str, _PageFontInfo]:
    """Build per-font encoding/width metadata for this single page only."""
    infos: Dict[str, _PageFontInfo] = {}
    trace_u2g_by_font: Dict[str, Dict[int, int]] = {}
    for tr in traces:
        fname = _strip_subset_prefix(str(tr.get("font", "")))
        tmap = trace_u2g_by_font.setdefault(fname, {})
        for ch_tuple in tr.get("chars", []):
            if len(ch_tuple) >= 2:
                uni, gid = int(ch_tuple[0]), int(ch_tuple[1])
                if uni not in tmap:
                    tmap[uni] = gid

    for f_entry in doc.get_page_fonts(page_idx, full=True):
        xref, ext, subtype, basefont, res_name, encoding = f_entry[:6]
        u2g: Dict[int, int] = {}
        try:
            tu_key = doc.xref_get_key(xref, "ToUnicode")
            if tu_key[0] == "xref":
                tu_xref = int(tu_key[1].split()[0])
                tu_bytes = doc.xref_stream(tu_xref)
                try:
                    u2g = _parse_tounicode_cmap(tu_bytes)
                finally:
                    del tu_bytes
        except Exception:
            pass

        is_cid_font = "Type0" in str(subtype) or "Identity" in str(encoding)
        if is_cid_font:
            stripped = _strip_subset_prefix(str(basefont))
            for fname_key, tmap in trace_u2g_by_font.items():
                if fname_key and (fname_key == stripped or stripped.startswith(fname_key) or fname_key.startswith(stripped)):
                    for uni, gid in tmap.items():
                        if uni not in u2g:
                            u2g[uni] = gid

        # Check embedded cmap glyph coverage for non-CID embedded fonts, freeing buffer immediately
        font_has_cmap: Optional[set[int]] = None
        if ext and "Type0" not in str(subtype):
            try:
                ef = doc.extract_font(xref)
                buf = ef[3] if len(ef) >= 4 else b""
                if buf:
                    fobj = fitz_module.Font(fontbuffer=buf)
                    try:
                        cps = fobj.valid_codepoints()
                        if cps:
                            font_has_cmap = set(cps)
                    finally:
                        del fobj
                del buf
                del ef
            except Exception:
                pass

        widths, default_w = _parse_font_widths(doc, xref, str(subtype))
        non_empty_gids = _extract_cid_non_empty_codes(doc, int(xref)) if is_cid_font else None
        infos[str(res_name)] = _PageFontInfo(
            res_name=str(res_name),
            xref=int(xref),
            subtype=str(subtype),
            basefont=str(basefont),
            encoding=str(encoding),
            u2g=u2g,
            widths=widths,
            default_w=default_w,
            font_has_cmap=font_has_cmap,
            non_empty_gids=non_empty_gids,
        )
    return infos


_STREAM_TOKEN_RE = re.compile(
    rb"\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]*>|/[^\s\[\]()<>/{}%]+|\[|\]|[-+]?\d*\.?\d+|[A-Za-z*'\"][A-Za-z0-9*'\"]*"
)


def _extract_extgstate_opacities(doc: Any, page_xref: int) -> Dict[str, tuple[float, float]]:
    """Return {gs_name: (ca, CA)} from page /Resources/ExtGState."""
    opacities: Dict[str, tuple[float, float]] = {}
    try:
        gs_key = doc.xref_get_key(page_xref, "Resources/ExtGState")
        gs_dict_str = ""
        if gs_key[0] == "dict":
            gs_dict_str = gs_key[1]
        elif gs_key[0] == "xref":
            gs_dict_str = doc.xref_object(int(gs_key[1].split()[0]))
        if not gs_dict_str:
            return opacities

        for name, target_xref in re.findall(r"/([^\s/\[<>()]+)\s+(\d+)\s+0\s+R", gs_dict_str):
            obj_s = doc.xref_object(int(target_xref))
            ca_m = re.search(r"/ca\s+([0-9.]+)", obj_s)
            CA_m = re.search(r"/CA\s+([0-9.]+)", obj_s)
            ca = float(ca_m.group(1)) if ca_m else 1.0
            CA = float(CA_m.group(1)) if CA_m else 1.0
            opacities[name] = (ca, CA)

        for name, inline_body in re.findall(r"/([^\s/\[<>()]+)\s*<<([^>]*)>>", gs_dict_str):
            ca_m = re.search(r"/ca\s+([0-9.]+)", inline_body)
            CA_m = re.search(r"/CA\s+([0-9.]+)", inline_body)
            ca = float(ca_m.group(1)) if ca_m else 1.0
            CA = float(CA_m.group(1)) if CA_m else 1.0
            opacities[name] = (ca, CA)
    except Exception:
        pass
    return opacities


def _extract_stream_states(
    fitz_module: Any,
    doc: Any,
    page: Any,
    content_bytes: bytes,
) -> List[Dict[str, Any]]:
    """Parse PDF content stream operators to capture Tz, Tc, Tw, Tr, w, font_res, and /GS state per text show."""
    gs_map = _extract_extgstate_opacities(doc, page.xref)
    tmatrix = page.transformation_matrix
    events: List[Dict[str, Any]] = []

    def _num(tok: Optional[bytes], default: float = 0.0) -> float:
        if not tok:
            return default
        try:
            return float(tok)
        except Exception:
            return default

    state: Dict[str, Any] = {
        "ctm": fitz_module.Matrix(1, 0, 0, 1, 0, 0),
        "font_res": "",
        "font_size": 11.0,
        "Tz": 100.0,
        "Tc": 0.0,
        "Tw": 0.0,
        "Tr": 0,
        "w": 1.0,
        "gs_name": "",
        "gs_ca": 1.0,
        "gs_CA": 1.0,
    }
    stack: List[Dict[str, Any]] = []
    tm = fitz_module.Matrix(1, 0, 0, 1, 0, 0)
    tlm = fitz_module.Matrix(1, 0, 0, 1, 0, 0)
    leading = 0.0
    operands: List[bytes] = []
    in_array = False

    for raw_tok in _STREAM_TOKEN_RE.findall(content_bytes):
        if raw_tok == b"[":
            in_array = True
            operands.append(raw_tok)
            continue
        if raw_tok == b"]":
            in_array = False
            operands.append(raw_tok)
            continue
        if in_array:
            continue

        if raw_tok[:1] in (b"(", b"<", b"/") or raw_tok[:1].isdigit() or raw_tok[:1] in (b"-", b"+", b"."):
            operands.append(raw_tok)
            continue

        op = raw_tok.decode("latin1", errors="ignore")
        if op == "q":
            stack.append(dict(state))
        elif op == "Q":
            if stack:
                state = stack.pop()
        elif op == "cm" and len(operands) >= 6:
            m = fitz_module.Matrix(*[_num(x) for x in operands[-6:]])
            state["ctm"] = m * state["ctm"]
        elif op == "BT":
            tm = fitz_module.Matrix(1, 0, 0, 1, 0, 0)
            tlm = fitz_module.Matrix(1, 0, 0, 1, 0, 0)
        elif op == "Tm" and len(operands) >= 6:
            tm = fitz_module.Matrix(*[_num(x) for x in operands[-6:]])
            tlm = fitz_module.Matrix(tm)
        elif op == "Td" and len(operands) >= 2:
            tx, ty = _num(operands[-2]), _num(operands[-1])
            tlm = fitz_module.Matrix(1, 0, 0, 1, tx, ty) * tlm
            tm = fitz_module.Matrix(tlm)
        elif op == "TD" and len(operands) >= 2:
            tx, ty = _num(operands[-2]), _num(operands[-1])
            leading = -ty
            tlm = fitz_module.Matrix(1, 0, 0, 1, tx, ty) * tlm
            tm = fitz_module.Matrix(tlm)
        elif op == "T*":
            tlm = fitz_module.Matrix(1, 0, 0, 1, 0, -leading) * tlm
            tm = fitz_module.Matrix(tlm)
        elif op == "TL" and operands:
            leading = _num(operands[-1])
        elif op == "Tf" and len(operands) >= 2:
            state["font_res"] = operands[-2].lstrip(b"/").decode("latin1", errors="ignore")
            state["font_size"] = _num(operands[-1], 11.0)
        elif op == "Tz" and operands:
            state["Tz"] = _num(operands[-1], 100.0)
        elif op == "Tc" and operands:
            state["Tc"] = _num(operands[-1], 0.0)
        elif op == "Tw" and operands:
            state["Tw"] = _num(operands[-1], 0.0)
        elif op == "Tr" and operands:
            state["Tr"] = int(_num(operands[-1], 0.0))
        elif op == "w" and operands:
            state["w"] = _num(operands[-1], 1.0)
        elif op == "gs" and operands:
            gs_n = operands[-1].lstrip(b"/").decode("latin1", errors="ignore")
            state["gs_name"] = gs_n
            ca_pair = gs_map.get(gs_n)
            if ca_pair:
                state["gs_ca"], state["gs_CA"] = ca_pair
        elif op in ("Tj", "TJ", "'", '"'):
            if op in ("'", '"'):
                tlm = fitz_module.Matrix(1, 0, 0, 1, 0, -leading) * tlm
                tm = fitz_module.Matrix(tlm)
            disp_pt = fitz_module.Point(tm.e, tm.f) * state["ctm"] * tmatrix
            events.append({
                "x": float(disp_pt.x),
                "y": float(disp_pt.y),
                "font_res": state["font_res"],
                "font_size": float(state["font_size"]),
                "Tz": float(state["Tz"]),
                "Tc": float(state["Tc"]),
                "Tw": float(state["Tw"]),
                "Tr": int(state["Tr"]),
                "w": float(state["w"]),
                "gs_name": state["gs_name"],
                "gs_ca": float(state["gs_ca"]),
                "gs_CA": float(state["gs_CA"]),
            })

        operands.clear()

    return events


def _match_stream_state(
    stream_events: List[Dict[str, Any]],
    origin: Optional[tuple[float, float]],
    span_size: float,
) -> Optional[Dict[str, Any]]:
    """Find the closest content-stream text-show graphics state for a span."""
    if not stream_events or origin is None:
        return None
    ox, oy = origin
    best_ev: Optional[Dict[str, Any]] = None
    best_dist = float("inf")
    for ev in stream_events:
        dy = abs(ev["y"] - oy)
        if dy > max(6.0, span_size * 0.8):
            continue
        dist = dy * 4.0 + abs(ev["x"] - ox)
        if dist < best_dist:
            best_dist = dist
            best_ev = ev
    return best_ev


def _extract_ordered_spans_in_bbox(
    fitz_module: Any,
    orig_bbox: List[float],
    text_dict: Dict[str, Any],
    traces: List[Dict[str, Any]],
    stream_events: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Extract ordered inline spans inside orig_bbox with full trace and stream graphics state."""
    target_rect = fitz_module.Rect(orig_bbox)
    search_rect = fitz_module.Rect(
        target_rect.x0 - 1.5,
        target_rect.y0 - 1.5,
        target_rect.x1 + 1.5,
        target_rect.y1 + 1.5,
    )

    extracted: List[Dict[str, Any]] = []
    block_right = float(target_rect.x1)

    for block in text_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            line_spans: List[Dict[str, Any]] = []
            line_bbox = line.get("bbox") or orig_bbox
            for span in line.get("spans", []):
                raw_text = span.get("text", "")
                if not raw_text:
                    continue
                s_bbox = span.get("bbox")
                if not s_bbox or len(s_bbox) != 4:
                    continue
                s_rect = fitz_module.Rect(s_bbox)
                overlap = s_rect & search_rect
                if overlap.is_empty:
                    continue
                if float(overlap.height) < 0.35 * max(1.0, float(s_rect.height)):
                    continue

                stripped_font = _strip_subset_prefix(str(span.get("font", "")))
                flags = int(span.get("flags", 0))
                size = float(span.get("size", 11.0))
                color_int = int(span.get("color", 0))
                rgb = (
                    ((color_int >> 16) & 0xFF) / 255.0,
                    ((color_int >> 8) & 0xFF) / 255.0,
                    (color_int & 0xFF) / 255.0,
                )
                origin_val = span.get("origin")
                origin = (float(origin_val[0]), float(origin_val[1])) if origin_val and len(origin_val) >= 2 else None

                opacity = 1.0
                trace_type = 0
                linewidth: Optional[float] = None
                tr_matches = []
                best_tr = None
                best_area = -1.0
                for tr in traces:
                    tb = tr.get("bbox")
                    if not tb or len(tb) != 4:
                        continue
                    ov = fitz_module.Rect(tb) & s_rect
                    if ov.is_empty:
                        continue
                    tr_matches.append(tr)
                    area = float(ov.width) * float(ov.height)
                    if area > best_area:
                        best_area = area
                        best_tr = tr

                if best_tr is not None:
                    opacity = max(0.0, min(1.0, float(best_tr.get("opacity", 1.0))))
                    trace_type = int(best_tr.get("type", 0))
                    linewidth = best_tr.get("linewidth")
                    has_fill = any(int(t.get("type", 0)) == 0 for t in tr_matches)
                    stroke_tr = next((t for t in tr_matches if int(t.get("type", 0)) == 1), None)
                    if trace_type != 2 and has_fill and stroke_tr is not None:
                        trace_type = 2
                        if stroke_tr.get("linewidth") is not None:
                            linewidth = float(stroke_tr["linewidth"])
                    if origin is None and best_tr.get("chars"):
                        ch0 = best_tr["chars"][0]
                        if len(ch0) >= 3 and len(ch0[2]) >= 2:
                            origin = (float(ch0[2][0]), float(ch0[2][1]))

                ev = _match_stream_state(stream_events, origin, size)
                eff_span_size = (
                    float(ev["font_size"])
                    if (ev and ev.get("font_size", 0) > 0 and abs(ev.get("Tz", 100.0) - 100.0) > 0.1)
                    else size
                )
                line_spans.append({
                    "text": raw_text,
                    "orig_text": raw_text,
                    "stripped_font": stripped_font,
                    "flags": flags,
                    "size": eff_span_size,
                    "rgb": rgb,
                    "hex": f"#{color_int:06x}",
                    "opacity": opacity,
                    "trace_type": trace_type,
                    "linewidth": float(linewidth) if linewidth is not None else None,
                    "origin": origin,
                    "span_width": float(s_rect.width),
                    "font_res": ev["font_res"] if ev else "",
                    "Tz": ev["Tz"] if ev else 100.0,
                    "Tc": ev["Tc"] if ev else 0.0,
                    "Tw": ev["Tw"] if ev else 0.0,
                    "Tr": ev["Tr"] if ev else trace_type,
                    "w": ev["w"] if ev else 1.0,
                    "gs_name": ev["gs_name"] if ev else "",
                    "line_x1": float(line_bbox[2]),
                })

            if not line_spans:
                continue

            if extracted:
                prev_span = extracted[-1]
                prev_x1 = prev_span["line_x1"]
                prev_sz = prev_span["size"]
                next_first = line_spans[0]["text"].lstrip()
                looks_like_list = next_first.startswith(("•", "-", "*", "–", "—")) or (
                    len(next_first) >= 2 and next_first[0].isdigit() and next_first[1] in ".)"
                )
                reached_margin = prev_x1 >= (block_right - max(18.0, prev_sz * 1.8))
                if reached_margin and not looks_like_list and not prev_span["text"].rstrip().endswith(":"):
                    if not prev_span["text"].endswith((" ", "\n")):
                        prev_span["text"] = prev_span["text"] + " "
                else:
                    prev_span["text"] = prev_span["text"].rstrip() + "\n"

            extracted.extend(line_spans)

    return extracted


def _align_text_to_orig_spans(
    orig_spans: List[Dict[str, Any]],
    new_text: str,
) -> List[tuple[str, Dict[str, Any]]]:
    """
    Preserve mixed inline span styles by aligning unchanged prefix/suffix characters
    against original spans while assigning the edited middle to the active span's style.
    """
    if not orig_spans or not new_text:
        return []

    char_styles: List[Dict[str, Any]] = []
    orig_chars: List[str] = []
    for sp in orig_spans:
        for ch in sp["text"]:
            orig_chars.append(ch)
            char_styles.append(sp)

    orig_full = "".join(orig_chars)
    if orig_full == new_text:
        return [(sp["text"], sp) for sp in orig_spans]

    n_orig = len(orig_full)
    n_new = len(new_text)
    prefix_len = 0
    limit_p = min(n_orig, n_new)
    while prefix_len < limit_p and orig_full[prefix_len] == new_text[prefix_len]:
        prefix_len += 1

    suffix_len = 0
    while (
        suffix_len < (n_orig - prefix_len)
        and suffix_len < (n_new - prefix_len)
        and orig_full[n_orig - 1 - suffix_len] == new_text[n_new - 1 - suffix_len]
    ):
        suffix_len += 1

    mid_style = char_styles[prefix_len] if prefix_len < n_orig else char_styles[-1]

    per_char_out: List[tuple[str, Dict[str, Any]]] = []
    for i in range(prefix_len):
        per_char_out.append((new_text[i], char_styles[i]))
    for i in range(prefix_len, n_new - suffix_len):
        per_char_out.append((new_text[i], mid_style))
    for i in range(suffix_len):
        new_idx = n_new - suffix_len + i
        orig_idx = n_orig - suffix_len + i
        per_char_out.append((new_text[new_idx], char_styles[orig_idx]))

    segments: List[tuple[str, Dict[str, Any]]] = []
    for ch, st in per_char_out:
        if segments and segments[-1][1] is st:
            segments[-1] = (segments[-1][0] + ch, st)
        else:
            segments.append((ch, st))
    return segments


def _append_page_content_stream(doc: Any, page_xref: int, stream_bytes: bytes) -> None:
    """Append a content stream to a page's /Contents array."""
    new_xref = doc.get_new_xref()
    doc.update_object(new_xref, "<<>>")
    doc.update_stream(new_xref, stream_bytes)
    curr = doc.xref_get_key(page_xref, "Contents")
    if curr[0] == "xref":
        doc.xref_set_key(page_xref, "Contents", f"[ {curr[1]} {new_xref} 0 R ]")
    elif curr[0] == "array":
        inner = curr[1].strip()[1:-1].strip()
        doc.xref_set_key(page_xref, "Contents", f"[ {inner} {new_xref} 0 R ]")
    else:
        doc.xref_set_key(page_xref, "Contents", f"[ {new_xref} 0 R ]")


def _extract_target_span_style(
    fitz_module: Any,
    orig_bbox: List[float],
    text_dict: Dict[str, Any],
    traces: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Extract exact original font, flags, size, RGB color, opacity, render type, linewidth, and baseline origin."""
    target_rect = fitz_module.Rect(orig_bbox)
    search_rect = fitz_module.Rect(
        target_rect.x0 - 1.0,
        target_rect.y0 - 1.0,
        target_rect.x1 + 1.0,
        target_rect.y1 + 1.0,
    )

    best_span: Optional[Dict[str, Any]] = None
    best_span_score = -1.0
    first_origin: Optional[tuple[float, float]] = None
    first_origin_y = float("inf")

    for block in text_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            for span in line.get("spans", []):
                s_bbox = span.get("bbox")
                if not s_bbox or len(s_bbox) != 4:
                    continue
                s_rect = fitz_module.Rect(s_bbox)
                overlap = s_rect & search_rect
                if overlap.is_empty:
                    continue
                area = float(overlap.width) * float(overlap.height)
                text_len = len((span.get("text") or "").strip())
                if text_len == 0:
                    continue
                origin_val = span.get("origin")
                if origin_val and len(origin_val) >= 2 and s_rect.y0 < first_origin_y:
                    first_origin_y = float(s_rect.y0)
                    first_origin = (float(origin_val[0]), float(origin_val[1]))

                score = area * 10.0 + text_len
                if score > best_span_score:
                    best_span_score = score
                    best_span = span

    stripped_font = ""
    flags = 0
    orig_size: Optional[float] = None
    orig_rgb: Optional[tuple[float, float, float]] = None
    orig_hex: Optional[str] = None

    if best_span is not None:
        stripped_font = _strip_subset_prefix(str(best_span.get("font", "")))
        flags = int(best_span.get("flags", 0))
        orig_size = float(best_span.get("size", 11.0))
        color_int = int(best_span.get("color", 0))
        orig_rgb = (
            ((color_int >> 16) & 0xFF) / 255.0,
            ((color_int >> 8) & 0xFF) / 255.0,
            (color_int & 0xFF) / 255.0,
        )
        orig_hex = f"#{color_int:06x}"

    # Match get_texttrace() for opacity, synthetic-bold type, linewidth, and fallback origin
    opacity = 1.0
    trace_type = 0
    linewidth: Optional[float] = None
    best_tr: Optional[Dict[str, Any]] = None
    best_tr_area = -1.0
    overlapping_traces: List[Dict[str, Any]] = []

    for tr in traces:
        t_bbox = tr.get("bbox")
        if not t_bbox or len(t_bbox) != 4:
            continue
        t_rect = fitz_module.Rect(t_bbox)
        overlap = t_rect & search_rect
        if overlap.is_empty:
            continue
        overlapping_traces.append(tr)
        area = float(overlap.width) * float(overlap.height)
        if area > best_tr_area:
            best_tr_area = area
            best_tr = tr

    if best_tr is not None:
        opacity = max(0.0, min(1.0, float(best_tr.get("opacity", 1.0))))
        trace_type = int(best_tr.get("type", 0))
        linewidth = best_tr.get("linewidth")

        # Synthetic bold (2 Tr) may be emitted directly as type==2 or as paired type==0 + type==1 traces
        has_fill = any(int(t.get("type", 0)) == 0 for t in overlapping_traces)
        stroke_tr = next((t for t in overlapping_traces if int(t.get("type", 0)) == 1), None)
        if trace_type != 2 and has_fill and stroke_tr is not None:
            trace_type = 2
            if stroke_tr.get("linewidth") is not None:
                linewidth = float(stroke_tr["linewidth"])

        if first_origin is None and best_tr.get("chars"):
            ch0 = best_tr["chars"][0]
            if len(ch0) >= 3 and len(ch0[2]) >= 2:
                first_origin = (float(ch0[2][0]), float(ch0[2][1]))
        if not stripped_font:
            stripped_font = _strip_subset_prefix(str(best_tr.get("font", "")))
            flags = int(best_tr.get("flags", 0))
        if orig_size is None and best_tr.get("size") is not None:
            orig_size = float(best_tr["size"])

    return {
        "stripped_font": stripped_font,
        "flags": flags,
        "orig_size": orig_size,
        "orig_rgb": orig_rgb,
        "orig_hex": orig_hex,
        "opacity": opacity,
        "trace_type": trace_type,
        "linewidth": float(linewidth) if linewidth is not None else None,
        "origin": first_origin,
    }


def _run_apply_edits(in_pdf: Path, out_pdf: Path, edits_list: List[Dict[str, Any]]) -> None:
    """Synchronous worker implementing Tier 1 native font reuse + Tier 2 metric fallback under 512 MB RAM."""
    import pymupdf as fitz

    doc = fitz.open(str(in_pdf))
    try:
        if doc.is_encrypted and not doc.authenticate(""):
            raise HTTPException(status_code=422, detail="This PDF is password-protected.")

        edits_by_page: Dict[int, List[Dict[str, Any]]] = {}
        for edit in edits_list:
            p = int(edit.get("page", 0))
            if p < 0 or p >= len(doc):
                raise HTTPException(status_code=422, detail=f"Invalid page index {p}. PDF has {len(doc)} pages.")
            edits_by_page.setdefault(p, []).append(edit)

        for page_idx, page_edits in edits_by_page.items():
            page = doc[page_idx]
            registered_fonts: set[str] = set()
            prepared_replacements: List[Dict[str, Any]] = []

            has_replacements = any(
                not (bool(e.get("is_new", False)) and e.get("op") != "replace_paragraph")
                for e in page_edits
            )

            text_dict: Dict[str, Any] = {}
            traces: List[Dict[str, Any]] = []
            content_bytes = b""
            stream_events: List[Dict[str, Any]] = []
            page_font_infos: Dict[str, _PageFontInfo] = {}

            if has_replacements:
                text_dict = page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE)
                traces = page.get_texttrace()
                content_bytes = page.read_contents() or b""
                stream_events = _extract_stream_states(fitz, doc, page, content_bytes)
                del content_bytes
                page_font_infos = _build_page_font_infos(fitz, doc, page_idx, traces)

            try:
                for edit in page_edits:
                    is_new = bool(edit.get("is_new", False)) and edit.get("op") != "replace_paragraph"
                    if is_new:
                        continue

                    orig_bbox = edit.get("bbox") or edit.get("orig_bbox")
                    if not orig_bbox or len(orig_bbox) != 4:
                        raise HTTPException(status_code=422, detail=f"Invalid bbox for edit on page {page_idx}.")

                    x0, y0, x1, y1 = [float(v) for v in orig_bbox]
                    new_text = str(edit.get("new_text") if "new_text" in edit else edit.get("text", ""))
                    orig_style = _extract_target_span_style(fitz, [x0, y0, x1, y1], text_dict, traces)
                    orig_spans = _extract_ordered_spans_in_bbox(fitz, [x0, y0, x1, y1], text_dict, traces, stream_events)

                    # Determine whether caller explicitly modified styling vs text-only edit
                    has_style_flag = "style_modified" in edit
                    if has_style_flag:
                        style_modified = bool(edit["style_modified"])
                    else:
                        has_bold_key = "bold" in edit or "is_bold" in edit
                        has_italic_key = "italic" in edit or "is_italic" in edit
                        has_font_key = "font_family" in edit or "font" in edit
                        has_color_key = "color" in edit
                        style_modified = False
                        if has_font_key and orig_style["stripped_font"]:
                            req_fam = _normalize_font_family(str(edit.get("font_family") or edit.get("font")))
                            orig_fam = _normalize_font_family(orig_style["stripped_font"])
                            if orig_style["flags"] & 8:
                                orig_fam = "mono"
                            elif orig_style["flags"] & 4:
                                orig_fam = "serif"
                            if req_fam != orig_fam:
                                style_modified = True
                        if has_bold_key:
                            rb = bool(edit.get("bold") if "bold" in edit else edit.get("is_bold"))
                            if rb != bool(orig_style["flags"] & 16):
                                style_modified = True
                        if has_italic_key:
                            ri = bool(edit.get("italic") if "italic" in edit else edit.get("is_italic"))
                            if ri != bool(orig_style["flags"] & 2):
                                style_modified = True
                        if has_color_key and orig_style["orig_hex"]:
                            if str(edit["color"]).lower() != orig_style["orig_hex"].lower():
                                style_modified = True

                    # Compute baseline line spacing
                    line_height = float(edit.get("line_height") or 0.0)
                    if line_height <= 0.0:
                        distinct_ys: List[float] = []
                        for sp in orig_spans:
                            if sp["origin"] and (not distinct_ys or abs(sp["origin"][1] - distinct_ys[-1]) > 2.0):
                                distinct_ys.append(sp["origin"][1])
                        if len(distinct_ys) >= 2 and (orig_style["orig_size"] or 11.0) > 0:
                            deltas = [distinct_ys[i + 1] - distinct_ys[i] for i in range(len(distinct_ys) - 1) if distinct_ys[i + 1] > distinct_ys[i]]
                            if deltas:
                                line_height = max(1.0, min(2.0, statistics.median(deltas) / (orig_style["orig_size"] or 11.0)))
                        if line_height <= 0.0:
                            line_height = 1.25

                    # Build styled segments preserving mixed inline spans when style_modified is False
                    if orig_spans and not style_modified and new_text.strip():
                        aligned_segments = _align_text_to_orig_spans(orig_spans, new_text)
                    else:
                        stripped_font = orig_style["stripped_font"]
                        orig_flags = orig_style["flags"]
                        orig_family = _normalize_font_family(stripped_font)
                        if orig_flags & 8:
                            orig_family = "mono"
                        elif orig_flags & 4:
                            orig_family = "serif"

                        req_family_raw = edit.get("font_family") or edit.get("font")
                        req_fam_norm = _normalize_font_family(str(req_family_raw)) if req_family_raw else orig_family
                        has_bold_key = "bold" in edit or "is_bold" in edit
                        has_italic_key = "italic" in edit or "is_italic" in edit
                        req_bold = bool(edit.get("bold") if "bold" in edit else edit.get("is_bold")) if has_bold_key else bool(orig_flags & 16)
                        req_italic = bool(edit.get("italic") if "italic" in edit else edit.get("is_italic")) if has_italic_key else bool(orig_flags & 2)

                        eff_flags = orig_flags
                        if has_bold_key:
                            eff_flags = (eff_flags | 16) if req_bold else (eff_flags & ~16)
                        if has_italic_key:
                            eff_flags = (eff_flags | 2) if req_italic else (eff_flags & ~2)
                        if req_fam_norm == "mono":
                            eff_flags = (eff_flags | 8) & ~4
                        elif req_fam_norm == "serif":
                            eff_flags = (eff_flags | 4) & ~8
                        elif req_fam_norm == "sans":
                            eff_flags = eff_flags & ~12

                        req_size_raw = edit.get("font_size") or edit.get("fontsize") or edit.get("size")
                        if req_size_raw is not None:
                            req_size = float(req_size_raw)
                            if orig_style["orig_size"] is not None and abs(req_size - orig_style["orig_size"]) <= 0.05:
                                fsize = orig_style["orig_size"]
                            else:
                                fsize = req_size
                        else:
                            fsize = orig_style["orig_size"] or 11.0

                        req_color_raw = edit.get("color")
                        if req_color_raw and orig_style["orig_rgb"] is not None and orig_style["orig_hex"] and str(req_color_raw).lower() == orig_style["orig_hex"].lower():
                            fcolor = orig_style["orig_rgb"]
                        elif req_color_raw:
                            fcolor = parse_color(req_color_raw)
                        elif orig_style["orig_rgb"] is not None:
                            fcolor = orig_style["orig_rgb"]
                        else:
                            fcolor = (0.0, 0.0, 0.0)

                        opacity = float(edit.get("opacity")) if edit.get("opacity") is not None else orig_style["opacity"]
                        opacity = max(0.0, min(1.0, opacity))
                        ev = _match_stream_state(stream_events, orig_style["origin"], fsize)

                        aligned_segments = [(
                            new_text,
                            {
                                "text": new_text,
                                "orig_text": orig_spans[0]["orig_text"] if orig_spans else "",
                                "stripped_font": "" if style_modified else stripped_font,
                                "flags": eff_flags,
                                "size": fsize,
                                "rgb": fcolor,
                                "opacity": opacity,
                                "trace_type": orig_style["trace_type"],
                                "linewidth": orig_style["linewidth"],
                                "origin": orig_style["origin"],
                                "span_width": orig_spans[0]["span_width"] if orig_spans else (x1 - x0),
                                "font_res": "" if style_modified else (ev["font_res"] if ev else ""),
                                "Tz": ev["Tz"] if ev else 100.0,
                                "Tc": ev["Tc"] if ev else 0.0,
                                "Tw": ev["Tw"] if ev else 0.0,
                                "Tr": ev["Tr"] if ev else orig_style["trace_type"],
                                "w": ev["w"] if ev else 1.0,
                                "gs_name": ev["gs_name"] if ev else "",
                                "family_hint": req_fam_norm if style_modified else None,
                                "req_bold": req_bold,
                                "req_italic": req_italic,
                            },
                        )]

                    is_paragraph_op = edit.get("op") == "replace_paragraph" or "\n" in new_text
                    dom_size = (aligned_segments[0][1]["size"] if aligned_segments else (orig_style["orig_size"] or 11.0))
                    box_w = max(20.0, x1 - x0)
                    if not is_paragraph_op and new_text.strip():
                        # Single-line legacy span edits can extend rightward cleanly
                        approx_w = len(new_text) * dom_size * 0.6 + 8.0
                        box_w = max(box_w, approx_w)

                    if new_text.strip():
                        est_lines = max(1, new_text.count("\n") + 1)
                        est_h = max(dom_size * line_height + 2.0, est_lines * dom_size * line_height + 6.0)
                        expanded_y1 = min(float(page.rect.y1), max(y1 + 2.0, y0 + est_h))
                    else:
                        expanded_y1 = y1

                    # Lossless redaction: fill=None preserves vector gradients/shading, and
                    # graphics=PDF_REDACT_LINE_ART_NONE keeps nearby lines/borders intact.
                    use_fill = parse_color(edit["bg_color"]) if edit.get("opaque_fill") and edit.get("bg_color") else None
                    redact_rect = fitz.Rect(x0, y0, min(float(page.rect.x1), x0 + box_w), expanded_y1)
                    page.add_redact_annot(redact_rect, fill=use_fill)

                    prepared_replacements.append({
                        "rect": redact_rect,
                        "orig_bbox": [x0, y0, x1, y1],
                        "new_text": new_text,
                        "segments": aligned_segments,
                        "style_modified": style_modified,
                        "is_paragraph_op": is_paragraph_op,
                        "line_height": line_height,
                        "origin": orig_style["origin"],
                    })
            finally:
                del traces
                del text_dict
                del stream_events

            if prepared_replacements:
                page.apply_redactions(
                    images=fitz.PDF_REDACT_IMAGE_NONE,
                    graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                )

            # Step 2: Reinsert text via Tier 1 (native embedded font + stream) or Tier 2 (metric-matched .ttf)
            tier1_chunks: List[str] = []
            inv_tmatrix = ~page.transformation_matrix
            reattached_fonts: set[str] = set()
            created_gs: Dict[str, str] = {}

            def _ensure_gs(opacity_val: float, gs_hint: str) -> str:
                if opacity_val >= 0.999:
                    return ""
                key = f"{opacity_val:.3f}"
                if key in created_gs:
                    return created_gs[key]
                gs_name = gs_hint if gs_hint and not gs_hint.startswith("GS_edit") else f"GS_doom_{len(created_gs)}"
                # Always ensure valid ExtGState on page resources after redaction
                doc.xref_set_key(
                    page.xref,
                    f"Resources/ExtGState/{gs_name}",
                    f"<< /Type /ExtGState /ca {opacity_val:.4f} /CA {opacity_val:.4f} >>",
                )
                created_gs[key] = gs_name
                return gs_name

            for rep in prepared_replacements:
                if not rep["new_text"] or not rep["new_text"].strip():
                    continue

                x0, y0, x1, _ = rep["orig_bbox"]
                box_w = max(20.0, x1 - x0)
                line_height = rep["line_height"]
                first_origin = rep["origin"]
                style_modified = rep["style_modified"]
                is_paragraph_op = rep["is_paragraph_op"]

                # Resolve renderer for each aligned segment (Tier 1 vs Tier 2)
                resolved_segs: List[Dict[str, Any]] = []
                for seg_text, st in rep["segments"]:
                    if not seg_text:
                        continue
                    f_res = st.get("font_res") or ""
                    f_info = page_font_infos.get(f_res) if (f_res and not style_modified) else None
                    can_tier1 = bool(f_info and f_info.can_encode(seg_text) and page.rotation == 0)

                    fsize = float(st["size"])
                    rgb = st["rgb"]
                    opacity = float(st.get("opacity", 1.0))
                    tz = float(st.get("Tz", 100.0))
                    tc = float(st.get("Tc", 0.0))
                    trace_type = int(st.get("trace_type", 0))
                    lw = st.get("linewidth")

                    if can_tier1 and f_info is not None:
                        resolved_segs.append({
                            "tier": 1,
                            "text": seg_text,
                            "font_info": f_info,
                            "size": fsize,
                            "rgb": rgb,
                            "opacity": opacity,
                            "Tz": tz,
                            "Tc": tc,
                            "Tr": 2 if trace_type == 2 else int(st.get("Tr", 0)),
                            "w": float(lw) if lw is not None else float(st.get("w", 1.0)),
                            "gs_name": st.get("gs_name", ""),
                        })
                    else:
                        flags = int(st.get("flags", 0))
                        req_bold = st.get("req_bold") if "req_bold" in st else bool(flags & 16)
                        req_italic = st.get("req_italic") if "req_italic" in st else bool(flags & 2)
                        ttf_path, base14_name, _ = _resolve_system_font_file(
                            stripped_font=st.get("stripped_font", ""),
                            flags=flags,
                            is_bold=bool(req_bold),
                            is_italic=bool(req_italic),
                            family_hint=st.get("family_hint"),
                        )
                        # Metric-matched horizontal scale when substituting fallback font
                        metric_scale = 1.0
                        orig_txt = st.get("orig_text", "")
                        orig_w = float(st.get("span_width", 0.0))
                        if not style_modified and orig_txt.strip() and orig_w > 2.0:
                            m_font = fitz.Font(fontfile=ttf_path) if ttf_path else fitz.Font(fontname=base14_name)
                            try:
                                fb_w = m_font.text_length(orig_txt, fontsize=fsize)
                                if fb_w > 2.0:
                                    metric_scale = max(0.90, min(1.08, orig_w / fb_w))
                            finally:
                                del m_font

                        render_mode = 2 if (trace_type == 2 and bool(req_bold)) else 0
                        border_w = max(0.01, (float(lw) / max(1.0, fsize)) if lw else 0.03) if render_mode == 2 else 0.05

                        resolved_segs.append({
                            "tier": 2,
                            "text": seg_text,
                            "ttf_path": ttf_path,
                            "base14_name": base14_name,
                            "size": fsize,
                            "rgb": rgb,
                            "opacity": opacity,
                            "render_mode": render_mode,
                            "border_width": border_w,
                            "metric_scale": metric_scale,
                        })

                # Build positioned lines preserving exact baseline on line 0 and inline segments
                start_x = first_origin[0] if first_origin else x0
                first_size = resolved_segs[0]["size"] if resolved_segs else 11.0
                start_y = first_origin[1] if first_origin else (y0 + first_size * 0.85)
                line_step = first_size * line_height

                def _measure_seg_width(seg_cfg: Dict[str, Any], s_txt: str) -> float:
                    if seg_cfg["tier"] == 1:
                        return seg_cfg["font_info"].text_width(s_txt, seg_cfg["size"], seg_cfg["Tz"], seg_cfg["Tc"])
                    m_f = fitz.Font(fontfile=seg_cfg["ttf_path"]) if seg_cfg["ttf_path"] else fitz.Font(fontname=seg_cfg["base14_name"])
                    try:
                        return m_f.text_length(s_txt, fontsize=seg_cfg["size"]) * seg_cfg["metric_scale"]
                    finally:
                        del m_f

                # Tokenize into lines -> list of (seg_cfg, text_piece)
                lines_out: List[List[tuple[Dict[str, Any], str]]] = [[]]
                cur_line_w = 0.0

                for seg_cfg in resolved_segs:
                    raw_lines = seg_cfg["text"].split("\n")
                    for nl_idx, raw_line in enumerate(raw_lines):
                        if nl_idx > 0:
                            lines_out.append([])
                            cur_line_w = 0.0
                        if not raw_line:
                            continue

                        if not is_paragraph_op:
                            lines_out[-1].append((seg_cfg, raw_line))
                            cur_line_w += _measure_seg_width(seg_cfg, raw_line)
                            continue

                        # Word-wrap preserving trailing/leading spaces cleanly
                        tokens = re.findall(r"\S+\s*|\s+", raw_line)
                        for tok in tokens:
                            tok_w = _measure_seg_width(seg_cfg, tok)
                            if cur_line_w > 0 and (cur_line_w + tok_w) > box_w and tok.strip():
                                lines_out.append([])
                                cur_line_w = 0.0
                                tok = tok.lstrip()
                                tok_w = _measure_seg_width(seg_cfg, tok)
                            if lines_out[-1] and lines_out[-1][-1][0] is seg_cfg:
                                prev_c, prev_t = lines_out[-1][-1]
                                lines_out[-1][-1] = (prev_c, prev_t + tok)
                            else:
                                lines_out[-1].append((seg_cfg, tok))
                            cur_line_w += tok_w

                # Emit each line's styled runs at exact coordinates
                for l_idx, line_runs in enumerate(lines_out):
                    cur_x = start_x
                    cur_y = start_y + l_idx * line_step
                    for seg_cfg, run_txt in line_runs:
                        if not run_txt:
                            continue
                        run_w = _measure_seg_width(seg_cfg, run_txt)
                        if seg_cfg["tier"] == 1:
                            f_info = seg_cfg["font_info"]
                            if f_info.res_name not in reattached_fonts:
                                doc.xref_set_key(page.xref, f"Resources/Font/{f_info.res_name}", f"{f_info.xref} 0 R")
                                reattached_fonts.add(f_info.res_name)

                            gs_n = _ensure_gs(seg_cfg["opacity"], seg_cfg.get("gs_name", ""))
                            gs_op = f"/{gs_n} gs\n" if gs_n else ""
                            pdf_pt = fitz.Point(cur_x, cur_y) * inv_tmatrix
                            r, g, b = seg_cfg["rgb"]
                            hex_payload = f_info.encode_tj_hex(run_txt)
                            tz_val = seg_cfg["Tz"]
                            tc_val = seg_cfg["Tc"]
                            tr_val = seg_cfg["Tr"]
                            w_val = seg_cfg["w"]
                            extra_tr = f"{tr_val} Tr {w_val:.3f} w\n" if tr_val != 0 else ""
                            tier1_chunks.append(
                                f"q\n{gs_op}BT\n"
                                f"1 0 0 1 {pdf_pt.x:.4f} {pdf_pt.y:.4f} Tm\n"
                                f"/{f_info.res_name} {seg_cfg['size']:.4f} Tf\n"
                                f"{tz_val:.3f} Tz {tc_val:.4f} Tc\n"
                                f"{extra_tr}"
                                f"{r:.4f} {g:.4f} {b:.4f} rg {r:.4f} {g:.4f} {b:.4f} RG\n"
                                f"[<{hex_payload}>]TJ\nET\nQ\n"
                            )
                        else:
                            ttf_path = seg_cfg["ttf_path"]
                            base14_name = seg_cfg["base14_name"]
                            font_name = base14_name
                            if ttf_path:
                                needs_cid = any(ord(ch) > 255 for ch in run_txt)
                                cand = f"doom_{re.sub(r'[^a-z0-9_]', '_', Path(ttf_path).stem.lower())}_{'u' if needs_cid else 's'}"
                                try:
                                    if cand not in registered_fonts:
                                        page.insert_font(fontname=cand, fontfile=ttf_path, set_simple=not needs_cid)
                                        registered_fonts.add(cand)
                                    font_name = cand
                                except Exception:
                                    font_name = base14_name

                            rgb = seg_cfg["rgb"]
                            opacity = seg_cfg["opacity"]
                            m_scale = seg_cfg["metric_scale"]
                            morph_arg = (
                                (fitz.Point(cur_x, cur_y), fitz.Matrix(m_scale, 1.0))
                                if abs(m_scale - 1.0) > 0.005
                                else None
                            )
                            page.insert_text(
                                (cur_x, cur_y),
                                run_txt,
                                fontname=font_name,
                                fontsize=seg_cfg["size"],
                                color=rgb,
                                fill=rgb,
                                fill_opacity=opacity,
                                stroke_opacity=opacity,
                                render_mode=seg_cfg["render_mode"],
                                border_width=seg_cfg["border_width"],
                                morph=morph_arg,
                            )
                        cur_x += run_w

            # Safeguard 2: Wrap existing page contents in q ... Q before appending Tier 1 raw streams
            if tier1_chunks:
                page.wrap_contents()
                combined_stream = ("\n" + "".join(tier1_chunks)).encode("ascii")
                _append_page_content_stream(doc, page.xref, combined_stream)
                del combined_stream
            del tier1_chunks
            del page_font_infos

            for edit in page_edits:
                is_new = bool(edit.get("is_new", False)) and edit.get("op") != "replace_paragraph"
                if not is_new:
                    continue
                new_text = str(edit.get("new_text") if "new_text" in edit else edit.get("text", ""))
                if not new_text:
                    continue
                font_size = float(edit.get("font_size") or edit.get("fontsize") or edit.get("size") or 11)
                color = parse_color(edit.get("color", "#000000"))
                raw_opacity = edit.get("opacity")
                opacity = max(0.0, min(1.0, float(1.0 if raw_opacity is None else raw_opacity)))
                raw_x = edit.get("x")
                raw_y = edit.get("y")
                x = float(50 if raw_x is None else raw_x)
                y = float(100 if raw_y is None else raw_y)
                req_bold = bool(edit.get("bold") if "bold" in edit else edit.get("is_bold"))
                req_italic = bool(edit.get("italic") if "italic" in edit else edit.get("is_italic"))
                req_family_raw = str(edit.get("font_family") or edit.get("font") or "sans")
                ttf_path, base14_name, _ = _resolve_system_font_file(
                    stripped_font=req_family_raw,
                    flags=0,
                    is_bold=req_bold,
                    is_italic=req_italic,
                    family_hint=_normalize_font_family(req_family_raw),
                )
                font_name = base14_name
                if ttf_path:
                    needs_cid = any(ord(ch) > 255 for ch in new_text)
                    candidate_name = f"doom_{re.sub(r'[^a-z0-9_]', '_', Path(ttf_path).stem.lower())}_{'u' if needs_cid else 's'}"
                    try:
                        if candidate_name not in registered_fonts:
                            page.insert_font(
                                fontname=candidate_name,
                                fontfile=ttf_path,
                                set_simple=not needs_cid,
                            )
                            registered_fonts.add(candidate_name)
                        font_name = candidate_name
                    except Exception:
                        font_name = base14_name

                page.insert_text(
                    (x, y),
                    new_text,
                    fontname=font_name,
                    fontsize=font_size,
                    color=color,
                    fill=color,
                    fill_opacity=opacity,
                    stroke_opacity=opacity,
                )

        doc.save(str(out_pdf), garbage=3, deflate=True)
    finally:
        doc.close()
        fitz.TOOLS.store_shrink(100)
        gc.collect()


@app.post("/api/pdf-edit")
@app.post("/api/apply-pdf-edits")
async def apply_pdf_edits(
    background_tasks: BackgroundTasks,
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
    except Exception:
        logger.warning("Rejected invalid edits JSON payload")
        raise HTTPException(status_code=422, detail="Invalid edits JSON payload. Expected a JSON array.")

    await acquire_semaphore_slot()
    job_dir = make_job_dir()

    try:
        in_pdf = job_dir / "input.pdf"
        out_pdf = job_dir / "output.pdf"
        await write_limited_upload(file, in_pdf, expected_magic="pdf")

        await asyncio.to_thread(_run_apply_edits, in_pdf, out_pdf, edits_list)

        if not out_pdf.exists() or out_pdf.stat().st_size == 0:
            raise HTTPException(status_code=500, detail="Edited PDF generation failed.")

        # Delete input file immediately before streaming output
        try:
            in_pdf.unlink(missing_ok=True)
        except Exception:
            pass

        stem = Path(file.filename or "document").stem
        response = FileResponse(
            path=str(out_pdf),
            media_type="application/pdf",
            filename=f"DOOM_PDF_{stem}_edited.pdf",
            background=background_tasks,
        )
        background_tasks.add_task(cleanup, job_dir)
        return response

    except HTTPException:
        cleanup(job_dir)
        raise
    except Exception:
        logger.exception("Applying PDF edits failed")
        cleanup(job_dir)
        raise HTTPException(status_code=500, detail="Applying PDF edits failed.")
    finally:
        semaphore.release()
        gc.collect()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="0.0.0.0", port=7860, reload=True)
