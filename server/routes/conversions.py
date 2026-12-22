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
import json
import logging
import os
from pathlib import Path
import re
import shutil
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
# Route 2: PDF to Word (Single-Converter pdf2docx, OCR & Font Tracking)
# ---------------------------------------------------------------------------
# Modes:
#   - "text":   Editable text flow, tables, and lists with balanced image resolution
#               (clip_image_res_ratio=2.0). Best for reports, resumes, and text docs.
#   - "visual": Higher layout fidelity and full-resolution images
#               (clip_image_res_ratio=4.0, min_section_height=10.0,
#               connected_border_tolerance=0.5). Best for diagrams and image-heavy docs.

_SUBSET_PREFIX_RE = re.compile(r"^[A-Z]{6}\+")

WORD_SAFE_FONTS = {
    "arial",
    "calibri",
    "cambria",
    "consolas",
    "courier new",
    "garamond",
    "georgia",
    "nirmala ui",
    "palatino linotype",
    "symbol",
    "tahoma",
    "times new roman",
    "verdana",
}

_FONT_SUBSTITUTION_RULES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("noto sans tamil", "lohit tamil", "latha", "nirmala", "tamil"), "Nirmala UI"),
    (("noto sans devanagari", "mangal", "lohit devanagari", "devanagari"), "Nirmala UI"),
    (("carlito", "calibri"), "Calibri"),
    (("caladea", "cambria"), "Cambria"),
    (("georgia",), "Georgia"),
    (("palatino", "book antiqua"), "Palatino Linotype"),
    (("garamond",), "Garamond"),
    (("verdana",), "Verdana"),
    (("tahoma",), "Tahoma"),
    (("consolas",), "Consolas"),
    (("courier", "cour", "cobo", "coit", "cobi", "liberation mono", "dejavu sans mono", "nimbus mono", "mono"), "Courier New"),
    (("times", "tiro", "tibo", "tiit", "tibi", "liberation serif", "dejavu serif", "nimbus roman", "serif"), "Times New Roman"),
    (("symbol", "opensymbol"), "Symbol"),
    (("helvetica", "helv", "hebo", "heit", "hebi", "liberation sans", "dejavu sans", "nimbus sans", "arial", "noto sans"), "Arial"),
)


class PdfPageConversionError(RuntimeError):
    """Raised when one or more PDF pages fail to convert and partial results are disabled."""

    def __init__(self, failed_pages: List[int]) -> None:
        self.failed_pages = sorted(set(failed_pages))
        pages_str = ", ".join(str(p) for p in self.failed_pages)
        super().__init__(f"Failed to convert page(s): {pages_str}.")


def _detect_image_only_pages(pdf_path: Path) -> List[int]:
    """Return 1-indexed page numbers that contain images but little or no selectable text."""
    import pymupdf as fitz

    image_only: List[int] = []
    with fitz.open(str(pdf_path)) as doc:
        for idx, page in enumerate(doc):
            try:
                text_len = len((page.get_text("text") or "").strip())
                has_images = len(page.get_images(full=False)) > 0
            except Exception:
                continue
            if has_images and text_len < config.SCANNED_PAGE_MIN_CHARS:
                image_only.append(idx + 1)
    return image_only


