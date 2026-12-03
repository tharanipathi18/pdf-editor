"""
DOOM PDF — Dedicated Hybrid Conversion & Direct PDF Editing Engine
===================================================================
Production FastAPI server adhering to zero-retention architecture.

Features:
  - POST /api/word-to-pdf: Word (.docx/.doc) -> PDF via LibreOffice headless
  - POST /api/pdf-to-word: PDF -> Word (.docx) via pdf2docx
  - POST /api/inspect-pdf: High-res page previews (144 DPI base64 PNG) + text spans
  - POST /api/apply-pdf-edits: PyMuPDF redact-then-reinsert layout preserving text editor
  - GET  /health: Availability probe for client fallback & waking sleeping spaces
"""

import asyncio
import base64
import json
import logging
import os
import shutil
import socket
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("doompdf")

import pymupdf as fitz
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pdf2docx import Converter

MAX_UPLOAD = 50 * 1024 * 1024  # 50 MB
MAX_SEMAPHORE_WAIT_S = 30
MAX_PAGES_INSPECT = 100
LO_TEMPLATE_PROFILE = Path("/opt/lo_template_profile")
UNO_HOST = "127.0.0.1"
UNO_PORT = 2002
UNO_CONVERT_SCRIPT = Path(__file__).resolve().parent / "uno_convert.py"

semaphore = asyncio.Semaphore(1)

app = FastAPI(
    title="DOOM PDF Hybrid API",
    description="High-fidelity document conversion and editing engine with zero retention",
    version="2.0.0",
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
    """Use /dev/shm on Linux to avoid disk I/O, falling back to /tmp or %TEMP%."""
    if os.name == "nt":
        return Path(os.environ.get("TEMP", "C:\\temp"))
    shm = Path("/dev/shm")
    if shm.is_dir() and os.access(shm, os.W_OK):
        return shm
    return Path("/tmp")


def make_job_dir() -> Path:
    """Create isolated temp directory in /dev/shm/doompdf_<uuid4>/ (or /tmp fallback)."""
    job_id = uuid.uuid4().hex
    job_dir = get_temp_base() / f"doompdf_{job_id}"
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


# Background Janitor: purge doompdf_* dirs older than 3 minutes
async def janitor_task():
    while True:
        await asyncio.sleep(60)
        try:
            temp_base = get_temp_base()
            threshold = time.time() - 180  # 3 minutes
            for d in temp_base.glob("doompdf_*"):
                try:
                    if d.is_dir() and d.stat().st_mtime < threshold:
                        shutil.rmtree(d, ignore_errors=True)
                except Exception:
                    pass
        except Exception:
            pass


@app.on_event("startup")
async def on_startup():
    asyncio.create_task(janitor_task())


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
    """Client pre-flight check and HF Spaces wakeup probe."""
    soffice_path = shutil.which("soffice")
    uno_warm = _is_uno_listener_ready()
    if uno_warm:
        word_engine = "LibreOffice UNO Listener (warm)"
    elif soffice_path:
        word_engine = "LibreOffice Headless"
    else:
        word_engine = "LibreOffice binary not found"
    return JSONResponse({
        "status": "ok",
        "service": "DOOM PDF Precision Hybrid Engine",
        "version": "2.0.0",
        "engines": {
            "pdf_to_word": "pdf2docx layout engine",
            "word_to_pdf": word_engine,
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


def _try_uno_convert(in_path: Path, out_pdf: Path, timeout: int = 110) -> bool:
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
    """Synchronous worker executed via asyncio.to_thread."""
    out_pdf = job_dir / f"{in_path.stem}.pdf"
    if _try_uno_convert(in_path, out_pdf, timeout=110):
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

    # Process execution with 110s timeout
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
            stdout, stderr = proc.communicate(timeout=110)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            elapsed = time.monotonic() - t0
            logger.error("soffice timed out after %.2fs (limit=110s)", elapsed)
            raise TimeoutError("LibreOffice conversion timed out after 110 seconds.")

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


@app.post("/api/word-to-pdf")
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

    if not soffice_path:
        raise HTTPException(
            status_code=501,
            detail="LibreOffice is not installed on this server. Deploy with Docker to enable Word -> PDF."
        )

    await acquire_semaphore_slot()
    job_dir = make_job_dir()

    try:
        input_filename = "input.docx" if lower_filename.endswith(".docx") else "input.doc"
        in_path = job_dir / input_filename
        in_path.write_bytes(content)

        out_pdf_path = await asyncio.to_thread(_run_soffice_convert, soffice_path, job_dir, in_path)

        pdf_bytes = out_pdf_path.read_bytes()
        stem = Path(file.filename or "document").stem
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="DOOM_PDF_{stem}.pdf"'}
        )

    except TimeoutError as te:
        raise HTTPException(status_code=504, detail=str(te))
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Word to PDF conversion failed: {str(exc)}")
    finally:
        if job_dir and job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)
        semaphore.release()


# ---------------------------------------------------------------------------
# Route 2: PDF to Word (pdf2docx)
# ---------------------------------------------------------------------------

def _run_pdf2docx_convert(in_pdf: Path, out_docx: Path):
    """Synchronous worker executed via asyncio.to_thread."""
    cv = Converter(str(in_pdf))
    try:
        cv.convert(str(out_docx), start=0, end=None)
    finally:
        cv.close()


@app.post("/api/pdf-to-word")
async def convert_pdf_to_word(
    file: UploadFile = File(...)
):
    lower_filename = (file.filename or "").lower()
    if not lower_filename.endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Expected a PDF document (.pdf).")

    await acquire_semaphore_slot()
    job_dir = make_job_dir()

    try:
        content = await read_limited_upload(file)
        validate_magic_bytes(content, "pdf")

        in_pdf = job_dir / "input.pdf"
        out_docx = job_dir / "output.docx"
        in_pdf.write_bytes(content)

        # Check for password encryption via fitz
        try:
            with fitz.open(str(in_pdf)) as doc:
                if doc.is_encrypted and not doc.authenticate(""):
                    raise HTTPException(
                        status_code=422,
                        detail="This PDF is password-protected. Please unlock it before converting."
                    )
        except fitz.FileDataError:
            raise HTTPException(status_code=422, detail="Corrupted or invalid PDF structure.")

        await asyncio.to_thread(_run_pdf2docx_convert, in_pdf, out_docx)

        if not out_docx.exists() or out_docx.stat().st_size == 0:
            raise HTTPException(status_code=500, detail="Conversion generated an empty Word document.")

        docx_bytes = out_docx.read_bytes()
        stem = Path(file.filename or "document").stem
        return Response(
            content=docx_bytes,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={"Content-Disposition": f'attachment; filename="DOOM_PDF_{stem}.docx"'}
        )

    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"PDF to Word conversion failed: {str(exc)}")
    finally:
        if job_dir and job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)
        semaphore.release()


