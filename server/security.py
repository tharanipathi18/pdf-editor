"""
Security utilities: API key authentication, CORS origin headers, upload validation,
and Content-Disposition filename sanitization.
"""

import logging
import re
import secrets
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import Header, HTTPException, UploadFile

import config

logger = logging.getLogger("doompdf")


async def require_api_key(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
) -> None:
    """Require X-API-Key matching API_KEY on expensive routes; allow when API_KEY is unset."""
    expected = config.API_KEY
    if not expected:
        logger.warning("API_KEY is unset; allowing request without authentication.")
        return
    provided = x_api_key or ""
    if not provided or not secrets.compare_digest(
        provided.encode("utf-8"),
        expected.encode("utf-8"),
    ):
        raise HTTPException(status_code=401, detail="Invalid or missing API key.")


def _cors_headers_for_request(request: Any) -> Dict[str, str]:
    """Return Access-Control-Allow-Origin only when the request Origin is allowlisted."""
    if request is None:
        return {}
    try:
        origin = request.headers.get("origin", "").strip().rstrip("/")
    except Exception:
        return {}
    if origin and origin in config.ALLOWED_ORIGINS:
        return {"Access-Control-Allow-Origin": origin, "Vary": "Origin"}
    return {}


def _sanitize_download_filename(
    raw_name: Optional[str],
    default_stem: str = "document",
    ext: Optional[str] = None,
    prefix: str = "",
    suffix: str = "",
) -> str:
    """Sanitize user- or job-supplied filenames for Content-Disposition/FileResponse."""
    text = str(raw_name or "")
    # Strip ASCII and C1 control characters (including CR, LF, NUL) before path splitting
    text = re.sub(r"[\x00-\x1f\x7f-\x9f]+", "", text)
    # Keep only the final path segment across both POSIX and Windows separators
    base = re.split(r"[/\\]+", text)[-1]
    # Strip path separators, quotes, semicolons, and OS-forbidden filename characters
    base = re.sub(r'[/\\"\'\`;:<>|?*]+', "", base).strip()

    if ext is not None:
        normalized_ext = (ext if ext.startswith(".") else f".{ext}").lower() if ext else ""
        raw_stem = Path(base).stem if base else ""
    else:
        parsed = Path(base) if base else None
        raw_ext = parsed.suffix if parsed else ""
        if raw_ext and not re.fullmatch(r"\.[A-Za-z0-9]{1,16}", raw_ext):
            raw_ext = ""
        normalized_ext = raw_ext.lower()
        raw_stem = parsed.stem if (parsed and normalized_ext) else (base if base else "")

    cleaned_stem = re.sub(r"\s+", " ", raw_stem).strip(" .")
    if not cleaned_stem or cleaned_stem in (".", ".."):
        cleaned_stem = default_stem

    max_stem_len = max(1, config.MAX_DOWNLOAD_FILENAME_LEN - len(prefix) - len(suffix) - len(normalized_ext))
    cleaned_stem = cleaned_stem[:max_stem_len].rstrip(" .")
    if not cleaned_stem:
        cleaned_stem = default_stem[:max_stem_len] or "file"

    result = f"{prefix}{cleaned_stem}{suffix}{normalized_ext}"
    if len(result) > config.MAX_DOWNLOAD_FILENAME_LEN:
        keep = max(0, config.MAX_DOWNLOAD_FILENAME_LEN - len(normalized_ext))
        result = f"{result[:keep]}{normalized_ext}"[:config.MAX_DOWNLOAD_FILENAME_LEN]
    return result


async def read_limited_upload(file: UploadFile) -> bytes:
    """Stream upload chunks up to MAX_UPLOAD, raising 413 on overflow."""
    chunks = []
    total = 0
    chunk_size = 64 * 1024  # 64 KB chunks
    while True:
        chunk = await file.read(chunk_size)
        if not chunk:
            break
        total += len(chunk)
        if total > config.MAX_UPLOAD:
            raise HTTPException(
                status_code=413,
                detail=f"File exceeds maximum {config.MAX_UPLOAD_MB} MB upload limit.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


async def write_limited_upload(
    file: UploadFile,
    dest_path: Path,
    expected_magic: Optional[str] = None,
) -> int:
    """Stream upload chunks directly to disk up to MAX_UPLOAD to avoid RAM spikes."""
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
            if total > config.MAX_UPLOAD:
                raise HTTPException(
                    status_code=413,
                    detail=f"File exceeds maximum {config.MAX_UPLOAD_MB} MB upload limit.",
                )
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
