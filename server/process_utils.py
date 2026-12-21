"""
Subprocess spawning, tracking, Windows Job Object / POSIX PGID process-tree
termination, LibreOffice/UNO helpers, and listener recycling.
"""

import logging
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import time
from typing import Any, Dict, List, Optional

import config

logger = logging.getLogger("doompdf")
_STDLIB_POPEN = subprocess.Popen


def _find_soffice_path() -> Optional[str]:
    """Locate LibreOffice soffice binary across PATH and standard install paths."""
    soffice_path = shutil.which("soffice")
    if soffice_path:
        return soffice_path
    for candidate in (
        "/usr/bin/soffice",
        "/usr/lib/libreoffice/program/soffice",
        "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
        "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    ):
        if os.path.exists(candidate):
            return candidate
    return None


def _is_uno_listener_ready(host: str = config.UNO_HOST, port: int = config.UNO_PORT, timeout: float = 0.25) -> bool:
    """Return True when the background soffice UNO listener is accepting connections."""
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _find_uno_python() -> Optional[str]:
    """Locate Python interpreter with python3-uno (system python3 on Debian/Ubuntu)."""
    for candidate in ("/usr/bin/python3", shutil.which("python3")):
        if candidate and os.path.exists(candidate):
            return candidate
    return None


def _get_windows_kernel32() -> Any:
    """Return kernel32 WinDLL with explicit argtypes/restypes for Job Objects (zero global process scanning)."""
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    class IO_COUNTERS(ctypes.Structure):
        _fields_ = [
            ("ReadOperationCount", ctypes.c_uint64),
            ("WriteOperationCount", ctypes.c_uint64),
            ("OtherOperationCount", ctypes.c_uint64),
            ("ReadTransferCount", ctypes.c_uint64),
            ("WriteTransferCount", ctypes.c_uint64),
            ("OtherTransferCount", ctypes.c_uint64),
        ]

    class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64),
            ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
            ("IoInfo", IO_COUNTERS),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    kernel32._doompdf_ext_limit_cls = JOBOBJECT_EXTENDED_LIMIT_INFORMATION

    kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    kernel32.CreateJobObjectW.restype = ctypes.c_void_p
    kernel32.SetInformationJobObject.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    kernel32.SetInformationJobObject.restype = wintypes.BOOL
    kernel32.AssignProcessToJobObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    kernel32.AssignProcessToJobObject.restype = wintypes.BOOL
    kernel32.TerminateJobObject.argtypes = [ctypes.c_void_p, wintypes.UINT]
    kernel32.TerminateJobObject.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
    kernel32.CloseHandle.restype = wintypes.BOOL
    return kernel32


def _create_windows_kill_on_close_job() -> Optional[int]:
    """Create a Windows Job Object configured to kill all assigned descendants on close/terminate."""
    if os.name != "nt":
        return None
    try:
        import ctypes

        k32 = _get_windows_kernel32()
        job = k32.CreateJobObjectW(None, None)
        if not job:
            return None
        JOB_OBJECT_EXTENDED_LIMIT_INFO_CLASS = 9
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000
        info = k32._doompdf_ext_limit_cls()
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not k32.SetInformationJobObject(job, JOB_OBJECT_EXTENDED_LIMIT_INFO_CLASS, ctypes.byref(info), ctypes.sizeof(info)):
            k32.CloseHandle(job)
            return None
        return int(job)
    except Exception as exc:
        logger.debug("Unable to create Windows Job Object: %s", exc)
        return None


def _get_windows_popen_handle_int(proc: Any) -> Optional[int]:
    """Safely extract numeric Win32 handle from Popen._handle without closing or detaching it.

    On CPython Windows, `Popen._handle` is a `subprocess.Handle(int)` object owned by `Popen`
    whose `__del__` closes the underlying handle. Converting with `int(raw_handle)` (never calling
    `.Detach()` or `.Close()`) preserves `Popen`'s ownership while validating it is still open.
    """
    raw_handle = getattr(proc, "_handle", None)
    if raw_handle is None or isinstance(raw_handle, bool):
        return None
    if getattr(raw_handle, "closed", False):
        return None
    if isinstance(raw_handle, int):
        val = int(raw_handle)
        return val if val > 0 else None
    return None


def _assign_process_to_windows_job(job_handle: Optional[int], proc: subprocess.Popen) -> bool:
    """Assign a newly created (suspended) Popen process to an active Windows Job Object."""
    if os.name != "nt" or not job_handle:
        return False
    raw_handle = _get_windows_popen_handle_int(proc)
    if raw_handle is None:
        return False
    try:
        k32 = _get_windows_kernel32()
        return bool(k32.AssignProcessToJobObject(job_handle, raw_handle))
    except Exception:
        return False


