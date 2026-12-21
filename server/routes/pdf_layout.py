"""
PDF paragraph layout extraction route (POST /api/pdf-layout).
"""

import gc
import logging
import math
from pathlib import Path
import statistics
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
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

    projected_px = int(math.ceil(clip_rect.width * 0.5) * math.ceil(clip_rect.height * 0.5))
    if projected_px > 4_000_000:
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

    try:
        with fitz.open(str(in_pdf)) as doc:
            if doc.is_encrypted and not doc.authenticate(""):
                raise HTTPException(status_code=422, detail="This PDF is password-protected.")

            total_pages = len(doc)
            if total_pages > config.MAX_PAGES_EDIT:
                raise HTTPException(
                    status_code=422,
                    detail=f"PDF exceeds maximum {config.MAX_PAGES_EDIT} page limit.",
                )
            if page_num < 1 or page_num > total_pages:
                raise HTTPException(
                    status_code=422,
                    detail=f"Invalid page_num {page_num}. PDF has {total_pages} pages.",
                )

            page_idx = page_num - 1
            page = doc[page_idx]
            if (
                float(abs(page.rect.width)) > config.MAX_PDF_PAGE_DIM_PT
                or float(abs(page.rect.height)) > config.MAX_PDF_PAGE_DIM_PT
            ):
                raise HTTPException(
                    status_code=422,
                    detail="PDF page dimensions exceed supported limits.",
                )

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
        return result
    finally:
        fitz.TOOLS.store_shrink(100)
        gc.collect()


@router.post("/api/pdf-layout", dependencies=[Depends(require_api_key)])
async def get_pdf_layout(
    request: Request,
    file: UploadFile = File(...),
    page_num: int = Form(1),
):
    """Extract paragraph blocks for a single page with zero-memory vector bg_color detection."""
    enforce_rate_limit(request, "processing")

    lower_filename = (file.filename or "").lower()
    if not lower_filename.endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Expected a PDF document (.pdf).")
    if page_num < 1:
        raise HTTPException(status_code=422, detail="page_num must be >= 1.")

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
        page_data = await _run_guarded_pdf_thread(
            job_dir,
            _run_pdf_layout,
            in_pdf,
            page_num,
            op_name="PDF layout extraction",
            timeout_detail="PDF layout extraction timed out. Please try again.",
            cleanup_on_success=True,
        )
        gc.collect()
        return JSONResponse(page_data)

    except HTTPException:
        raise
    except Exception:
        logger.exception("PDF layout extraction failed")
        raise HTTPException(status_code=500, detail="PDF layout extraction failed.")
    finally:
        if not ownership_transferred:
            cleanup(job_dir)
            semaphore.release()


# ---------------------------------------------------------------------------
# Route 3b: Inspect PDF (PyMuPDF - 144 DPI previews + text spans)
# ---------------------------------------------------------------------------

