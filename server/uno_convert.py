"""
On-demand UNO client for converting Word documents to PDF via LibreOffice
on 127.0.0.1:2002 (executed by system python3 with python3-uno).

Spawns soffice only when needed and terminates soffice.bin + cleans
/tmp/lo_profile immediately afterward so idle container RAM stays low (~110 MB).
"""

import gc
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import time
from typing import Optional
import uno
from com.sun.star.beans import PropertyValue

DEFAULT_TIMEOUT_S = 300
LO_PROFILE_DIR = Path("/tmp/lo_profile")
LO_TEMPLATE_DIR = Path("/opt/lo_template_profile")
UNO_STARTUP_TIMEOUT_S = 30.0


def _is_port_open(host: str, port: int, timeout: float = 0.25) -> bool:
    """Return True if a TCP socket is listening on (host, port)."""
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _prepare_lo_profile() -> None:
    """Ensure clean /tmp/lo_profile seeded from /opt/lo_template_profile when available."""
    if LO_TEMPLATE_DIR.exists() and not LO_PROFILE_DIR.exists():
        shutil.copytree(LO_TEMPLATE_DIR, LO_PROFILE_DIR, dirs_exist_ok=True)
    else:
        LO_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        (LO_PROFILE_DIR / ".parentlock").unlink(missing_ok=True)
    except Exception:
        pass


def _spawn_soffice_listener(host: str, port: int, wait_seconds: float = UNO_STARTUP_TIMEOUT_S) -> subprocess.Popen:
    """Launch headless soffice listener on demand and poll port up to 30s until ready."""
    _prepare_lo_profile()
    soffice_cmd = shutil.which("soffice") or "soffice"
    env = os.environ.copy()
    env["HOME"] = "/tmp"
    env["SAL_USE_VCLPLUGIN"] = "svp"
    env["SAL_DISABLESKIA"] = "1"
    env.setdefault("JAVA_HOME", "")

    cmd = [
        soffice_cmd,
        "--headless",
        "--invisible",
        "--nocrashreport",
        "--nodefault",
        "--nofirststartwizard",
        "--nolockcheck",
        "--nologo",
        "--norestore",
        f"-env:UserInstallation=file://{LO_PROFILE_DIR}",
        f"--accept=socket,host={host},port={port};urp;StarOffice.ServiceManager",
    ]
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env=env,
        start_new_session=True,
    )

    deadline = time.monotonic() + wait_seconds
    while time.monotonic() < deadline:
        if _is_port_open(host, port):
            return proc
        if proc.poll() is not None:
            raise RuntimeError(f"soffice exited early with code {proc.returncode} before binding port {port}")
        time.sleep(0.2)

    raise TimeoutError(f"Timed out waiting {wait_seconds}s for soffice listener on {host}:{port}")


def _kill_soffice_bin_via_proc() -> None:
    """Terminate any lingering soffice.bin child processes without requiring procps/pkill."""
    proc_root = Path("/proc")
    if not proc_root.exists():
        return
    my_pid = os.getpid()
    sigkill = getattr(signal, "SIGKILL", signal.SIGTERM)
    for entry in proc_root.iterdir():
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        if pid == my_pid:
            continue
        try:
            comm = (entry / "comm").read_text(encoding="utf-8", errors="ignore").strip()
            cmdline = (entry / "cmdline").read_bytes().replace(b"\x00", b" ").decode("utf-8", errors="ignore")
            if "soffice.bin" in comm or "soffice.bin" in cmdline:
                os.kill(pid, sigkill)
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            continue