def _resume_windows_process(proc: subprocess.Popen) -> bool:
    """Resume a CREATE_SUSPENDED Windows subprocess strictly via its owned process handle."""
    if os.name != "nt":
        return True
    raw_handle = _get_windows_popen_handle_int(proc)
    if raw_handle is None:
        return False
    try:
        import ctypes

        ntdll = ctypes.WinDLL("ntdll")
        ntdll.NtResumeProcess.argtypes = [ctypes.c_void_p]
        ntdll.NtResumeProcess.restype = ctypes.c_long
        nt_status = int(ntdll.NtResumeProcess(raw_handle))
        return nt_status >= 0
    except Exception as exc:
        logger.warning("Failed to resume Windows subprocess via NtResumeProcess: %s", exc)
        return False


def _close_windows_handle(handle: Optional[int]) -> None:
    """Safely close a Win32 kernel handle."""
    if os.name != "nt" or not handle:
        return
    try:
        k32 = _get_windows_kernel32()
        k32.CloseHandle(handle)
    except Exception:
        pass


def _terminate_windows_job(job_handle: Optional[int], label: str) -> None:
    """Terminate all processes inside a Windows Job Object and release its handle."""
    if os.name != "nt" or not job_handle:
        return
    try:
        k32 = _get_windows_kernel32()
        if not k32.TerminateJobObject(job_handle, 1):
            logger.warning("%s TerminateJobObject failed cleanly", label)
    except Exception as exc:
        logger.warning("%s TerminateJobObject failed: %s", label, exc)
    finally:
        _close_windows_handle(job_handle)


def _cleanup_direct_windows_popen(proc: subprocess.Popen, label: str) -> None:
    """Terminate ONLY the directly owned Popen process and drain/close its pipes without blocking."""
    if proc.poll() is None:
        try:
            proc.kill()
        except (ProcessLookupError, PermissionError):
            if proc.poll() is None:
                logger.warning("%s proc.kill() denied while process still active", label)
        except Exception as exc:
            logger.warning("%s proc.kill() failed: %s", label, exc)
        try:
            proc.wait(timeout=1.5)
        except Exception:
            pass
    try:
        proc.communicate(timeout=3)
    except subprocess.TimeoutExpired:
        logger.warning("%s pipe drain timed out after direct termination", label)
    except Exception as exc:
        logger.warning("%s cleanup pipe drain error: %s", label, exc)


def _find_pgid_member_pids(
    proc_root: Path,
    target_pgid: int,
    owner_uid: Optional[int],
    exclude_pid: Optional[int] = None,
    required_sid: Optional[int] = None,
) -> List[int]:
    """Return active non-zombie PIDs belonging to `target_pgid` (and optional `required_sid`) for this UID."""
    if not proc_root.exists() or target_pgid <= 1:
        return []
    members: List[int] = []
    for entry in proc_root.iterdir():
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        if exclude_pid is not None and pid == exclude_pid:
            continue
        try:
            if owner_uid is not None and entry.stat().st_uid != owner_uid:
                continue
            raw = (entry / "stat").read_text(encoding="utf-8", errors="ignore")
            rparen = raw.rfind(")")
            if rparen == -1:
                continue
            fields = raw[rparen + 2 :].split()
            if len(fields) < 4:
                continue
            state_char = fields[0]
            pgrp = int(fields[2])
            session_id = int(fields[3])
            if state_char in ("Z", "X"):
                continue
            if pgrp != target_pgid:
                continue
            if required_sid is not None and session_id != required_sid:
                continue
            members.append(pid)
        except (FileNotFoundError, ProcessLookupError, PermissionError, ValueError, OSError):
            continue
    return members


