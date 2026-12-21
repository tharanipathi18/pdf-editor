"""
Job registry, temp directory ownership/lease lifecycle, TTL pruning, janitor task,
PyMuPDF concurrency semaphore, and guarded worker thread execution.
"""

import asyncio
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import gc
import json
import logging
import os
from pathlib import Path
import shutil
import threading
import time
from typing import Any, Deque, Dict, List, Optional
import uuid

from fastapi import HTTPException

import config

logger = logging.getLogger("doompdf")


def _is_current_event_loop(target_loop: asyncio.AbstractEventLoop) -> bool:
    try:
        return asyncio.get_running_loop() is target_loop
    except RuntimeError:
        return False


class _LoopSafeAsyncSemaphore:
    """Thread-safe, event-loop-agnostic async Semaphore preserving `_value` and FIFO wakeups."""

    def __init__(self, value: int = 1) -> None:
        if value < 0:
            raise ValueError("Semaphore initial value must be >= 0")
        self._lock = threading.Lock()
        self._value = value
        self._waiters: Deque[List[Any]] = deque()

    def locked(self) -> bool:
        with self._lock:
            return self._value == 0

    async def acquire(self) -> bool:
        loop = asyncio.get_running_loop()
        with self._lock:
            if self._value > 0:
                self._value -= 1
                return True
            fut = loop.create_future()
            entry: List[Any] = [loop, fut, "waiting"]
            self._waiters.append(entry)

        try:
            await fut
            return True
        except BaseException:
            needs_release = False
            with self._lock:
                if entry[2] == "waiting":
                    entry[2] = "cancelled"
                    try:
                        self._waiters.remove(entry)
                    except ValueError:
                        pass
                elif entry[2] == "handed_off":
                    entry[2] = "returned"
                    needs_release = True
            if needs_release:
                self.release()
            raise

    def release(self) -> None:
        while True:
            wake_entry: Optional[List[Any]] = None
            with self._lock:
                while self._waiters:
                    entry = self._waiters.popleft()
                    waiter_loop, fut, _ = entry
                    if not fut.done() and not waiter_loop.is_closed():
                        entry[2] = "handed_off"
                        wake_entry = entry
                        break
                    entry[2] = "skipped"
                if wake_entry is None:
                    self._value += 1
                    return

            waiter_loop, fut, _ = wake_entry

            def _resolve(target_fut: asyncio.Future = fut) -> None:
                if not target_fut.done():
                    target_fut.set_result(None)

            try:
                if _is_current_event_loop(waiter_loop):
                    _resolve()
                    return
                waiter_loop.call_soon_threadsafe(_resolve)
                return
            except RuntimeError:
                with self._lock:
                    if wake_entry[2] == "handed_off":
                        wake_entry[2] = "skipped"
                continue


semaphore = _LoopSafeAsyncSemaphore(config.PDF_SEMAPHORE_LIMIT)
CONVERSION_EXECUTOR = ThreadPoolExecutor(
    max_workers=config.CONVERSION_WORKERS,
    thread_name_prefix="doompdf-convert",
)
JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()
ACTIVE_CONVERSION_TASKS = 0
ACTIVE_TEMP_DIRS: set[str] = set()
WORKER_INSTANCE_ID = uuid.uuid4().hex
_OWNER_FILE_NAME = ".doompdf_owner.json"


def _get_conversion_executor() -> ThreadPoolExecutor:
    """Return active conversion ThreadPoolExecutor, recreating safely across ASGI lifespan restarts."""
    global CONVERSION_EXECUTOR
    with JOBS_LOCK:
        if CONVERSION_EXECUTOR is None or getattr(CONVERSION_EXECUTOR, "_shutdown", False):
            CONVERSION_EXECUTOR = ThreadPoolExecutor(
                max_workers=config.CONVERSION_WORKERS,
                thread_name_prefix="doompdf-convert",
            )
        return CONVERSION_EXECUTOR


# ---------------------------------------------------------------------------
# Zero-retention helpers
# ---------------------------------------------------------------------------

def get_temp_base() -> Path:
    """Use /tmp on Linux to avoid consuming /dev/shm RAM, or %TEMP% on Windows."""
    if os.name == "nt":
        return Path(os.environ.get("TEMP", "C:\\temp"))
    return Path("/tmp")


def _is_managed_temp_dir(path: Path) -> bool:
    """Return True strictly for direct `doompdf_*` directories inside get_temp_base()."""
    try:
        if path.is_symlink():
            return False
        base = get_temp_base().resolve()
        resolved = path.resolve()
        return resolved != base and resolved.parent == base and resolved.name.startswith("doompdf_")
    except Exception:
        return False