def _cleanup_soffice(proc: Optional[subprocess.Popen]) -> None:
    """Terminate spawned soffice process group, force-kill soffice.bin, and clear /tmp/lo_profile."""
    if proc is not None:
        killpg_fn = getattr(os, "killpg", None)
        getpgid_fn = getattr(os, "getpgid", None)
        sigkill = getattr(signal, "SIGKILL", signal.SIGTERM)
        pgid = None
        if killpg_fn is not None and getpgid_fn is not None:
            try:
                pgid = getpgid_fn(proc.pid)
            except Exception:
                pgid = None
        try:
            if pgid is not None and killpg_fn is not None:
                killpg_fn(pgid, signal.SIGTERM)
            else:
                proc.terminate()
            proc.wait(timeout=3)
        except Exception:
            try:
                if pgid is not None and killpg_fn is not None:
                    killpg_fn(pgid, sigkill)
                else:
                    proc.kill()
            except Exception:
                pass
    _kill_soffice_bin_via_proc()
    try:
        subprocess.run(
            ["pkill", "-9", "-f", "soffice.bin"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    except Exception:
        pass
    try:
        shutil.rmtree(LO_PROFILE_DIR, ignore_errors=True)
    except Exception:
        pass


def convert_to_pdf(
    in_path: str,
    out_path: str,
    host: str = "127.0.0.1",
    port: int = 2002,
    spawn_if_needed: Optional[bool] = None,
) -> None:
    if spawn_if_needed is None:
        spawn_if_needed = bool(getattr(uno, "__file__", None))

    spawned_proc: Optional[subprocess.Popen] = None
    doc = None
    try:
        if spawn_if_needed and not _is_port_open(host, port):
            spawned_proc = _spawn_soffice_listener(host, port)

        local_ctx = uno.getComponentContext()
        resolver = local_ctx.ServiceManager.createInstanceWithContext(
            "com.sun.star.bridge.UnoUrlResolver", local_ctx
        )
        ctx = resolver.resolve(
            f"uno:socket,host={host},port={port};urp;StarOffice.ComponentContext"
        )
        desktop = ctx.ServiceManager.createInstanceWithContext(
            "com.sun.star.frame.Desktop", ctx
        )

        in_url = uno.systemPathToFileUrl(os.path.abspath(in_path))
        out_url = uno.systemPathToFileUrl(os.path.abspath(out_path))

        load_props = (
            PropertyValue("Hidden", 0, True, 0),
            PropertyValue("ReadOnly", 0, True, 0),
        )
        doc = desktop.loadComponentFromURL(in_url, "_blank", 0, load_props)
        if doc is None:
            raise RuntimeError(f"LibreOffice failed to open input document: {in_path}")

        is_presentation = os.path.splitext(in_path)[1].lower() in (".ppt", ".pptx")
        try:
            supports_fn = getattr(doc, "supportsService", None)
            if callable(supports_fn) and supports_fn("com.sun.star.presentation.PresentationDocument") is True:
                is_presentation = True
        except Exception:
            pass
        filter_name = "impress_pdf_Export" if is_presentation else "writer_pdf_Export"

        filter_data = (
            PropertyValue("ReduceImageResolution", 0, True, 0),
            PropertyValue("MaxImageResolution", 0, 150, 0),
            PropertyValue("UseLosslessCompression", 0, False, 0),
            PropertyValue("Quality", 0, 85, 0),
        )
        export_props = (
            PropertyValue("FilterName", 0, filter_name, 0),
            PropertyValue("Overwrite", 0, True, 0),
            PropertyValue(
                "FilterData",
                0,
                uno.Any("[]com.sun.star.beans.PropertyValue", filter_data),
                0,
            ),
        )
        doc.storeToURL(out_url, export_props)
    finally:
        if doc is not None:
            try:
                doc.close(True)
            except Exception:
                try:
                    doc.dispose()
                except Exception:
                    pass
        if spawned_proc is not None:
            _cleanup_soffice(spawned_proc)
        gc.collect()


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: uno_convert.py <input_path> <output_pdf_path>", file=sys.stderr)
        sys.exit(2)
    try:
        convert_to_pdf(sys.argv[1], sys.argv[2])
    except Exception as exc:
        print(f"UNO conversion error: {exc}", file=sys.stderr)
        sys.exit(1)