def _terminate_posix_pgid(
    pgid: Optional[int],
    label: str,
    required_sid: Optional[int] = None,
) -> None:
    """Safely terminate remaining POSIX process-group members without touching unrelated groups.

    Retention note: retains `pgid`/`sid` captured when spawning with `start_new_session=True`
    so surviving group descendants are still killed after the leader exits. When `/proc` exists,
    verifies UID, PGID, and session ID before signaling so empty/unrelated groups are never signaled.
    Limitation: if all original members exit and the kernel later wraps PIDs to reuse that exact
    `(pgid, sid)` under the same UID (or if a child detaches into a new `setsid()`, handled separately
    for LibreOffice by `_recycle_soffice_listener`), PGID reuse cannot be fully ruled out without `/proc`.
    """
    if os.name == "nt" or pgid is None or pgid <= 1:
        return
    getpgrp_fn = getattr(os, "getpgrp", None)
    if getpgrp_fn is not None:
        try:
            if pgid == getpgrp_fn():
                return
        except Exception:
            pass

    getuid_fn = getattr(os, "getuid", None)
    owner_uid = getuid_fn() if getuid_fn is not None else None
    proc_root = Path("/proc")
    has_proc = proc_root.exists()

    if has_proc:
        members = _find_pgid_member_pids(
            proc_root,
            pgid,
            owner_uid=owner_uid,
            exclude_pid=os.getpid(),
            required_sid=required_sid,
        )
        if not members:
            return

    killpg_fn = getattr(os, "killpg", None)
    if killpg_fn is None:
        return

    try:
        killpg_fn(pgid, signal.SIGTERM)
    except ProcessLookupError:
        return
    except PermissionError as exc:
        logger.warning("%s killpg SIGTERM permission denied for pgid=%s: %s", label, pgid, exc)
        return
    except Exception as exc:
        logger.warning("%s killpg SIGTERM failed for pgid=%s: %s", label, pgid, exc)

    deadline = time.monotonic() + 1.5
    while time.monotonic() < deadline:
        if has_proc:
            if not _find_pgid_member_pids(
                proc_root,
                pgid,
                owner_uid=owner_uid,
                exclude_pid=os.getpid(),
                required_sid=required_sid,
            ):
                return
        else:
            try:
                killpg_fn(pgid, 0)
            except ProcessLookupError:
                return
        time.sleep(0.05)

    try:
        killpg_fn(pgid, getattr(signal, "SIGKILL", signal.SIGTERM))
    except ProcessLookupError:
        return
    except Exception as exc:
        logger.warning("%s killpg SIGKILL failed for pgid=%s: %s", label, pgid, exc)

    kill_deadline = time.monotonic() + 0.5
    while time.monotonic() < kill_deadline:
        if has_proc:
            if not _find_pgid_member_pids(
                proc_root,
                pgid,
                owner_uid=owner_uid,
                exclude_pid=os.getpid(),
                required_sid=required_sid,
            ):
                return
        else:
            try:
                killpg_fn(pgid, 0)
            except ProcessLookupError:
                return
        time.sleep(0.05)


def _spawn_tracked_subprocess(
    cmd: List[str],
    *,
    env: Optional[Dict[str, str]] = None,
    label: str = "subprocess",
) -> tuple[subprocess.Popen, Dict[str, Any]]:
    """Launch subprocess with kernel-tracked process-tree ownership (Win32 suspended+Job / POSIX session)."""
    tracking: Dict[str, Any] = {
        "pgid": None,
        "sid": None,
        "job_handle": None,
    }
    if os.name == "nt":
        is_real_popen = getattr(subprocess, "Popen", None) is _STDLIB_POPEN
        if not is_real_popen:
            # Preserve test mock Popen signatures (no creationflags kwarg on mock stubs)
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
                start_new_session=False,
            )
            return proc, tracking

        job_handle = _create_windows_kill_on_close_job()
        if job_handle is None:
            logger.warning(
                "%s Windows Job Object creation failed; descendant cleanup could not be guaranteed",
                label,
            )
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
                start_new_session=False,
            )
            return proc, tracking

        CREATE_SUSPENDED = getattr(subprocess, "CREATE_SUSPENDED", 0x00000004)
        proc: Optional[subprocess.Popen] = None
        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
                start_new_session=False,
                creationflags=CREATE_SUSPENDED,
            )
        except Exception:
            _close_windows_handle(job_handle)
            raise

        if not _assign_process_to_windows_job(job_handle, proc):
            logger.warning(
                "%s Windows Job Object assignment failed before resume; terminating directly owned "
                "process only (descendant cleanup could not be guaranteed)",
                label,
            )
            _cleanup_direct_windows_popen(proc, label=label)
            _close_windows_handle(job_handle)
            raise OSError(f"{label}: Windows Job Object assignment failed")

        if not _resume_windows_process(proc):
            logger.warning(
                "%s failed to resume suspended Windows subprocess; terminating Job Object and direct process",
                label,
            )
            _terminate_windows_job(job_handle, label=label)
            _cleanup_direct_windows_popen(proc, label=label)
            raise OSError(f"{label}: failed to resume suspended Windows subprocess")

        tracking["job_handle"] = job_handle
    else:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            start_new_session=True,
        )
        raw_pid = getattr(proc, "pid", None)
        if isinstance(raw_pid, int) and raw_pid > 0:
            tracking["pgid"] = raw_pid
            tracking["sid"] = raw_pid
            try:
                tracking["pgid"] = os.getpgid(raw_pid)
                if hasattr(os, "getsid"):
                    tracking["sid"] = os.getsid(raw_pid)
            except Exception:
                pass
    return proc, tracking


def _close_process_tracking(tracking: Dict[str, Any]) -> None:
    """Release tracking handles after normal subprocess exit."""
    job_handle = tracking.pop("job_handle", None)
    if job_handle is not None:
        _close_windows_handle(job_handle)