def _try_ocr_pdf(
    in_pdf: Path,
    out_pdf: Path,
    languages: Optional[str] = None,
    timeout: Optional[int] = None,
) -> bool:
    """Run OCR on image-only PDF pages via ocrmypdf (preferred) or tesseract CLI if installed."""
    langs = languages or config.OCR_LANGUAGES
    effective_timeout = config.CONVERSION_TIMEOUT_S if timeout is None else timeout

    ocrmypdf_cmd = shutil.which("ocrmypdf")
    if ocrmypdf_cmd:
        cmd = [
            ocrmypdf_cmd,
            "--skip-text",
            "--language",
            langs,
            "--quiet",
            str(in_pdf),
            str(out_pdf),
        ]
        proc = None
        tracking: Dict[str, Any] = {}
        try:
            proc, tracking = process_utils._spawn_tracked_subprocess(
                cmd,
                env=dict(os.environ),
                label="ocrmypdf",
            )
            _, stderr = proc.communicate(timeout=effective_timeout)
            if proc.returncode == 0 and out_pdf.exists() and out_pdf.stat().st_size > 0:
                logger.info("ocrmypdf completed: languages=%s", langs)
                return True
            err_msg = (stderr or b"").decode("utf-8", errors="ignore").strip()
            logger.warning("ocrmypdf failed (code=%s): %s", proc.returncode, err_msg[:300])
        except Exception as exc:
            logger.warning("ocrmypdf failed or timed out: %s", exc)
            if proc is not None:
                process_utils._terminate_process_tree(
                    proc,
                    label="ocrmypdf",
                    pgid=tracking.pop("pgid", None),
                    sid=tracking.pop("sid", None),
                )
        finally:
            process_utils._close_process_tracking(tracking)

    tesseract_cmd = shutil.which("tesseract")
    if tesseract_cmd:
        import tempfile
        import pymupdf as fitz

        try:
            with tempfile.TemporaryDirectory(prefix="doompdf_tess_") as td:
                tmp_dir = Path(td)
                merged = fitz.open()
                try:
                    with fitz.open(str(in_pdf)) as src_doc:
                        for idx, page in enumerate(src_doc):
                            text_len = len((page.get_text("text") or "").strip())
                            has_images = len(page.get_images(full=False)) > 0
                            if has_images and text_len < config.SCANNED_PAGE_MIN_CHARS:
                                img_path = tmp_dir / f"p_{idx}.png"
                                out_base = tmp_dir / f"p_{idx}_ocr"
                                page.get_pixmap(dpi=150, alpha=False).save(str(img_path))
                                cmd = [
                                    tesseract_cmd,
                                    str(img_path),
                                    str(out_base),
                                    "-l",
                                    langs,
                                    "pdf",
                                ]
                                proc, tracking = process_utils._spawn_tracked_subprocess(cmd, label="tesseract")
                                try:
                                    proc.communicate(timeout=effective_timeout)
                                finally:
                                    process_utils._close_process_tracking(tracking)
                                ocr_page_pdf = out_base.with_suffix(".pdf")
                                if proc.returncode == 0 and ocr_page_pdf.exists():
                                    with fitz.open(str(ocr_page_pdf)) as op:
                                        merged.insert_pdf(op)
                                else:
                                    merged.insert_pdf(src_doc, from_page=idx, to_page=idx)
                            else:
                                merged.insert_pdf(src_doc, from_page=idx, to_page=idx)
                    merged.save(str(out_pdf))
                finally:
                    merged.close()
            if out_pdf.exists() and out_pdf.stat().st_size > 0:
                logger.info("tesseract OCR completed: languages=%s", langs)
                return True
        except Exception as exc:
            logger.warning("tesseract OCR failed: %s", exc)

    logger.info("OCR skipped: neither ocrmypdf nor tesseract is available.")
    return False


def _map_pdf_font_to_word_safe(raw_font: str) -> tuple[str, Optional[str]]:
    """Map a PDF font name to a Word-safe font. Returns (target_font, original_if_substituted)."""
    clean = _SUBSET_PREFIX_RE.sub("", str(raw_font or "").strip()).strip()
    if not clean:
        return "", None
    lower = clean.lower()
    if lower in WORD_SAFE_FONTS:
        return clean, None

    # Strip common style suffixes for matching while preserving exact family lookup
    base_lower = re.split(r"[,_-](?:bold|italic|oblique|regular|roman|medium|light|semibold|demi|black|heavy|mt|ps|std)", lower, maxsplit=1)[0].strip()
    for tokens, target in _FONT_SUBSTITUTION_RULES:
        if any(tok in base_lower or tok in lower for tok in tokens):
            if clean.lower() == target.lower():
                return target, None
            return target, clean
    return clean, None


def _apply_word_safe_fonts(docx_file: Any) -> Dict[str, str]:
    """Normalize run fonts across body and tables to Word-safe fonts, returning substitutions."""
    from docx.oxml.ns import qn

    substitutions: Dict[str, str] = {}

    def _visit_paragraphs(paragraphs: Any) -> None:
        for para in paragraphs:
            for run in para.runs:
                raw_name = run.font.name
                if not raw_name:
                    continue
                target, orig = _map_pdf_font_to_word_safe(raw_name)
                if not target or orig is None:
                    continue
                run.font.name = target
                rpr = run._element.get_or_add_rPr()
                rfonts = rpr.get_or_add_rFonts()
                for attr in ("w:ascii", "w:hAnsi", "w:cs"):
                    rfonts.set(qn(attr), target)
                substitutions[orig] = target

    _visit_paragraphs(docx_file.paragraphs)
    for tbl in docx_file.tables:
        for row in tbl.rows:
            for cell in row.cells:
                _visit_paragraphs(cell.paragraphs)
    return dict(sorted(substitutions.items()))


