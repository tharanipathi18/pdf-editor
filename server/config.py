"""
Environment variable parsing and configuration constants for the DOOM PDF backend.
"""

import logging
import os
from pathlib import Path
from typing import List

logger = logging.getLogger("doompdf")


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        logger.warning("Invalid %s=%r; using default %s", name, raw, default)
        return default


def _env_float(name: str, default: float, minimum: float = 0.0) -> float:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        val = float(raw)
        return val if val >= minimum else default
    except ValueError:
        logger.warning("Invalid %s=%r; using default %s", name, raw, default)
        return default


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _parse_allowed_origins(raw: str) -> List[str]:
    """Parse comma-separated CORS origins, stripping whitespace and trailing slashes."""
    origins: List[str] = []
    for entry in (raw or "").split(","):
        cleaned = entry.strip().rstrip("/")
        if cleaned and cleaned not in origins:
            origins.append(cleaned)
    return origins


MAX_UPLOAD_MB = _env_int("MAX_UPLOAD_MB", 50, minimum=1)
MAX_UPLOAD = MAX_UPLOAD_MB * 1024 * 1024
PDF_SEMAPHORE_LIMIT = _env_int("PDF_SEMAPHORE_LIMIT", 1, minimum=1)
MAX_SEMAPHORE_WAIT_S = _env_int("SEMAPHORE_WAIT_SECONDS", 30, minimum=1)
CONVERSION_WORKERS = _env_int("CONVERSION_WORKERS", 1, minimum=1)
MAX_CONVERSION_QUEUE = _env_int("MAX_CONVERSION_QUEUE", 10, minimum=1)
MAX_STORED_JOBS = _env_int("MAX_STORED_JOBS", 100, minimum=10)
MAX_PAGES_INSPECT = _env_int("MAX_INSPECT_PAGES", 100, minimum=1)
MAX_PAGES_PDF_TO_WORD = _env_int("MAX_PDF_TO_WORD_PAGES", 150, minimum=1)
MAX_PAGES_EDIT = _env_int("MAX_PDF_EDIT_PAGES", 200, minimum=1)
MAX_PDF_PAGE_DIM_PT = _env_float("MAX_PDF_PAGE_DIMENSION_PT", 5000.0, minimum=100.0)
MAX_PAGE_RENDER_PIXELS = _env_int("MAX_PAGE_RENDER_PIXELS", 16_000_000, minimum=100_000)
MAX_TOTAL_RENDER_PIXELS = _env_int("MAX_TOTAL_RENDER_PIXELS", 120_000_000, minimum=500_000)
MAX_EDIT_OPERATIONS = _env_int("MAX_EDIT_OPERATIONS", 1000, minimum=1)
CONVERSION_TIMEOUT_S = _env_int("CONVERSION_TIMEOUT_SECONDS", 300, minimum=10)
PDF_OP_TIMEOUT_S = _env_int("PDF_PROCESSING_TIMEOUT_SECONDS", 90, minimum=5)
JOB_TTL_S = _env_int("JOB_TTL_SECONDS", 600, minimum=30)
STALE_STARTUP_TEMP_AGE_S = _env_float("STALE_STARTUP_TEMP_AGE_SECONDS", 60.0, minimum=0.0)

RATE_LIMIT_ENABLED = _env_bool("RATE_LIMIT_ENABLED", True)
RATE_LIMIT_WINDOW_S = _env_int("RATE_LIMIT_WINDOW_SECONDS", 60, minimum=1)
RATE_LIMIT_CONVERSION_REQUESTS = _env_int("RATE_LIMIT_CONVERSION_REQUESTS", 20, minimum=1)
RATE_LIMIT_PROCESSING_REQUESTS = _env_int("RATE_LIMIT_PROCESSING_REQUESTS", 60, minimum=1)
RATE_LIMIT_TRUST_PROXY = _env_bool("RATE_LIMIT_TRUST_PROXY", False)
RATE_LIMIT_TRUSTED_PROXIES = os.environ.get("RATE_LIMIT_TRUSTED_PROXIES", "")
RATE_LIMIT_PROXY_HOPS = _env_int("RATE_LIMIT_PROXY_HOPS", 1, minimum=1)
RATE_LIMIT_MAX_CLIENTS = _env_int("RATE_LIMIT_MAX_CLIENTS", 10000, minimum=100)

DEFAULT_ALLOWED_ORIGINS = "https://doom-pdf.vercel.app,http://localhost:5173"
MAX_DOWNLOAD_FILENAME_LEN = 120

_raw_allowed_origins = os.environ.get("ALLOWED_ORIGINS", "")
ALLOWED_ORIGINS = _parse_allowed_origins(
    _raw_allowed_origins if _raw_allowed_origins.strip() else DEFAULT_ALLOWED_ORIGINS
)
API_KEY = os.environ.get("API_KEY", "").strip()
if not API_KEY:
    logger.warning("API_KEY is unset; expensive routes will allow requests without authentication (local dev mode).")

PDF_CHUNK_SIZE = 10
PDF_CONVERTER_RECYCLE_PAGES = _env_int("PDF_CONVERTER_RECYCLE_PAGES", 50, minimum=10)
SCANNED_PAGE_MIN_CHARS = _env_int("SCANNED_PAGE_MIN_CHARS", 20, minimum=1)
OCR_LANGUAGES = os.environ.get("OCR_LANGUAGES", "eng+tam").strip() or "eng+tam"
LARGE_DOCX_RECYCLE_BYTES = 2 * 1024 * 1024  # 2 MB
LO_TEMPLATE_PROFILE = Path("/opt/lo_template_profile")
UNO_HOST = "127.0.0.1"
UNO_PORT = 2002
UNO_CONVERT_SCRIPT = Path(__file__).resolve().parent / "uno_convert.py"