def _terminate_process_tree(
    proc: Optional[subprocess.Popen],
    label: str = "subprocess",
    pgid: Optional[int] = None,
    sid: Optional[int] = None,
    job_handle: Optional[int] = None,
) -> None:
    """Safely terminate a Popen process and owned descendants even if parent already exited."""
    if proc is None:
        if job_handle is not None:
            _terminate_windows_job(job_handle, label=label)
        return

    raw_pid = getattr(proc, "pid", None)
    pid_int = raw_pid if isinstance(raw_pid, int) and raw_pid > 0 else None

    if os.name == "nt":
        if job_handle is not None:
            _terminate_windows_job(job_handle, label=label)
            try:
                proc.wait(timeout=1.0)
            except Exception:
                pass
        else:
            logger.warning(
                "%s has no active Windows Job Object; terminating directly owned process only "
                "(descendant cleanup could not be guaranteed)",
                label,
            )

        _cleanup_direct_windows_popen(proc, label=label)
        return
    else:
        target_pgid = pgid
        target_sid = sid
        if target_pgid is None and pid_int is not None:
            getpgid_fn = getattr(os, "getpgid", None)
            if proc.poll() is None and getpgid_fn is not None:
                try:
                    target_pgid = getpgid_fn(pid_int)
                except Exception:
                    target_pgid = pid_int
            else:
                target_pgid = pid_int

        # Terminate process group unconditionally when valid (covers surviving children after parent exit)
        _terminate_posix_pgid(target_pgid, label=label, required_sid=target_sid)

        if proc.poll() is None:
            try:
                proc.terminate()
            except ProcessLookupError:
                pass
            except Exception as exc:
                logger.warning("%s proc.terminate() failed: %s", label, exc)
            try:
                proc.wait(timeout=1.5)
            except subprocess.TimeoutExpired:
                pass
            except Exception:
                pass
            if proc.poll() is None:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
                except Exception as exc:
                    logger.warning("%s proc.kill() failed: %s", label, exc)

    # Drain pipes with strict timeout so cleanup never blocks indefinitely
    try:
        proc.communicate(timeout=3)
    except subprocess.TimeoutExpired:
        logger.warning("%s pipe drain timed out after termination", label)
    except Exception as exc:
        logger.warning("%s cleanup pipe drain error: %s", label, exc)


def _remove_uno_profile_if_idle(
    profile_dir: Path,
    worker_exited: bool,
    listener_stopped: bool,
) -> bool:
    """Remove temporary LibreOffice profile only once its process & listener have exited."""
    if not (worker_exited and listener_stopped):
        logger.warning("Skipped %s removal because LibreOffice process is still exiting", profile_dir)
        return False
    try:
        shutil.rmtree(profile_dir)
        return True
    except FileNotFoundError:
        return True
    except Exception as exc:
        logger.warning("Failed to remove %s after timeout: %s", profile_dir, exc)
        return False


class ProcScanError(OSError):
    """Raised when `/proc` is missing, inaccessible, or only partially readable."""


def _read_proc_snapshot(
    entry: Path,
    *,
    uid: Optional[int] = None,
    raise_on_access_error: bool = False,
) -> Optional[Dict[str, Any]]:
    """Read UID, state, starttime, comm, and cmdline from a single `/proc/<pid>` directory."""
    try:
        resolved_uid = entry.stat().st_uid if uid is None else uid
        comm = (entry / "comm").read_text(encoding="utf-8", errors="ignore").strip()
        cmdline = (entry / "cmdline").read_bytes().replace(b"\x00", b" ").decode("utf-8", errors="ignore")
    except (FileNotFoundError, ProcessLookupError):
        return None
    except (PermissionError, OSError):
        if raise_on_access_error:
            raise
        return None

    state_char = ""
    starttime: Optional[str] = None
    stat_path = entry / "stat"
    try:
        raw_stat = stat_path.read_text(encoding="utf-8", errors="ignore")
    except (FileNotFoundError, ProcessLookupError):
        raw_stat = ""
    except (PermissionError, OSError):
        if raise_on_access_error:
            raise
        return None

    if raw_stat:
        rparen = raw_stat.rfind(")")
        if rparen != -1:
            fields = raw_stat[rparen + 2 :].split()
            if len(fields) >= 1:
                state_char = fields[0]
            if len(fields) >= 20:
                # Field 22 in /proc/<pid>/stat (index 19 after ') ') is immutable per process instance
                starttime = fields[19]

    return {
        "pid": int(entry.name),
        "uid": resolved_uid,
        "comm": comm,
        "cmdline": cmdline,
        "state": state_char,
        "starttime": starttime,
    }