def _run_pdf2docx_convert(
    in_pdf: Path,
    out_docx: Path,
    mode: str = "text",
    allow_partial: bool = False,
) -> Dict[str, Any]:
    """Convert PDF to DOCX with single-Converter parsing, OCR for scanned pages, strict page error handling, and font mapping."""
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

    image_only_pages = _detect_image_only_pages(in_pdf)
    ocr_pages: List[int] = []
    active_pdf = in_pdf
    ocr_pdf_path: Optional[Path] = None

    if image_only_pages:
        logger.info("Detected image-only page(s) in %s: %s", in_pdf.name, image_only_pages)
        candidate_ocr = out_docx.parent / f"{in_pdf.stem}_ocr.pdf"
        if _try_ocr_pdf(in_pdf, candidate_ocr):
            active_pdf = candidate_ocr
            ocr_pdf_path = candidate_ocr
            ocr_pages = list(image_only_pages)

    logger.info(
        "pdf2docx started: pages=%d chunk_size=%d recycle_pages=%d mode=%s allow_partial=%s",
        total_pages,
        config.PDF_CHUNK_SIZE,
        config.PDF_CONVERTER_RECYCLE_PAGES,
        normalized_mode,
        allow_partial,
    )

    docx_file = Document()
    converted_pages = 0
    failed_pages: List[int] = []
    converter_instances = 0
    pages_since_recycle = 0
    cv: Optional[Converter] = None

    def _build_settings(converter: Converter) -> Dict[str, Any]:
        settings = dict(converter.default_settings)
        settings["parse_lattice_table"] = True
        settings["parse_stream_table"] = True
        settings["list_not_table"] = True
        settings["multi_processing"] = False
        settings["ignore_page_error"] = False
        if normalized_mode == "visual":
            # Preserve full-resolution embedded/clipped images and tighter section grouping
            settings["clip_image_res_ratio"] = 4.0
            settings["min_section_height"] = 10.0
            settings["connected_border_tolerance"] = 0.5
        else:
            # Editable text flow with balanced image resolution
            settings["clip_image_res_ratio"] = 2.0
        return settings

    def _insert_failed_placeholder(page_num: int) -> None:
        if converted_pages > 0 or len(docx_file.paragraphs) > 0 or len(docx_file.tables) > 0:
            docx_file.add_page_break()
        docx_file.add_paragraph(f"[Page {page_num} could not be converted]")

    try:
        cv = Converter(str(active_pdf))
        converter_instances += 1
        settings = _build_settings(cv)

        for chunk_start in range(0, total_pages, config.PDF_CHUNK_SIZE):
            if time.monotonic() - t0 > config.CONVERSION_TIMEOUT_S:
                raise TimeoutError(f"PDF to Word conversion timed out after {config.CONVERSION_TIMEOUT_S} seconds.")

            if pages_since_recycle >= config.PDF_CONVERTER_RECYCLE_PAGES and cv is not None:
                cv.close()
                del cv
                gc.collect()
                cv = Converter(str(active_pdf))
                converter_instances += 1
                settings = _build_settings(cv)
                pages_since_recycle = 0

            chunk_end = min(chunk_start + config.PDF_CHUNK_SIZE, total_pages)
            try:
                cv.parse(start=chunk_start, end=chunk_end, **settings)
            except Exception as exc:
                logger.exception("pdf2docx parse failed for pages %d-%d: %s", chunk_start + 1, chunk_end, exc)
                for missing_idx in range(chunk_start, chunk_end):
                    pnum = missing_idx + 1
                    if pnum not in failed_pages:
                        failed_pages.append(pnum)
                    if allow_partial:
                        _insert_failed_placeholder(pnum)
                        converted_pages += 1
                pages_since_recycle += chunk_end - chunk_start
                gc.collect()
                continue

            for page_idx in range(chunk_start, chunk_end):
                page_num = page_idx + 1
                if page_idx >= len(cv.pages):
                    logger.error("pdf2docx missing page object for page %d", page_num)
                    failed_pages.append(page_num)
                    if allow_partial:
                        _insert_failed_placeholder(page_num)
                        converted_pages += 1
                    continue

                page = cv.pages[page_idx]
                if not page.finalized:
                    logger.error("pdf2docx failed to finalize page %d", page_num)
                    failed_pages.append(page_num)
                    if allow_partial:
                        _insert_failed_placeholder(page_num)
                        converted_pages += 1
                    continue

                try:
                    page.make_docx(docx_file)
                    converted_pages += 1
                except Exception as exc:
                    logger.exception("pdf2docx make_docx failed on page %d: %s", page_num, exc)
                    failed_pages.append(page_num)
                    if allow_partial:
                        _insert_failed_placeholder(page_num)
                        converted_pages += 1

            pages_since_recycle += chunk_end - chunk_start
            gc.collect()
            logger.info(
                "pdf2docx chunk done: pages %d-%d/%d elapsed=%.2fs",
                chunk_start + 1,
                chunk_end,
                total_pages,
                time.monotonic() - t0,
            )
    finally:
        if cv is not None:
            try:
                cv.close()
            except Exception:
                pass
            del cv
        if ocr_pdf_path is not None:
            try:
                ocr_pdf_path.unlink(missing_ok=True)
            except Exception:
                pass
        gc.collect()

    if failed_pages and not allow_partial:
        raise PdfPageConversionError(failed_pages)

    if converted_pages == 0:
        raise RuntimeError("Conversion produced no valid pages.")

    font_substitutions = _apply_word_safe_fonts(docx_file)
    docx_file.save(str(out_docx))
    del docx_file
    gc.collect()
    logger.info(
        "pdf2docx finished: pages=%d mode=%s converters=%d failed=%s ocr=%s font_subs=%d elapsed=%.2fs",
        total_pages,
        normalized_mode,
        converter_instances,
        failed_pages,
        ocr_pages,
        len(font_substitutions),
        time.monotonic() - t0,
    )
    return {
        "mode": normalized_mode,
        "total_pages": total_pages,
        "converted_pages": converted_pages,
        "failed_pages": sorted(set(failed_pages)),
        "ocr_pages": ocr_pages,
        "image_only_pages": image_only_pages,
        "font_substitutions": font_substitutions,
        "converter_instances": converter_instances,
    }


