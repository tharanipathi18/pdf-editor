"""
Document conversion and async job status/download routes:
  - POST /api/word-to-pdf
  - POST /api/ppt-to-pdf
  - POST /api/pdf-to-word
  - GET  /api/jobs/{job_id}
  - GET  /api/jobs/{job_id}/download
"""

import asyncio
import gc
import logging
from pathlib import Path
import time
from typing import Any, Dict, List, Optional
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse

import config
from jobs import (
    JOBS,
    JOBS_LOCK,
    _cleanup_job_entry,
    _get_conversion_executor,
    _prune_expired_jobs_locked,
    cleanup,
    make_job_dir,
    release_conversion_slot,
    try_reserve_conversion_slot,
)
import process_utils
from rate_limit import enforce_rate_limit
from security import (
    _sanitize_download_filename,
    read_limited_upload,
    require_api_key,
    validate_magic_bytes,
    write_limited_upload,
)

logger = logging.getLogger("doompdf")
router = APIRouter()


def _convert_office_sync(soffice_path: str, job_dir: Path, in_path: Path) -> Path:
    """Run headless LibreOffice conversion synchronously with immediate input purge & RAM recycling."""
    gc.collect()
    input_size = in_path.stat().st_size if in_path.exists() else 0
    try:
        out_pdf_path = process_utils._run_soffice_convert(soffice_path, job_dir, in_path)
        try:
            in_path.unlink(missing_ok=True)
        except Exception:
            pass
        return out_pdf_path
    finally:
        if input_size > config.LARGE_DOCX_RECYCLE_BYTES:
            process_utils._recycle_soffice_listener()
        gc.collect()


def _word_to_pdf_job(job_id: str, soffice_path: str, job_dir: Path, in_path: Path) -> None:
    """Background worker for Word -> PDF jobs on bounded conversion executor."""
    try:
        out_pdf_path = _convert_office_sync(soffice_path, job_dir, in_path)
        orphaned_job = False
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "done"
                JOBS[job_id]["output_path"] = out_pdf_path
                JOBS[job_id]["finished_at"] = time.time()
            else:
                orphaned_job = True
        if orphaned_job:
            cleanup(job_dir)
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
    finally:
        release_conversion_slot()
        gc.collect()


@router.post("/api/word-to-pdf", status_code=202, dependencies=[Depends(require_api_key)])
async def convert_word_to_pdf(
    request: Request,
    file: UploadFile = File(...),
):
    enforce_rate_limit(request, "conversion")

    lower_filename = (file.filename or "").lower()
    if not (lower_filename.endswith(".docx") or lower_filename.endswith(".doc")):
        raise HTTPException(status_code=415, detail="Expected a Word document (.docx or .doc).")

    content = await read_limited_upload(file)
    validate_magic_bytes(content, "docx" if lower_filename.endswith(".docx") else "doc")

    soffice_path = process_utils._find_soffice_path()
    if not soffice_path and not process_utils._is_uno_listener_ready():
        raise HTTPException(
            status_code=501,
            detail="LibreOffice is not installed on this server. Deploy with Docker to enable Word -> PDF."
        )

    if not try_reserve_conversion_slot():
        raise HTTPException(
            status_code=503,
            detail="Conversion queue is full. Please retry shortly.",
            headers={"Retry-After": "15"},
        )

    job_id = uuid.uuid4().hex
    job_dir = make_job_dir(job_id)
    submitted = False

    try:
        input_filename = "input.docx" if lower_filename.endswith(".docx") else "input.doc"
        in_path = job_dir / input_filename
        in_path.write_bytes(content)
        del content

        download_filename = _sanitize_download_filename(
            file.filename,
            default_stem="document",
            ext=".pdf",
            prefix="DOOM_PDF_",
        )
        with JOBS_LOCK:
            JOBS[job_id] = {
                "job_id": job_id,
                "status": "processing",
                "error": None,
                "job_dir": job_dir,
                "output_path": None,
                "download_filename": download_filename,
                "media_type": "application/pdf",
                "created_at": time.time(),
                "finished_at": None,
            }

        _get_conversion_executor().submit(
            _word_to_pdf_job,
            job_id,
            soffice_path or "soffice",
            job_dir,
            in_path,
        )
        submitted = True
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
    finally:
        if not submitted:
            release_conversion_slot()