def _snapshot_matches_target(
    proc_root: Path,
    target: Dict[str, Any],
    *,
    require_live: bool = True,
    raise_on_access_error: bool = False,
) -> bool:
    """Return True strictly when `/proc/<pid>` still represents the exact original process instance."""
    cur = _read_proc_snapshot(
        proc_root / str(target["pid"]),
        raise_on_access_error=raise_on_access_error,
    )
    if cur is None:
        return False
    if require_live and cur["state"] in ("Z", "X"):
        return False
    if cur["uid"] != target["uid"]:
        return False
    if cur["comm"] != target["comm"]:
        return False
    if target["starttime"] is not None:
        if cur["starttime"] != target["starttime"]:
            return False
    elif cur["cmdline"] != target["cmdline"]:
        return False
    return True


def _find_doompdf_libreoffice_targets(
    proc_root: Path,
    owner_uid: Optional[int],
    profile_dir: Optional[Path] = None,
    exclude_pid: Optional[int] = None,
) -> List[Dict[str, Any]]:
    """Identify LibreOffice targets owned by this user & DOOM PDF workflow with immutable identity data.

    Raises ProcScanError if `proc_root` is missing/inaccessible or any owned/unidentified entry
    cannot be read completely due to permission or I/O errors (so incomplete scans never look empty).
    """
    try:
        if not proc_root.exists() or not proc_root.is_dir():
            raise ProcScanError(f"{proc_root} is missing or not a directory")
        entries = list(proc_root.iterdir())
    except ProcScanError:
        raise
    except (FileNotFoundError, PermissionError, OSError) as exc:
        raise ProcScanError(f"Unable to scan {proc_root}: {exc}") from exc

    uno_socket_marker = f"socket,host={config.UNO_HOST},port={config.UNO_PORT};urp;StarOffice.ServiceManager"
    target_profile_marker = (
        f"UserInstallation=file://{profile_dir.as_posix()}"
        if profile_dir is not None
        else "UserInstallation=file:///tmp/lo_profile"
    )
    matched: List[Dict[str, Any]] = []

    for entry in entries:
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        if exclude_pid is not None and pid == exclude_pid:
            continue
        try:
            entry_uid = entry.stat().st_uid
        except (FileNotFoundError, ProcessLookupError):
            continue
        except (PermissionError, OSError) as exc:
            raise ProcScanError(f"Incomplete /proc scan reading {entry}: {exc}") from exc

        if owner_uid is not None and entry_uid != owner_uid:
            continue

        try:
            snap = _read_proc_snapshot(entry, uid=entry_uid, raise_on_access_error=True)
        except (PermissionError, OSError) as exc:
            raise ProcScanError(f"Incomplete /proc scan reading {entry}: {exc}") from exc

        if snap is None:
            continue
        if snap["state"] in ("Z", "X"):
            continue

        comm = snap["comm"]
        cmdline = snap["cmdline"]
        is_lo_binary = (
            comm in ("soffice.bin", "oosplash", "oosplash.bin")
            or "/libreoffice/program/soffice.bin" in cmdline
            or "/libreoffice/program/oosplash" in cmdline
        )
        if not is_lo_binary:
            continue

        if profile_dir is not None:
            is_workflow_owned = target_profile_marker in cmdline
        else:
            is_workflow_owned = (
                target_profile_marker in cmdline
                or uno_socket_marker in cmdline
            )

        if is_workflow_owned:
            matched.append(snap)

    return matched


def _find_doompdf_libreoffice_pids(
    proc_root: Path,
    owner_uid: Optional[int],
    profile_dir: Optional[Path] = None,
    exclude_pid: Optional[int] = None,
) -> List[int]:
    """Identify only LibreOffice (soffice.bin / oosplash) PIDs owned by this user & DOOM PDF workflow."""
    return [
        target["pid"]
        for target in _find_doompdf_libreoffice_targets(
            proc_root,
            owner_uid=owner_uid,
            profile_dir=profile_dir,
            exclude_pid=exclude_pid,
        )
    ]