def _is_pid_alive(pid: int) -> bool:
    """Return True if an OS process with the given PID is currently running and non-zombie."""
    if not isinstance(pid, int) or pid <= 0:
        return False
    if pid == os.getpid():
        return True

    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
            STILL_ACTIVE = 259
            ERROR_ACCESS_DENIED = 5

            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            kernel32.OpenProcess.restype = ctypes.c_void_p
            kernel32.GetExitCodeProcess.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.DWORD)]
            kernel32.GetExitCodeProcess.restype = wintypes.BOOL
            kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
            kernel32.CloseHandle.restype = wintypes.BOOL

            handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if not handle:
                return ctypes.get_last_error() == ERROR_ACCESS_DENIED
            try:
                exit_code = wintypes.DWORD()
                ok = kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code))
                return bool(ok and exit_code.value == STILL_ACTIVE)
            finally:
                kernel32.CloseHandle(handle)
        except Exception:
            return False

    # POSIX: reject Linux zombies via /proc/<pid>/stat before falling back to kill(pid, 0)
    try:
        proc_stat = Path(f"/proc/{pid}/stat")
        if proc_stat.exists():
            raw = proc_stat.read_text(encoding="utf-8", errors="ignore")
            rparen = raw.rfind(")")
            if rparen != -1 and len(raw) > rparen + 2:
                state_char = raw[rparen + 2 : rparen + 3]
                if state_char in ("Z", "X"):
                    return False
    except Exception:
        pass

    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def _owner_lease_seconds() -> float:
    """Compute cross-worker lease duration covering max job execution plus TTL."""
    return float(max(60, config.JOB_TTL_S + config.CONVERSION_TIMEOUT_S))


def _write_owner_file(job_dir: Path, created_at: Optional[float] = None) -> None:
    """Atomically write worker PID and lease metadata inside a managed temp dir."""
    try:
        now = time.time()
        payload = {
            "pid": os.getpid(),
            "worker_id": WORKER_INSTANCE_ID,
            "created_at": now if created_at is None else created_at,
            "expires_at": now + _owner_lease_seconds(),
        }
        owner_path = job_dir / _OWNER_FILE_NAME
        tmp_path = job_dir / f"{_OWNER_FILE_NAME}.{uuid.uuid4().hex}.tmp"
        tmp_path.write_text(json.dumps(payload), encoding="utf-8")
        os.replace(tmp_path, owner_path)
    except Exception:
        pass


def _read_owner_file(job_dir: Path) -> Optional[Dict[str, Any]]:
    """Read cross-worker owner metadata from a temp dir, returning None if absent/invalid."""
    try:
        owner_path = job_dir / _OWNER_FILE_NAME
        if not owner_path.is_file():
            return None
        data = json.loads(owner_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _refresh_dir_lease(job_dir: Path) -> None:
    """Renew lease expiration on a live local temp directory for long-running work."""
    if not job_dir.is_dir():
        return
    existing = _read_owner_file(job_dir)
    created_at = existing.get("created_at") if existing else None
    _write_owner_file(job_dir, created_at=created_at)


def make_job_dir(job_id: Optional[str] = None) -> Path:
    """Create isolated temp directory in /tmp/doompdf_<uuid4>/ and register owner lease."""
    resolved_id = job_id or uuid.uuid4().hex
    job_dir = get_temp_base() / f"doompdf_{resolved_id}"
    job_dir.mkdir(parents=True, exist_ok=True)
    _write_owner_file(job_dir)
    try:
        resolved = str(job_dir.resolve())
        with JOBS_LOCK:
            ACTIVE_TEMP_DIRS.add(resolved)
    except Exception:
        pass
    return job_dir


def cleanup(job_dir: Optional[Path]) -> None:
    """Safely purge only application-owned `doompdf_*` temp directories inside get_temp_base()."""
    if not job_dir:
        return
    try:
        target = Path(job_dir)
        try:
            resolved_key = str(target.resolve())
            with JOBS_LOCK:
                ACTIVE_TEMP_DIRS.discard(resolved_key)
        except Exception:
            pass

        if not _is_managed_temp_dir(target):
            logger.warning("Refused cleanup outside managed temp dir: %s", target.name)
            return
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)
    except Exception:
        pass


async def acquire_semaphore_slot():
    """Acquire the single job slot within 30 seconds or return 503 Retry-After."""
    try:
        await asyncio.wait_for(semaphore.acquire(), timeout=config.MAX_SEMAPHORE_WAIT_S)
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=503,
            detail="Conversion engine is at maximum capacity. Please retry shortly.",
            headers={"Retry-After": "30"},
        )