def _pdf_to_word_job(
    job_id: str,
    job_dir: Path,
    in_pdf: Path,
    out_docx: Path,
    mode: str = "text",
    allow_partial: bool = False,
) -> None:
    """Background worker for PDF -> Word jobs on single-worker executor."""
    gc.collect()
    try:
        meta = _run_pdf2docx_convert(in_pdf, out_docx, mode=mode, allow_partial=allow_partial) or {}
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
                JOBS[job_id]["ocr_pages"] = meta.get("ocr_pages") or []
                JOBS[job_id]["image_only_pages"] = meta.get("image_only_pages") or []
                JOBS[job_id]["font_substitutions"] = meta.get("font_substitutions") or {}
                JOBS[job_id]["failed_pages"] = meta.get("failed_pages") or []
                JOBS[job_id]["finished_at"] = time.time()
            else:
                orphaned_job = True
        if orphaned_job:
            cleanup(job_dir)
    except PdfPageConversionError as exc:
        logger.warning("PDF-to-Word job %s failed on page(s): %s", job_id, exc.failed_pages)
        cleanup(job_dir)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["status"] = "error"
                JOBS[job_id]["error"] = str(exc)
                JOBS[job_id]["failed_pages"] = exc.failed_pages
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
        release_conversion_slot()
        gc.collect()


@router.post("/api/pdf-to-word", status_code=202, dependencies=[Depends(require_api_key)])
async def convert_pdf_to_word(
    request: Request,
    file: UploadFile = File(...),
    mode: str = Form("text"),
    allow_partial: bool = Form(False),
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

        _get_conversion_executor().submit(_pdf_to_word_job, job_id, job_dir, in_pdf, out_docx, mode, allow_partial)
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
            for key in ("ocr_pages", "image_only_pages", "font_substitutions", "failed_pages"):
                val = job.get(key)
                if val:
                    job_snapshot[key] = val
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
    ocr_pages: List[int] = []
    image_only_pages: List[int] = []
    font_substitutions: Dict[str, str] = {}
    failed_pages: List[int] = []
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
            ocr_pages = list(job.get("ocr_pages") or [])
            image_only_pages = list(job.get("image_only_pages") or [])
            font_substitutions = dict(job.get("font_substitutions") or {})
            failed_pages = list(job.get("failed_pages") or [])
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

    response_headers: Dict[str, str] = {}
    if ocr_pages:
        response_headers["X-OCR-Pages"] = ",".join(str(p) for p in ocr_pages)
    if image_only_pages:
        response_headers["X-Image-Only-Pages"] = ",".join(str(p) for p in image_only_pages)
    if failed_pages:
        response_headers["X-Failed-Pages"] = ",".join(str(p) for p in failed_pages)
    if font_substitutions:
        response_headers["X-Font-Substitutions"] = json.dumps(font_substitutions, ensure_ascii=True)

    background_tasks.add_task(_cleanup_job_entry, job_id, job_dir)
    return FileResponse(
        path=str(output_path),
        media_type=media_type,
        filename=download_filename,
        headers=response_headers or None,
        background=background_tasks,
    )


# ---------------------------------------------------------------------------
# Route 3a: PDF Paragraph Layout + Zero-Memory Vector Background Sampling
# ---------------------------------------------------------------------------