def _try_uno_convert(in_path: Path, out_pdf: Path, timeout: float = config.CONVERSION_TIMEOUT_S) -> bool:
    """Convert via UNO helper on 127.0.0.1:2002 (launches LibreOffice on demand)."""
    if not config.UNO_CONVERT_SCRIPT.exists():
        return False
    uno_python = _find_uno_python()
    if not uno_python:
        return False

    t0 = time.monotonic()
    logger.info("uno_convert started: input=%s (elapsed=0.00s)", in_path.name)
    proc: Optional[subprocess.Popen] = None
    tracking: Dict[str, Any] = {}
    try:
        proc, tracking = _spawn_tracked_subprocess(
            [uno_python, str(config.UNO_CONVERT_SCRIPT), str(in_path), str(out_pdf)],
            label="uno_convert",
        )
    except OSError as exc:
        logger.warning("uno_convert failed to launch (%s); falling back to direct soffice", exc)
        return False

    try:
        _, stderr_bytes = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        elapsed = time.monotonic() - t0
        logger.error("uno_convert timed out after %.2fs (limit=%ss)", elapsed, timeout)
        _terminate_process_tree(
            proc,
            label="uno_convert",
            pgid=tracking.pop("pgid", None),
            sid=tracking.pop("sid", None),
            job_handle=tracking.pop("job_handle", None),
        )
        uno_profile = Path("/tmp/lo_profile")
        listener_stopped = _recycle_soffice_listener(
            profile_dir=uno_profile if os.name != "nt" else None,
            reason="uno_convert timeout",
        )
        if os.name != "nt":
            _remove_uno_profile_if_idle(
                uno_profile,
                worker_exited=(proc.poll() is not None),
                listener_stopped=listener_stopped,
            )
        raise TimeoutError(f"LibreOffice conversion timed out after {timeout} seconds.")
    except OSError as exc:
        _terminate_process_tree(
            proc,
            label="uno_convert",
            pgid=tracking.pop("pgid", None),
            sid=tracking.pop("sid", None),
            job_handle=tracking.pop("job_handle", None),
        )
        logger.warning("uno_convert I/O failure (%s); falling back to direct soffice", exc)
        return False
    finally:
        _close_process_tracking(tracking)

    elapsed = time.monotonic() - t0
    if proc.returncode == 0 and out_pdf.exists() and out_pdf.stat().st_size > 0:
        logger.info("uno_convert finished: returncode=0 elapsed=%.2fs", elapsed)
        return True

    err_msg = (stderr_bytes or b"").decode("utf-8", errors="ignore").strip()
    logger.warning(
        "uno_convert failed (code=%s, elapsed=%.2fs): %s; falling back to direct soffice",
        proc.returncode,
        elapsed,
        err_msg[:300],
    )
    return False


def _run_soffice_convert(soffice_cmd: str, job_dir: Path, in_path: Path) -> Path:
    """Synchronous worker executed via single-worker ThreadPoolExecutor."""
    out_pdf = job_dir / f"{in_path.stem}.pdf"
    if _try_uno_convert(in_path, out_pdf, timeout=config.CONVERSION_TIMEOUT_S):
        return out_pdf

    lo_profile_dir = job_dir / "lo_profile"
    if config.LO_TEMPLATE_PROFILE.exists():
        shutil.copytree(config.LO_TEMPLATE_PROFILE, lo_profile_dir, dirs_exist_ok=True)
    else:
        lo_profile_dir.mkdir(parents=True, exist_ok=True)

    user_install_uri = (
        f"file://{job_dir}/lo_profile"
        if os.name != "nt"
        else lo_profile_dir.as_uri()
    )

    cmd = [
        soffice_cmd,
        "--headless",
        "--invisible",
        "--nologo",
        "--nodefault",
        "--nofirststartwizard",
        "--nolockcheck",
        "--norestore",
        f"-env:UserInstallation={user_install_uri}",
        "--convert-to",
        "pdf",
        "--outdir",
        str(job_dir),
        str(in_path),
    ]

    env = {
        **os.environ,
        "SAL_USE_VCLPLUGIN": "svp",
        "SAL_DISABLESKIA": "1",
        "HOME": "/tmp" if os.name != "nt" else str(job_dir),
    }

    # Process execution with 300s timeout
    t0 = time.monotonic()
    logger.info("soffice started: input=%s (elapsed=0.00s)", in_path.name)
    proc: Optional[subprocess.Popen] = None
    tracking: Dict[str, Any] = {}
    try:
        proc, tracking = _spawn_tracked_subprocess(cmd, env=env, label="soffice")
    except OSError as exc:
        logger.error("soffice failed to start securely: %s", exc)
        raise RuntimeError("LibreOffice failed to start.")

    try:
        _, stderr = proc.communicate(timeout=config.CONVERSION_TIMEOUT_S)
    except subprocess.TimeoutExpired:
        elapsed = time.monotonic() - t0
        logger.error("soffice timed out after %.2fs (limit=%ss)", elapsed, config.CONVERSION_TIMEOUT_S)
        _terminate_process_tree(
            proc,
            label="soffice",
            pgid=tracking.pop("pgid", None),
            sid=tracking.pop("sid", None),
            job_handle=tracking.pop("job_handle", None),
        )
        raise TimeoutError(f"LibreOffice conversion timed out after {config.CONVERSION_TIMEOUT_S} seconds.")
    finally:
        _close_process_tracking(tracking)

    elapsed = time.monotonic() - t0
    logger.info("soffice finished: returncode=%s elapsed=%.2fs", proc.returncode, elapsed)

    if proc.returncode != 0:
        err_msg = (stderr or b"").decode("utf-8", errors="ignore")
        raise RuntimeError(f"LibreOffice failed (code {proc.returncode}): {err_msg[:400]}")

    out_pdf = job_dir / f"{in_path.stem}.pdf"
    if not out_pdf.exists() or out_pdf.stat().st_size == 0:
        # Fallback search for any generated pdf
        pdfs = list(job_dir.glob("*.pdf"))
        if pdfs and pdfs[0].stat().st_size > 0:
            out_pdf = pdfs[0]
        else:
            raise RuntimeError("LibreOffice produced an empty or missing PDF file.")

    return out_pdf


