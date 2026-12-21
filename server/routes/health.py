"""
Health probe routes (GET/HEAD /health and /).
"""

from fastapi import APIRouter
from fastapi.responses import JSONResponse

import process_utils

router = APIRouter()


@router.get("/health")
@router.head("/health", include_in_schema=False)
@router.get("/", include_in_schema=False)
@router.head("/", include_in_schema=False)
async def health_check():
    """Client pre-flight check and Render wakeup probe (must not block on UNO socket)."""
    soffice_path = process_utils._find_soffice_path()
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