async def _run_guarded_pdf_thread(
    job_dir: Path,
    func: Any,
    *args: Any,
    op_name: str,
    timeout_detail: str,
    timeout_s: Optional[float] = None,
    cleanup_on_success: bool = True,
) -> Any:
    """Run synchronous PyMuPDF work in a worker thread while holding semaphore & temp dir until thread exit.

    If the request hits asyncio.TimeoutError (or client cancellation), HTTP 504 is raised promptly
    without freeing the semaphore or deleting job_dir early; once the worker thread exits, it logs
    any deferred exception, deletes job_dir, and releases the semaphore once.
    """
    effective_timeout = config.PDF_OP_TIMEOUT_S if timeout_s is None else timeout_s
    loop = asyncio.get_running_loop()
    lock = threading.Lock()
    state = {
        "timed_out": False,
        "worker_done": False,
        "released": False,
        "cleaned": False,
    }

    def _release_semaphore_once() -> None:
        should_release = False
        with lock:
            if not state["released"]:
                state["released"] = True
                should_release = True
        if should_release:
            semaphore.release()
            gc.collect()

    def _cleanup_once() -> None:
        should_clean = False
        with lock:
            if not state["cleaned"]:
                state["cleaned"] = True
                should_clean = True
        if should_clean:
            cleanup(job_dir)

    def _thread_wrapper() -> Any:
        try:
            return func(*args)
        except BaseException as exc:
            with lock:
                post_timeout = state["timed_out"]
            if post_timeout:
                if isinstance(exc, HTTPException):
                    logger.warning(
                        "%s background thread finished after timeout with HTTP %s: %s",
                        op_name,
                        exc.status_code,
                        exc.detail,
                    )
                else:
                    logger.exception("%s background thread failed after timeout", op_name)
                return None
            raise
        finally:
            with lock:
                state["worker_done"] = True
                post_timeout = state["timed_out"]
            if post_timeout:
                _cleanup_once()
                try:
                    loop.call_soon_threadsafe(_release_semaphore_once)
                except RuntimeError:
                    # Event loop already closed (e.g., server/test client shutdown)
                    _release_semaphore_once()

    worker_future = loop.run_in_executor(None, _thread_wrapper)

    def _drain_future_exception(fut: asyncio.Future) -> None:
        if fut.cancelled():
            return
        try:
            exc = fut.exception()
        except Exception:
            return
        if exc is not None:
            with lock:
                was_timed_out = state["timed_out"]
            if was_timed_out:
                logger.warning(
                    "%s background future exited after timeout with %s",
                    op_name,
                    type(exc).__name__,
                )

    worker_future.add_done_callback(_drain_future_exception)

    try:
        result = await asyncio.wait_for(asyncio.shield(worker_future), timeout=effective_timeout)
        if cleanup_on_success:
            _cleanup_once()
        _release_semaphore_once()
        return result
    except asyncio.TimeoutError:
        worker_finished_at_boundary = False
        with lock:
            if state["worker_done"]:
                worker_finished_at_boundary = True
            else:
                state["timed_out"] = True

        if worker_finished_at_boundary:
            try:
                result = await worker_future
                if cleanup_on_success:
                    _cleanup_once()
                _release_semaphore_once()
                return result
            except Exception:
                _cleanup_once()
                _release_semaphore_once()
                raise

        logger.warning("%s timed out after %ss", op_name, effective_timeout)
        raise HTTPException(status_code=504, detail=timeout_detail)
    except HTTPException:
        with lock:
            is_timed_out = state["timed_out"]
        if not is_timed_out:
            _cleanup_once()
            _release_semaphore_once()
        raise
    except asyncio.CancelledError:
        with lock:
            done_already = state["worker_done"]
            if not done_already:
                state["timed_out"] = True
        if done_already:
            _cleanup_once()
            _release_semaphore_once()
        raise
    except Exception:
        with lock:
            is_timed_out = state["timed_out"]
        if not is_timed_out:
            _cleanup_once()
            _release_semaphore_once()
        raise