def _is_recycled_target_alive(
    proc_root: Path,
    item: Dict[str, Any],
    pidfd_send_fn: Any,
) -> bool:
    """Return True if the exact original process is still running or its `/proc` status is unreadable."""
    target = item["target"]
    pidfd = item.get("pidfd")
    if pidfd is not None and pidfd_send_fn is not None:
        try:
            pidfd_send_fn(pidfd, 0)
        except ProcessLookupError:
            return False
        except OSError:
            # PermissionError / ENOSYS / seccomp block cannot prove exit; verify via /proc identity
            try:
                return _snapshot_matches_target(
                    proc_root,
                    target,
                    require_live=True,
                    raise_on_access_error=True,
                )
            except (PermissionError, OSError):
                return True
        # pidfd_send_signal(pidfd, 0) returns success while exited until reaped: check zombie state too
        cur = _read_proc_snapshot(proc_root / str(target["pid"]))
        if cur is not None and (target["starttime"] is None or cur["starttime"] == target["starttime"]):
            if cur["state"] in ("Z", "X"):
                return False
        return True

    try:
        return _snapshot_matches_target(
            proc_root,
            target,
            require_live=True,
            raise_on_access_error=True,
        )
    except (PermissionError, OSError):
        return True


def _send_identity_verified_kill(
    proc_root: Path,
    target: Dict[str, Any],
    sig: int,
    sig_name: str,
) -> str:
    """Verify original `/proc` identity/starttime then signal via `os.kill`.

    Returns:
        "sent": signal delivered to verified original process
        "exited": original process already exited or PID was reused (not signaled)
        "unresolved": `/proc` identity unreadable or `os.kill` raised PermissionError/OSError
    """
    pid = target["pid"]
    try:
        matched = _snapshot_matches_target(
            proc_root,
            target,
            require_live=True,
            raise_on_access_error=True,
        )
    except (PermissionError, OSError) as exc:
        logger.warning("Cannot verify LibreOffice pid=%s identity in %s (%s); skipping %s", pid, proc_root, exc, sig_name)
        return "unresolved"
    if not matched:
        logger.warning("Skipping %s for pid=%s: original process exited or PID was reused", sig_name, pid)
        return "exited"
    try:
        os.kill(pid, sig)
        return "sent"
    except ProcessLookupError:
        return "exited"
    except (PermissionError, OSError) as exc:
        logger.warning("Failed sending %s to LibreOffice pid=%s via os.kill: %s", sig_name, pid, exc)
        return "unresolved"


