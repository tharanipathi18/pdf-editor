"""
PDF inspection route returning 144 DPI previews and structured text spans (POST /api/inspect-pdf).
"""

import base64
import gc
import logging
import math
from pathlib import Path
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse

import config
from jobs import (
    _run_guarded_pdf_thread,
    acquire_semaphore_slot,
    cleanup,
    make_job_dir,
    semaphore,
)
from rate_limit import enforce_rate_limit
from security import read_limited_upload, require_api_key, validate_magic_bytes

logger = logging.getLogger("doompdf")
router = APIRouter()


def _run_inspect_pdf(in_pdf: Path) -> List[Dict[str, Any]]:
    """Synchronous worker executed via asyncio.to_thread with strict dimension and pixel budgets."""
    import pymupdf as fitz

    render_scale = 2.0
    pages_result = []
    try:
        with fitz.open(str(in_pdf)) as doc:
            if doc.is_encrypted and not doc.authenticate(""):
                raise HTTPException(status_code=422, detail="This PDF is password-protected.")

            page_count = len(doc)
            if page_count == 0:
                raise HTTPException(status_code=422, detail="PDF document contains no pages.")
            if page_count > config.MAX_PAGES_INSPECT:
                raise HTTPException(
                    status_code=422,
                    detail=f"PDF exceeds maximum {config.MAX_PAGES_INSPECT} page limit for inspection.",
                )

            # Enforce dimension and pixel budgets across all pages before rendering any bitmap
            projected_total_pixels = 0
            for idx in range(page_count):
                rect = doc[idx].rect
                w_pt = float(abs(rect.width))
                h_pt = float(abs(rect.height))
                if w_pt > config.MAX_PDF_PAGE_DIM_PT or h_pt > config.MAX_PDF_PAGE_DIM_PT:
                    raise HTTPException(
                        status_code=422,
                        detail="PDF page dimensions exceed supported limits.",
                    )
                page_pixels = int(math.ceil(w_pt * render_scale) * math.ceil(h_pt * render_scale))
                if page_pixels > config.MAX_PAGE_RENDER_PIXELS:
                    raise HTTPException(
                        status_code=422,
                        detail="PDF page resolution exceeds maximum per-page pixel budget.",
                    )
                projected_total_pixels += page_pixels
                if projected_total_pixels > config.MAX_TOTAL_RENDER_PIXELS:
                    raise HTTPException(
                        status_code=422,
                        detail="PDF exceeds maximum total rendered pixel budget.",
                    )

            for page_idx in range(page_count):
                page = doc[page_idx]

                # Render 144 DPI preview (scale 2.0 on 72 dpi)
                matrix = fitz.Matrix(render_scale, render_scale)
                pix = page.get_pixmap(matrix=matrix, alpha=False)
                try:
                    png_bytes = pix.tobytes("png")
                finally:
                    del pix
                preview_b64 = f"data:image/png;base64,{base64.b64encode(png_bytes).decode('ascii')}"
                del png_bytes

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
    finally:
        fitz.TOOLS.store_shrink(100)
        gc.collect()


@router.post("/api/inspect-pdf", dependencies=[Depends(require_api_key)])
async def inspect_pdf(request: Request, file: UploadFile = File(...)):
    enforce_rate_limit(request, "processing")

    lower_filename = (file.filename or "").lower()
    if not lower_filename.endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Expected a PDF document (.pdf).")

    await acquire_semaphore_slot()
    job_dir = make_job_dir()
    ownership_transferred = False

    try:
        content = await read_limited_upload(file)
        validate_magic_bytes(content, "pdf")

        in_pdf = job_dir / "input.pdf"
        in_pdf.write_bytes(content)
        del content

        ownership_transferred = True
        pages_data = await _run_guarded_pdf_thread(
            job_dir,
            _run_inspect_pdf,
            in_pdf,
            op_name="PDF inspection",
            timeout_detail="PDF inspection timed out. Please try again.",
            cleanup_on_success=True,
        )
        return JSONResponse({"pages": pages_data})

    except HTTPException:
        raise
    except Exception:
        logger.exception("PDF inspection failed")
        raise HTTPException(status_code=500, detail="PDF inspection failed.")
    finally:
        if not ownership_transferred:
            cleanup(job_dir)
            semaphore.release()


# ---------------------------------------------------------------------------
# Route 3c: Apply PDF Edits / Lossless Paragraph Replacement
# ---------------------------------------------------------------------------