def _prune_expired_jobs_locked(now: float) -> List[Path]:
    """Must be called with JOBS_LOCK held. Evicts expired finished/abandoned jobs."""
    expired_dirs: List[Path] = []
    for jid, job in list(JOBS.items()):
        status = job.get("status")
        ref_time = job.get("finished_at") or job.get("created_at", now)
        age = now - ref_time
        total_age = now - job.get("created_at", now)

        if (status != "processing" and age > config.JOB_TTL_S) or total_age > (config.JOB_TTL_S + config.CONVERSION_TIMEOUT_S):
            JOBS.pop(jid, None)
            jdir = job.get("job_dir")
            if jdir:
                try:
                    ACTIVE_TEMP_DIRS.discard(str(Path(jdir).resolve()))
                except Exception:
                    pass
                expired_dirs.append(Path(jdir))
    return expired_dirs


def try_reserve_conversion_slot() -> bool:
    """Atomically reserve a slot in the bounded conversion queue; return False if full."""
    global ACTIVE_CONVERSION_TASKS
    now = time.time()
    reserved = False
    with JOBS_LOCK:
        expired_dirs = _prune_expired_jobs_locked(now)
        if ACTIVE_CONVERSION_TASKS < config.MAX_CONVERSION_QUEUE and len(JOBS) < config.MAX_STORED_JOBS:
            ACTIVE_CONVERSION_TASKS += 1
            reserved = True
    for d in expired_dirs:
        cleanup(d)
    return reserved


def release_conversion_slot() -> None:
    """Release a reserved slot in the bounded conversion queue."""
    global ACTIVE_CONVERSION_TASKS
    with JOBS_LOCK:
        if ACTIVE_CONVERSION_TASKS > 0:
            ACTIVE_CONVERSION_TASKS -= 1


def cleanup_stale_temp_dirs(max_age_seconds: Optional[float] = None) -> int:
    """Safely purge stale or dead-worker `doompdf_*` directories without deleting live workers' files."""
    threshold_age = config.STALE_STARTUP_TEMP_AGE_S if max_age_seconds is None else max(0.0, float(max_age_seconds))
    now = time.time()

    with JOBS_LOCK:
        expired_dirs = _prune_expired_jobs_locked(now)
        protected_dirs: set[str] = set(ACTIVE_TEMP_DIRS)
        for job in JOBS.values():
            jdir = job.get("job_dir")
            if jdir:
                try:
                    protected_dirs.add(str(Path(jdir).resolve()))
                except Exception:
                    pass

    for p in protected_dirs:
        _refresh_dir_lease(Path(p))

    removed = 0
    for d in expired_dirs:
        if _is_managed_temp_dir(d) and d.exists():
            cleanup(d)
            removed += 1

    temp_base = get_temp_base()
    if not temp_base.exists():
        return removed

    for candidate in temp_base.glob("doompdf_*"):
        try:
            if not _is_managed_temp_dir(candidate) or not candidate.is_dir():
                continue
            resolved = str(candidate.resolve())
            if resolved in protected_dirs:
                continue

            age_s = now - candidate.stat().st_mtime
            owner = _read_owner_file(candidate)
            should_remove = False

            if owner is not None and isinstance(owner.get("pid"), int):
                owner_pid = owner["pid"]
                owner_worker = owner.get("worker_id")
                expires_at = owner.get("expires_at")

                if owner_pid == os.getpid() and owner_worker == WORKER_INSTANCE_ID:
                    # Same process instance, untracked/unprotected leftover
                    should_remove = age_s >= threshold_age
                else:
                    # Another worker process (or prior process whose PID may have been reused)
                    pid_alive = _is_pid_alive(owner_pid)
                    lease_expired = False
                    if expires_at is not None:
                        try:
                            lease_expired = now >= float(expires_at)
                        except (TypeError, ValueError):
                            lease_expired = True

                    if not pid_alive or lease_expired:
                        should_remove = True
                    else:
                        # Live worker owns this directory — never delete it
                        should_remove = False
            else:
                # Legacy or unowned orphan directory (e.g. crash before owner write)
                should_remove = age_s >= threshold_age

            if should_remove:
                shutil.rmtree(candidate, ignore_errors=True)
                removed += 1
        except Exception:
            pass
    return removed


# Background Janitor: purge completed/expired jobs and stale doompdf_* dirs every 60 seconds
def _cleanup_job_entry(job_id: str, job_dir: Optional[Path] = None) -> None:
    """Remove a job from JOBS and purge its temporary directory."""
    with JOBS_LOCK:
        entry = JOBS.pop(job_id, None)
    target_dir = job_dir or (entry.get("job_dir") if entry else None)
    if target_dir:
        cleanup(target_dir)


async def janitor_task():
    while True:
        await asyncio.sleep(60)
        try:
            cleanup_stale_temp_dirs(max_age_seconds=config.JOB_TTL_S)
        except Exception:
            pass