def _recycle_soffice_listener(
    profile_dir: Optional[Path] = None,
    reason: str = "heavy (>2 MB) conversion",
    _proc_root: Optional[Path] = None,
    _platform_name: Optional[str] = None,
    _owner_uid: Optional[int] = None,
) -> bool:
    """Terminate DOOM PDF's own UNO/profile LibreOffice processes with PID-reuse protection."""
    active_os = os.name if _platform_name is None else _platform_name
    if active_os == "nt":
        return True
    tracked_targets: List[Dict[str, Any]] = []
    unresolved_pids: set[int] = set()
    active_pidfds: set[int] = set()

    def _close_pidfd(fd: Optional[int]) -> None:
        if fd is None or fd not in active_pidfds:
            return
        active_pidfds.discard(fd)
        try:
            os.close(fd)
        except OSError:
            pass

    try:
        proc_root = _proc_root or Path("/proc")
        if _owner_uid is not None:
            owner_uid: Optional[int] = _owner_uid
        else:
            getuid_fn = getattr(os, "getuid", None)
            owner_uid = getuid_fn() if getuid_fn is not None else None

        try:
            targets = _find_doompdf_libreoffice_targets(
                proc_root,
                owner_uid=owner_uid,
                profile_dir=profile_dir,
                exclude_pid=os.getpid(),
            )
        except ProcScanError as exc:
            logger.warning(
                "Cannot verify DOOM PDF LibreOffice listener termination: %s (%s)",
                exc,
                reason,
            )
            return False
        if not targets:
            return True

        pidfd_open_fn = getattr(os, "pidfd_open", None)
        pidfd_send_fn = getattr(signal, "pidfd_send_signal", None)
        can_use_pidfd = callable(pidfd_open_fn) and callable(pidfd_send_fn)
        sigterm = getattr(signal, "SIGTERM", 15)
        sigkill = getattr(signal, "SIGKILL", 9)

        for target in targets:
            pid = target["pid"]
            pidfd: Optional[int] = None
            if can_use_pidfd:
                try:
                    pidfd = pidfd_open_fn(pid, 0)
                    active_pidfds.add(pidfd)
                    # Confirm pinned pidfd matches the scanned starttime/identity (guards scan->open race)
                    if not _snapshot_matches_target(proc_root, target, require_live=False):
                        logger.warning("Skipping pid=%s before SIGTERM: process identity changed during scan", pid)
                        _close_pidfd(pidfd)
                        continue
                except ProcessLookupError:
                    continue
                except (PermissionError, OSError) as exc:
                    logger.debug("pidfd_open unavailable for pid=%s (%s); using starttime/identity guard", pid, exc)
                    pidfd = None

            if pidfd is not None:
                try:
                    pidfd_send_fn(pidfd, sigterm)
                    tracked_targets.append({"target": target, "pidfd": pidfd})
                except ProcessLookupError:
                    _close_pidfd(pidfd)
                except (PermissionError, OSError) as exc:
                    logger.warning(
                        "pidfd_send_signal(SIGTERM) failed for LibreOffice pid=%s (%s); trying revalidated os.kill fallback",
                        pid,
                        exc,
                    )
                    _close_pidfd(pidfd)
                    outcome = _send_identity_verified_kill(proc_root, target, sigterm, "SIGTERM")
                    if outcome == "sent":
                        tracked_targets.append({"target": target, "pidfd": None})
                    elif outcome == "unresolved":
                        unresolved_pids.add(pid)
            else:
                outcome = _send_identity_verified_kill(proc_root, target, sigterm, "SIGTERM")
                if outcome == "sent":
                    tracked_targets.append({"target": target, "pidfd": None})
                elif outcome == "unresolved":
                    unresolved_pids.add(pid)

        if not tracked_targets:
            if unresolved_pids:
                logger.warning(
                    "Unable to confirm termination of DOOM PDF LibreOffice process(es) %s (%s)",
                    sorted(unresolved_pids),
                    reason,
                )
                return False
            return True

        deadline = time.monotonic() + 1.0
        for item in tracked_targets:
            while time.monotonic() < deadline and _is_recycled_target_alive(proc_root, item, pidfd_send_fn):
                time.sleep(0.05)

            if not _is_recycled_target_alive(proc_root, item, pidfd_send_fn):
                continue

            pid = item["target"]["pid"]
            pidfd = item["pidfd"]
            if pidfd is not None:
                try:
                    pidfd_send_fn(pidfd, sigkill)
                except ProcessLookupError:
                    _close_pidfd(pidfd)
                    item["pidfd"] = None
                except (PermissionError, OSError) as exc:
                    logger.warning(
                        "pidfd_send_signal(SIGKILL) failed for LibreOffice pid=%s (%s); trying revalidated os.kill fallback",
                        pid,
                        exc,
                    )
                    _close_pidfd(pidfd)
                    item["pidfd"] = None
                    outcome = _send_identity_verified_kill(proc_root, item["target"], sigkill, "SIGKILL")
                    if outcome == "unresolved":
                        unresolved_pids.add(pid)
            else:
                outcome = _send_identity_verified_kill(proc_root, item["target"], sigkill, "SIGKILL")
                if outcome == "unresolved":
                    unresolved_pids.add(pid)

        kill_deadline = time.monotonic() + 1.0
        still_alive = [
            item["target"]["pid"]
            for item in tracked_targets
            if _is_recycled_target_alive(proc_root, item, pidfd_send_fn)
        ]
        while still_alive and time.monotonic() < kill_deadline:
            time.sleep(0.05)
            still_alive = [
                item["target"]["pid"]
                for item in tracked_targets
                if _is_recycled_target_alive(proc_root, item, pidfd_send_fn)
            ]

        recycled_pids = [item["target"]["pid"] for item in tracked_targets]
        logger.info("Recycled DOOM PDF LibreOffice process(es) %s (%s)", recycled_pids, reason)
        if still_alive or unresolved_pids:
            if still_alive:
                logger.warning("LibreOffice process(es) still exiting after SIGKILL: %s", still_alive)
            if unresolved_pids:
                logger.warning(
                    "LibreOffice process(es) had unverified termination (permission/OS error): %s",
                    sorted(unresolved_pids),
                )
            return False
        return True
    except Exception as exc:
        logger.warning("Failed to recycle DOOM PDF LibreOffice listener: %s", exc)
        return False
    finally:
        for fd in list(active_pidfds):
            _close_pidfd(fd)