# ---------------------------------------------------------------------------
# Route 1b: PowerPoint to PDF (LibreOffice Impress Headless / UNO)
# ---------------------------------------------------------------------------

@router.post("/api/ppt-to-pdf", dependencies=[Depends(require_api_key)])
async def convert_ppt_to_pdf(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    """Convert .ppt or .pptx presentation to PDF via LibreOffice Impress headless."""
    enforce_rate_limit(request, "conversion")

    lower_filename = (file.filename or "").lower()
    if not (lower_filename.endswith(".pptx") or lower_filename.endswith(".ppt")):
        raise HTTPException(status_code=415, detail="Expected a PowerPoint presentation (.ppt or .pptx).")

    soffice_path = process_utils._find_soffice_path()
    if not soffice_path and not process_utils._is_uno_listener_ready():
        raise HTTPException(
            status_code=501,
            detail="LibreOffice Impress is not installed on this server. Deploy with Docker to enable PPT -> PDF.",
        )

    if not try_reserve_conversion_slot():
        raise HTTPException(
            status_code=503,
            detail="Conversion queue is full. Please retry shortly.",
            headers={"Retry-After": "15"},
        )

    job_dir = make_job_dir()

    try:
        is_pptx = lower_filename.endswith(".pptx")
        in_path = job_dir / ("input.pptx" if is_pptx else "input.ppt")
        await write_limited_upload(file, in_path, expected_magic="pptx" if is_pptx else "ppt")

        loop = asyncio.get_running_loop()
        out_pdf = await loop.run_in_executor(
            _get_conversion_executor(),
            _convert_office_sync,
            soffice_path or "soffice",
            job_dir,
            in_path,
        )

        if not out_pdf.exists() or out_pdf.stat().st_size == 0:
            raise HTTPException(status_code=500, detail="PowerPoint to PDF conversion generated an empty file.")

        download_filename = _sanitize_download_filename(
            file.filename,
            default_stem="presentation",
            ext=".pdf",
            prefix="DOOM_PDF_",
        )
        background_tasks.add_task(cleanup, job_dir)
        return FileResponse(
            path=str(out_pdf),
            media_type="application/pdf",
            filename=download_filename,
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
        release_conversion_slot()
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
    if total_pages > config.MAX_PAGES_PDF_TO_WORD:
        raise RuntimeError("PDF exceeds maximum supported page count.")

    logger.info(
        "pdf2docx started: pages=%d chunk_size=%d mode=%s",
        total_pages,
        config.PDF_CHUNK_SIZE,
        normalized_mode,
    )
    docx_file = Document()
    converted_pages = 0

    for chunk_start in range(0, total_pages, config.PDF_CHUNK_SIZE):
        if time.monotonic() - t0 > config.CONVERSION_TIMEOUT_S:
            raise TimeoutError(f"PDF to Word conversion timed out after {config.CONVERSION_TIMEOUT_S} seconds.")

        chunk_end = min(chunk_start + config.PDF_CHUNK_SIZE, total_pages)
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
        orphaned_job = False
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "done"
                JOBS[job_id]["output_path"] = out_docx
                JOBS[job_id]["finished_at"] = time.time()
            else:
                orphaned_job = True
        if orphaned_job:
            cleanup(job_dir)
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
        release_conversion_slot()
        gc.collect()


@router.post("/api/pdf-to-word", status_code=202, dependencies=[Depends(require_api_key)])
async def convert_pdf_to_word(
    request: Request,
    file: UploadFile = File(...),
    mode: str = Form("text"),
):
    enforce_rate_limit(request, "conversion")

    lower_filename = (file.filename or "").lower()
    if not lower_filename.endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Expected a PDF document (.pdf).")

    content = await read_limited_upload(file)
    validate_magic_bytes(content, "pdf")

    # Validate encryption & page count before reserving a conversion queue slot
    import pymupdf as fitz

    try:
        with fitz.open(stream=content, filetype="pdf") as doc:
            if doc.is_encrypted and not doc.authenticate(""):
                raise HTTPException(
                    status_code=422,
                    detail="This PDF is password-protected. Please unlock it before converting."
                )
            total_pages = len(doc)
            if total_pages == 0:
                raise HTTPException(status_code=422, detail="PDF document contains no pages.")
            if total_pages > config.MAX_PAGES_PDF_TO_WORD:
                raise HTTPException(
                    status_code=422,
                    detail=f"PDF exceeds maximum {config.MAX_PAGES_PDF_TO_WORD} pages for Word conversion.",
                )
    except fitz.FileDataError:
        raise HTTPException(status_code=422, detail="Corrupted or invalid PDF structure.")

    if not try_reserve_conversion_slot():
        raise HTTPException(
            status_code=503,
            detail="Conversion queue is full. Please retry shortly.",
            headers={"Retry-After": "15"},
        )

    job_id = uuid.uuid4().hex
    job_dir = make_job_dir(job_id)
    submitted = False

    try:
        in_pdf = job_dir / "input.pdf"
        out_docx = job_dir / "output.docx"
        in_pdf.write_bytes(content)
        del content

        download_filename = _sanitize_download_filename(
            file.filename,
            default_stem="document",
            ext=".docx",
            prefix="DOOM_PDF_",
        )
        with JOBS_LOCK:
            JOBS[job_id] = {
                "job_id": job_id,
                "status": "processing",
                "error": None,
                "job_dir": job_dir,
                "output_path": None,
                "download_filename": download_filename,
                "media_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "created_at": time.time(),
                "finished_at": None,
            }

        _get_conversion_executor().submit(_pdf_to_word_job, job_id, job_dir, in_pdf, out_docx, mode)
        submitted = True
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
    finally:
        if not submitted:
            release_conversion_slot()


# ---------------------------------------------------------------------------
# Route 2b: Background Job Status & Download
# ---------------------------------------------------------------------------

@router.get("/api/jobs/{job_id}")
async def get_job_status(job_id: str):
    """Poll status of an async Word/PDF conversion job."""
    now = time.time()
    job_snapshot: Optional[Dict[str, Any]] = None
    with JOBS_LOCK:
        expired_dirs = _prune_expired_jobs_locked(now)
        job = JOBS.get(job_id)
        if job:
            job_snapshot = {
                "job_id": job_id,
                "status": job["status"],
                "error": job.get("error"),
            }
    for d in expired_dirs:
        cleanup(d)
    if job_snapshot is None:
        raise HTTPException(status_code=404, detail="Job not found or expired.")
    return JSONResponse(job_snapshot)


@router.get("/api/jobs/{job_id}/download")
async def download_job_result(job_id: str, background_tasks: BackgroundTasks):
    """Stream completed conversion artifact and purge temp files immediately afterward."""
    now = time.time()
    job_found = False
    status = None
    error = None
    output_path = None
    job_dir = None
    download_filename = "DOOM_PDF_output"
    media_type = "application/octet-stream"
    with JOBS_LOCK:
        expired_dirs = _prune_expired_jobs_locked(now)
        job = JOBS.get(job_id)
        if job:
            job_found = True
            status = job["status"]
            error = job.get("error")
            output_path = job.get("output_path")
            job_dir = job.get("job_dir")
            download_filename = _sanitize_download_filename(
                job.get("download_filename"),
                default_stem="DOOM_PDF_output",
                ext=None,
            )
            media_type = job.get("media_type") or "application/octet-stream"
    for d in expired_dirs:
        cleanup(d)
    if not job_found:
        raise HTTPException(status_code=404, detail="Job not found or expired.")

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

