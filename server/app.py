"""
DOOM PDF Dedicated Document Conversion Service
Provides high-fidelity PDF <-> Word conversion using pdf2docx and LibreOffice headless.
"""
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from fastapi import FastAPI, File, UploadFile, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pdf2docx import Converter

app = FastAPI(
    title="DOOM PDF High-Fidelity Conversion Engine",
    description="Dedicated layout-preserving converter using pdf2docx & LibreOffice Headless",
    version="1.0.0"
)

# Enable CORS for DOOM PDF web frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def cleanup_files(*paths: str):
    """Safely remove temporary files and directories after response is delivered."""
    for p in paths:
        try:
            if not p:
                continue
            path_obj = Path(p)
            if path_obj.is_file():
                path_obj.unlink(missing_ok=True)
            elif path_obj.is_dir():
                shutil.rmtree(path_obj, ignore_errors=True)
        except Exception as e:
            print(f"[Cleanup Warning] Failed to delete {p}: {e}")

@app.get("/")
@app.get("/health")
def health_check():
    """Health check endpoint to verify service availability and engine status."""
    soffice_available = shutil.which("soffice") is not None
    return {
        "status": "healthy",
        "service": "DOOM PDF Conversion Engine",
        "engines": {
            "pdf_to_word": "pdf2docx (Converter)",
            "word_to_pdf": "LibreOffice Headless" if soffice_available else "Not installed (local fallback required)"
        }
    }

@app.post("/api/pdf-to-word")
async def convert_pdf_to_word(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...)
):
    """
    Convert PDF to Word (.docx) preserving layout, fonts, tables, margins, and headers/footers
    using the pdf2docx Converter.
    """
    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Uploaded file must be a PDF document (.pdf)")

    temp_dir = tempfile.mkdtemp(prefix="doom_p2w_")
    input_pdf = os.path.join(temp_dir, "input.pdf")
    output_docx = os.path.join(temp_dir, "output.docx")

    try:
        # Save uploaded PDF to temp file
        with open(input_pdf, "wb") as f:
            content = await file.read()
            f.write(content)

        # Convert using pdf2docx Converter
        cv = Converter(input_pdf)
        cv.convert(output_docx, start=0, end=None)
        cv.close()

        if not os.path.exists(output_docx) or os.path.getsize(output_docx) == 0:
            raise HTTPException(status_code=500, detail="Conversion generated an empty Word document.")

        original_stem = Path(file.filename).stem or "document"
        download_filename = f"DOOM_PDF_{original_stem}_converted.docx"

        # Schedule automatic temp directory cleanup after response is sent
        background_tasks.add_task(cleanup_files, temp_dir)

        return FileResponse(
            path=output_docx,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            filename=download_filename
        )

    except HTTPException:
        cleanup_files(temp_dir)
        raise
    except Exception as e:
        cleanup_files(temp_dir)
        print(f"[PDF->Word Error] {e}")
        raise HTTPException(status_code=500, detail=f"PDF to Word conversion failed: {str(e)}")

@app.post("/api/word-to-pdf")
async def convert_word_to_pdf(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...)
):
    """
    Convert Word (.docx / .doc) to PDF matching Microsoft Word layout 1:1
    using LibreOffice Headless.
    """
    lower_name = file.filename.lower()
    if not (lower_name.endswith(".docx") or lower_name.endswith(".doc")):
        raise HTTPException(status_code=400, detail="Uploaded file must be a Word document (.docx or .doc)")

    soffice_path = shutil.which("soffice")
    if not soffice_path:
        # Fallback path checks on standard Linux/Windows systems
        common_paths = [
            "/usr/bin/soffice",
            "/usr/lib/libreoffice/program/soffice",
            "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
            "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
        ]
        for p in common_paths:
            if os.path.exists(p):
                soffice_path = p
                break

    if not soffice_path:
        raise HTTPException(
            status_code=501,
            detail="LibreOffice is not installed in the conversion server environment. Please deploy via Docker."
        )

    temp_dir = tempfile.mkdtemp(prefix="doom_w2p_")
    suffix = ".docx" if lower_name.endswith(".docx") else ".doc"
    input_doc = os.path.join(temp_dir, f"document{suffix}")

    try:
        # Save uploaded doc to temp file
        with open(input_doc, "wb") as f:
            content = await file.read()
            f.write(content)

        # Execute LibreOffice Headless conversion to PDF
        cmd = [
            soffice_path,
            "--headless",
            "--convert-to",
            "pdf:writer_pdf_Export",
            "--outdir",
            temp_dir,
            input_doc
        ]

        result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
        if result.returncode != 0:
            err_msg = result.stderr.decode("utf-8", errors="ignore")
            raise RuntimeError(f"LibreOffice failed with code {result.returncode}: {err_msg}")

        output_pdf = os.path.join(temp_dir, "document.pdf")
        if not os.path.exists(output_pdf) or os.path.getsize(output_pdf) == 0:
            raise HTTPException(status_code=500, detail="LibreOffice conversion generated an empty PDF.")

        original_stem = Path(file.filename).stem or "document"
        download_filename = f"DOOM_PDF_{original_stem}_converted.pdf"

        # Schedule automatic temp directory cleanup after response is sent
        background_tasks.add_task(cleanup_files, temp_dir)

        return FileResponse(
            path=output_pdf,
            media_type="application/pdf",
            filename=download_filename
        )

    except HTTPException:
        cleanup_files(temp_dir)
        raise
    except subprocess.TimeoutExpired:
        cleanup_files(temp_dir)
        raise HTTPException(status_code=504, detail="Word to PDF conversion timed out after 60 seconds.")
    except Exception as e:
        cleanup_files(temp_dir)
        print(f"[Word->PDF Error] {e}")
        raise HTTPException(status_code=500, detail=f"Word to PDF conversion failed: {str(e)}")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