# ---------------------------------------------------------------------------
# Route 3a: Inspect PDF (PyMuPDF - 144 DPI previews + text spans)
# ---------------------------------------------------------------------------

def _run_inspect_pdf(in_pdf: Path) -> List[Dict[str, Any]]:
    """Synchronous worker executed via asyncio.to_thread."""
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
# Route 3b: Apply PDF Edits (PyMuPDF Redact-then-Reinsert)
# ---------------------------------------------------------------------------

def _run_apply_edits(in_pdf: Path, out_pdf: Path, edits_list: List[Dict[str, Any]]):
    """Synchronous worker executed via asyncio.to_thread."""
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

            # Step 1: Apply ALL redactions on this page FIRST
            for edit in page_edits:
                if edit.get("is_new"):
                    continue

                orig_bbox = edit.get("orig_bbox") or edit.get("bbox")
                if not orig_bbox or len(orig_bbox) != 4:
                    raise HTTPException(status_code=422, detail=f"Invalid orig_bbox for edit on page {page_idx}.")

                rect = fitz.Rect(orig_bbox)
                bg_color = parse_color(edit.get("bg_color", "#FFFFFF"))
                page.add_redact_annot(rect, fill=bg_color)

            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)

            # Step 2: Insert text back cleanly
            for edit in page_edits:
                is_new = edit.get("is_new", False)
                new_text = str(edit.get("new_text", ""))
                if not new_text:
                    continue

                fontsize = float(edit.get("fontsize") or edit.get("size") or 11)
                color = parse_color(edit.get("color", "#000000"))

                if is_new:
                    x = float(edit.get("x", 50))
                    y = float(edit.get("y", 100))
                    font = edit.get("font", "helv")
                    page.insert_text((x, y), new_text, fontname=font, fontsize=fontsize, color=color)
                else:
                    orig_bbox = edit.get("orig_bbox") or edit.get("bbox")
                    rect = fitz.Rect(orig_bbox)
                    font_name = map_to_standard_font(
                        edit.get("font", "helv"),
                        bool(edit.get("is_bold")),
                        bool(edit.get("is_italic"))
                    )

                    # Use insert_textbox which shrinks or fits into the bounding rectangle
                    # If text overflows original rect, widen rect slightly to fit
                    text_len = len(new_text)
                    approx_width = text_len * fontsize * 0.55
                    target_rect = fitz.Rect(
                        rect.x0,
                        rect.y0,
                        max(rect.x1, rect.x0 + approx_width),
                        rect.y1 + 4
                    )

                    rc = page.insert_textbox(
                        target_rect,
                        new_text,
                        fontname=font_name,
                        fontsize=fontsize,
                        color=color,
                        align=0
                    )
                    # If textbox overflowed, insert with adjusted font size
                    if rc < 0:
                        scaled_size = max(6.0, fontsize * 0.8)
                        page.insert_textbox(
                            target_rect,
                            new_text,
                            fontname=font_name,
                            fontsize=scaled_size,
                            color=color,
                            align=0
                        )

        doc.save(str(out_pdf), garbage=3, deflate=True)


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
