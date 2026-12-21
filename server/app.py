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
  - POST /api/apply-pdf-edits: PyMuPDF redact-and-reinsert layout preserving text editor
  - GET  /health: Availability probe for client fallback & waking sleeping spaces
"""

import asyncio
from contextlib import asynccontextmanager
import gc
import logging
import os
import shutil
import signal
import subprocess
from typing import Any

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("doompdf")

from fastapi import FastAPI  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402

import config  # noqa: E402
from config import (  # noqa: E402, F401
    ALLOWED_ORIGINS,
    API_KEY,
    CONVERSION_TIMEOUT_S,
    CONVERSION_WORKERS,
    DEFAULT_ALLOWED_ORIGINS,
    JOB_TTL_S,
    LARGE_DOCX_RECYCLE_BYTES,
    LO_TEMPLATE_PROFILE,
    MAX_CONVERSION_QUEUE,
    MAX_DOWNLOAD_FILENAME_LEN,
    MAX_EDIT_OPERATIONS,
    MAX_PAGES_EDIT,
    MAX_PAGES_INSPECT,
    MAX_PAGES_PDF_TO_WORD,
    MAX_PAGE_RENDER_PIXELS,
    MAX_PDF_PAGE_DIM_PT,
    MAX_SEMAPHORE_WAIT_S,
    MAX_STORED_JOBS,
    MAX_TOTAL_RENDER_PIXELS,
    MAX_UPLOAD,
    MAX_UPLOAD_MB,
    PDF_CHUNK_SIZE,
    PDF_OP_TIMEOUT_S,
    PDF_SEMAPHORE_LIMIT,
    RATE_LIMIT_CONVERSION_REQUESTS,
    RATE_LIMIT_ENABLED,
    RATE_LIMIT_MAX_CLIENTS,
    RATE_LIMIT_PROCESSING_REQUESTS,
    RATE_LIMIT_PROXY_HOPS,
    RATE_LIMIT_TRUSTED_PROXIES,
    RATE_LIMIT_TRUST_PROXY,
    RATE_LIMIT_WINDOW_S,
    STALE_STARTUP_TEMP_AGE_S,
    UNO_CONVERT_SCRIPT,
    UNO_HOST,
    UNO_PORT,
    _env_bool,
    _env_float,
    _env_int,
    _parse_allowed_origins,
)
import jobs as _jobs_mod  # noqa: E402
from jobs import (  # noqa: E402, F401
    ACTIVE_TEMP_DIRS,
    JOBS,
    JOBS_LOCK,
    WORKER_INSTANCE_ID,
    _OWNER_FILE_NAME,
    _LoopSafeAsyncSemaphore,
    _cleanup_job_entry,
    _get_conversion_executor,
    _is_current_event_loop,
    _is_managed_temp_dir,
    _is_pid_alive,
    _owner_lease_seconds,
    _prune_expired_jobs_locked,
    _read_owner_file,
    _refresh_dir_lease,
    _run_guarded_pdf_thread,
    _write_owner_file,
    acquire_semaphore_slot,
    cleanup,
    cleanup_stale_temp_dirs,
    get_temp_base,
    janitor_task,
    make_job_dir,
    release_conversion_slot,
    semaphore,
    try_reserve_conversion_slot,
)
import process_utils as _process_utils_mod  # noqa: E402
from process_utils import (  # noqa: E402, F401
    ProcScanError,
    _assign_process_to_windows_job,
    _cleanup_direct_windows_popen,
    _close_process_tracking,
    _close_windows_handle,
    _create_windows_kill_on_close_job,
    _find_doompdf_libreoffice_pids,
    _find_doompdf_libreoffice_targets,
    _find_pgid_member_pids,
    _find_soffice_path,
    _find_uno_python,
    _get_windows_kernel32,
    _get_windows_popen_handle_int,
    _is_recycled_target_alive,
    _is_uno_listener_ready,
    _read_proc_snapshot,
    _recycle_soffice_listener,
    _remove_uno_profile_if_idle,
    _resume_windows_process,
    _run_soffice_convert,
    _send_identity_verified_kill,
    _snapshot_matches_target,
    _spawn_tracked_subprocess,
    _terminate_posix_pgid,
    _terminate_process_tree,
    _terminate_windows_job,
    _try_uno_convert,
)
from rate_limit import (  # noqa: E402, F401
    RATE_LIMITER,
    SlidingWindowRateLimiter,
    _parse_trusted_proxy_networks,
    enforce_rate_limit,
    reset_rate_limiter,
    resolve_client_ip,
)
from security import (  # noqa: E402, F401
    _cors_headers_for_request,
    _sanitize_download_filename,
    read_limited_upload,
    require_api_key,
    validate_magic_bytes,
    write_limited_upload,
)
from routes import conversions, health, inspect, pdf_edit, pdf_layout  # noqa: E402
from routes.conversions import (  # noqa: E402, F401
    _convert_office_sync,
    _pdf_to_word_job,
    _run_pdf2docx_convert,
    _word_to_pdf_job,
)
from routes.inspect import _run_inspect_pdf  # noqa: E402, F401
from routes.pdf_edit import (  # noqa: E402, F401
    _resolve_system_font_file,
    _run_apply_edits,
    _strip_subset_prefix,
    map_to_standard_font,
    parse_color,
)
from routes.pdf_layout import _run_pdf_layout  # noqa: E402, F401


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Run startup temp purge, manage janitor lifecycle, and shut down executor cleanly."""
    _get_conversion_executor()
    removed = cleanup_stale_temp_dirs(max_age_seconds=config.STALE_STARTUP_TEMP_AGE_S)
    if removed > 0:
        logger.info("Startup cleanup removed %d stale temporary directory(ies)", removed)
    janitor = asyncio.create_task(janitor_task())
    try:
        yield
    finally:
        janitor.cancel()
        try:
            await janitor
        except asyncio.CancelledError:
            pass
        if _jobs_mod.CONVERSION_EXECUTOR is not None:
            _jobs_mod.CONVERSION_EXECUTOR.shutdown(wait=False, cancel_futures=True)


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
async def global_exception_handler(request: Any, _exc: Exception) -> JSONResponse:
    """Return generic JSON 500 with allowlisted CORS header while logging details server-side."""
    logger.exception("Unhandled server exception")
    return JSONResponse(
        status_code=500,
        content={"detail": "An internal server error occurred. Please try again."},
        headers=_cors_headers_for_request(request),
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Any, exc: RequestValidationError) -> JSONResponse:
    """Return generic 422 without reflecting raw request inputs back to clients."""
    logger.warning("Request validation error (%d issues)", len(exc.errors()))
    return JSONResponse(
        status_code=422,
        content={"detail": "Invalid request payload."},
        headers=_cors_headers_for_request(request),
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

app.include_router(health.router)
app.include_router(conversions.router)
app.include_router(pdf_layout.router)
app.include_router(inspect.router)
app.include_router(pdf_edit.router)
