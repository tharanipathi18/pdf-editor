"""
DOOM PDF Server API Test Suite
==============================
Verifies:
  1. GET /health probe returns 200 and version 2.0.0
  2. >50 MB upload returns 413
  3. Magic bytes validation returns 415 on mismatch
  4. Semaphore concurrency queueing
  5. PDF inspection & vector text edit application
"""

import io
import json
import re
import sys
from pathlib import Path
from fastapi.testclient import TestClient
import pymupdf as fitz

SERVER_DIR = str(Path(__file__).resolve().parent)
if SERVER_DIR not in sys.path:
    sys.path.insert(0, SERVER_DIR)

from app import app, MAX_UPLOAD

client = TestClient(app)

def create_sample_pdf() -> bytes:
    """Create a minimal valid PDF in memory."""
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((50, 100), "DOOM PDF Sovereign Test", fontsize=14)
    data = doc.tobytes()
    doc.close()
    return data

def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["version"] == "2.0.0"
    assert "engines" in data
    for head_path in ("/", "/health"):
        head_res = client.head(head_path)
        assert head_res.status_code == 200, f"HEAD {head_path} returned {head_res.status_code}"
    print("✓ Health endpoint (GET + HEAD / and /health) OK")

def test_magic_bytes_validation_mismatch():
    # Sending fake docx with non-zip bytes
    fake_docx = b"NOT_A_VALID_DOCX_FILE"
    res = client.post(
        "/api/word-to-pdf",
        files={"file": ("test.docx", io.BytesIO(fake_docx), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")}
    )
    assert res.status_code == 415
    assert "magic bytes" in res.json()["detail"].lower()

    # Sending fake pdf with non-pdf bytes
    fake_pdf = b"NOT_A_VALID_PDF_HEADER"
    res = client.post(
        "/api/pdf-to-word",
        files={"file": ("test.pdf", io.BytesIO(fake_pdf), "application/pdf")}
    )
    assert res.status_code == 415
    assert "magic bytes" in res.json()["detail"].lower()
    print("✓ Magic bytes validation OK (415 returned on mismatch)")

def test_oversized_upload_413():
    # Stream bytes slightly larger than 50MB limit
    oversized = b"%PDF-" + b"0" * (MAX_UPLOAD + 1024)
    res = client.post(
        "/api/inspect-pdf",
        files={"file": ("large.pdf", io.BytesIO(oversized), "application/pdf")}
    )
    assert res.status_code == 413
    assert "50 mb" in res.json()["detail"].lower()
    print("✓ Oversized file check OK (413 returned on >50MB)")

def test_inspect_pdf():
    pdf_bytes = create_sample_pdf()
    res = client.post(
        "/api/inspect-pdf",
        files={"file": ("sample.pdf", io.BytesIO(pdf_bytes), "application/pdf")}
    )
    assert res.status_code == 200
    data = res.json()
    assert "pages" in data
    assert len(data["pages"]) == 1
    page0 = data["pages"][0]
    assert "preview" in page0
    assert page0["preview"].startswith("data:image/png;base64,")
    assert "spans" in page0
    assert len(page0["spans"]) >= 1
    assert "DOOM PDF Sovereign Test" in page0["spans"][0]["text"]
    print("✓ PDF inspection OK (144 DPI preview + structured spans returned)")

def test_apply_pdf_edits():
    pdf_bytes = create_sample_pdf()
    edits = [
        {
            "page": 0,
            "orig_bbox": [48, 85, 250, 110],
            "new_text": "DOOM PDF Hybrid Architecture Active",
            "fontsize": 14,
            "color": "#10B981",
            "bg_color": "#FFFFFF",
            "is_new": False
        }
    ]
    res = client.post(
        "/api/apply-pdf-edits",
        files={"file": ("sample.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
        data={"edits": json.dumps(edits)}
    )
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/pdf"
    
    # Read output PDF and verify new text
    edited_doc = fitz.open(stream=res.content, filetype="pdf")
    page_text = edited_doc[0].get_text()
    edited_doc.close()
    assert "DOOM PDF Hybrid Architecture Active" in page_text
    print("✓ Direct PDF Text Editor apply-edits OK (redact and reinsert verified)")

def test_concurrency_queue():
    import concurrent.futures
    pdf_bytes = create_sample_pdf()

    with TestClient(app) as shared_client:
        def post_job(idx):
            return shared_client.post(
                "/api/inspect-pdf",
                files={"file": (f"sample_{idx}.pdf", io.BytesIO(pdf_bytes), "application/pdf")}
            )

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
            futures = [executor.submit(post_job, i) for i in range(4)]
            results = [f.result() for f in futures]

    for r in results:
        assert r.status_code == 200
    print("✓ 4 simultaneous requests successfully queued and processed via Semaphore(1)")

def test_soffice_convert_flags_env_and_timeout():
    import logging
    import tempfile
    from typing import Any, Dict, List, Optional
    from unittest.mock import patch
    from app import _run_soffice_convert, semaphore

    assert semaphore._value == 1

    captured_cmd: List[str] = []
    captured_env: Dict[str, str] = {}
    captured_timeout: Optional[float] = None

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_root = Path(tmpdir)
        template_profile = tmp_root / "lo_template_profile"
        (template_profile / "user").mkdir(parents=True)
        (template_profile / "user" / "registrymodifications.xcu").write_text("<oor:items/>", encoding="utf-8")

        job_dir = tmp_root / "job"
        job_dir.mkdir()
        in_path = job_dir / "input.docx"
        in_path.write_bytes(b"PK\x03\x04dummy")

        class DummyProc:
            def __init__(
                self,
                cmd: List[str],
                stdout: Any,
                stderr: Any,
                env: Dict[str, str],
                start_new_session: bool,
            ) -> None:
                captured_cmd.extend(cmd)
                captured_env.update(env)
                self.returncode = 0

            def communicate(self, timeout: Optional[float] = None) -> tuple[bytes, bytes]:
                nonlocal captured_timeout
                captured_timeout = timeout
                (job_dir / "input.pdf").write_bytes(b"%PDF-1.4 test")
                return b"", b""

        log_records: List[str] = []

        class ListHandler(logging.Handler):
            def emit(self, record: logging.LogRecord) -> None:
                log_records.append(self.format(record))

        logger = logging.getLogger("doompdf")
        handler = ListHandler()
        logger.addHandler(handler)
        try:
            with patch("config.LO_TEMPLATE_PROFILE", template_profile), patch("process_utils._try_uno_convert", return_value=False), patch("process_utils.subprocess.Popen", side_effect=DummyProc):
                out_pdf = _run_soffice_convert("soffice", job_dir, in_path)
        finally:
            logger.removeHandler(handler)

        assert (job_dir / "lo_profile" / "user" / "registrymodifications.xcu").exists()
        assert out_pdf.name == "input.pdf"
        for flag in [
            "--headless",
            "--invisible",
            "--nologo",
            "--nodefault",
            "--nofirststartwizard",
            "--nolockcheck",
            "--norestore",
            "--convert-to",
            "pdf",
        ]:
            assert flag in captured_cmd, f"Missing flag {flag}"
        assert any(arg.startswith("-env:UserInstallation=file://") and arg.endswith("/lo_profile") for arg in captured_cmd)
        assert captured_env["SAL_USE_VCLPLUGIN"] == "svp"
        assert captured_env["SAL_DISABLESKIA"] == "1"
        assert captured_timeout == 300
        assert any("soffice started" in msg and "elapsed=" in msg for msg in log_records)
        assert any("soffice finished" in msg and "elapsed=" in msg for msg in log_records)

    print("✓ LibreOffice soffice flags, env vars, 300s timeout, and elapsed logging OK")

def test_async_jobs_and_chunked_pdf_to_word():
    import time
    from unittest.mock import patch
    from app import JOBS

    # Build a 12-page PDF so 10-page chunking runs 2 chunks (10 + 2)
    doc = fitz.open()
    for idx in range(12):
        page = doc.new_page(width=595, height=842)
        page.insert_text((50, 100), f"DOOM PDF Chunk Test Page {idx + 1}", fontsize=14)
    pdf_bytes = doc.tobytes()
    doc.close()

    with TestClient(app) as c:
        # 1. Unknown job returns 404
        res_404 = c.get("/api/jobs/does_not_exist")
        assert res_404.status_code == 404

        # 2. Enqueue PDF -> Word async job
        enqueue_res = c.post(
            "/api/pdf-to-word",
            files={"file": ("multi_12p.pdf", io.BytesIO(pdf_bytes), "application/pdf")}
        )
        assert enqueue_res.status_code == 202
        payload = enqueue_res.json()
        job_id = payload["job_id"]
        assert payload["status"] == "processing"

        # Poll until done
        status_data = None
        for _ in range(100):
            poll_res = c.get(f"/api/jobs/{job_id}")
            assert poll_res.status_code == 200
            status_data = poll_res.json()
            if status_data["status"] != "processing":
                break
            time.sleep(0.1)

        assert status_data is not None and status_data["status"] == "done", status_data
        job_dir = JOBS[job_id]["job_dir"]
        assert isinstance(job_dir, Path)

        dl_res = c.get(f"/api/jobs/{job_id}/download")
        assert dl_res.status_code == 200
        assert "application/vnd.openxmlformats-officedocument.wordprocessingml.document" in dl_res.headers["content-type"]
        assert dl_res.content.startswith(b"PK\x03\x04")
        assert not job_dir.exists()
        assert job_id not in JOBS

        # 3. Enqueue Word -> PDF async job (mocked soffice execution)
        def fake_soffice_convert(soffice_cmd: str, jdir: Path, in_path: Path) -> Path:
            out_pdf = jdir / "input.pdf"
            out_pdf.write_bytes(b"%PDF-1.4\n%%EOF\n")
            return out_pdf

        with patch("process_utils.shutil.which", return_value="soffice"), patch("process_utils._run_soffice_convert", side_effect=fake_soffice_convert):
            w2p_res = c.post(
                "/api/word-to-pdf",
                files={"file": ("sample.docx", io.BytesIO(b"PK\x03\x04fake_docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")}
            )
            assert w2p_res.status_code == 202
            w2p_job_id = w2p_res.json()["job_id"]

            w2p_poll_res = None
            for _ in range(50):
                w2p_poll_res = c.get(f"/api/jobs/{w2p_job_id}")
                assert w2p_poll_res.status_code == 200
                if w2p_poll_res.json()["status"] != "processing":
                    break
                time.sleep(0.05)

            assert w2p_poll_res is not None and w2p_poll_res.json()["status"] == "done"
            w2p_dl = c.get(f"/api/jobs/{w2p_job_id}/download")
            assert w2p_dl.status_code == 200
            assert w2p_dl.content.startswith(b"%PDF-")

    print("✓ Async 202 job queue, polling, download cleanup, and 10-page chunked pdf2docx OK")

def test_memory_optimizations():
    import shutil
    import subprocess
    import tempfile
    import types
    from unittest.mock import MagicMock, patch
    from app import LARGE_DOCX_RECYCLE_BYTES, _word_to_pdf_job, JOBS, JOBS_LOCK

    # 1. Verify lazy imports: importing app in a fresh Python process does not load pymupdf or pdf2docx
    probe = subprocess.run(
        [
            sys.executable,
            "-c",
            "import sys; sys.path.insert(0, r'" + SERVER_DIR + "'); import app; "
            "assert 'pymupdf' not in sys.modules and 'fitz' not in sys.modules, 'pymupdf eagerly imported'; "
            "assert 'pdf2docx' not in sys.modules, 'pdf2docx eagerly imported'",
        ],
        capture_output=True,
        text=True,
    )
    assert probe.returncode == 0, probe.stderr

    # 2. Verify >2 MB docx triggers _recycle_soffice_listener while small docx does not
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        small_in = tmp_path / "small.docx"
        small_in.write_bytes(b"PK\x03\x04" + b"0" * 100)
        large_in = tmp_path / "large.docx"
        large_in.write_bytes(b"PK\x03\x04" + b"0" * (LARGE_DOCX_RECYCLE_BYTES + 1024))

        def fake_convert(cmd: str, jdir: Path, in_p: Path) -> Path:
            out_p = jdir / f"{in_p.stem}.pdf"
            out_p.write_bytes(b"%PDF-1.4\n%%EOF\n")
            return out_p

        with JOBS_LOCK:
            JOBS["small_job"] = {"status": "processing", "output_path": None, "finished_at": None}
            JOBS["large_job"] = {"status": "processing", "output_path": None, "finished_at": None}

        try:
            with patch("process_utils._run_soffice_convert", side_effect=fake_convert), patch("process_utils._recycle_soffice_listener") as mock_recycle:
                _word_to_pdf_job("small_job", "soffice", tmp_path, small_in)
                assert mock_recycle.call_count == 0
                _word_to_pdf_job("large_job", "soffice", tmp_path, large_in)
                assert mock_recycle.call_count == 1
        finally:
            with JOBS_LOCK:
                JOBS.pop("small_job", None)
                JOBS.pop("large_job", None)

    # 3. Verify uno_convert configures writer_pdf_Export FilterData (150 DPI, Quality 85)
    fake_uno = types.ModuleType("uno")
    fake_uno.getComponentContext = MagicMock()  # type: ignore[attr-defined]
    fake_uno.systemPathToFileUrl = lambda p: f"file://{p}"  # type: ignore[attr-defined]
    fake_uno.Any = lambda t, v: (t, v)  # type: ignore[attr-defined]

    class FakePropertyValue:
        def __init__(self, Name="", Handle=0, Value=None, State=0):
            self.Name = Name
            self.Handle = Handle
            self.Value = Value
            self.State = State

    fake_com = types.ModuleType("com")
    fake_sun = types.ModuleType("com.sun")
    fake_star = types.ModuleType("com.sun.star")
    fake_beans = types.ModuleType("com.sun.star.beans")
    fake_beans.PropertyValue = FakePropertyValue  # type: ignore[attr-defined]

    with patch.dict(
        sys.modules,
        {
            "uno": fake_uno,
            "com": fake_com,
            "com.sun": fake_sun,
            "com.sun.star": fake_star,
            "com.sun.star.beans": fake_beans,
        },
    ):
        import importlib
        import uno_convert

        importlib.reload(uno_convert)
        mock_doc = MagicMock()
        mock_desktop = MagicMock()
        mock_desktop.loadComponentFromURL.return_value = mock_doc
        mock_ctx = MagicMock()
        mock_ctx.ServiceManager.createInstanceWithContext.return_value = mock_desktop
        mock_resolver = MagicMock()
        mock_resolver.resolve.return_value = mock_ctx
        fake_uno.getComponentContext.return_value.ServiceManager.createInstanceWithContext.return_value = mock_resolver

        uno_convert.convert_to_pdf("input.docx", "output.pdf")
        _, export_props = mock_doc.storeToURL.call_args[0]
        props_map = {p.Name: p.Value for p in export_props}
        assert props_map["FilterName"] == "writer_pdf_Export"
        any_type, filter_tuple = props_map["FilterData"]
        assert any_type == "[]com.sun.star.beans.PropertyValue"
        filter_map = {p.Name: p.Value for p in filter_tuple}
        assert filter_map["ReduceImageResolution"] is True
        assert filter_map["MaxImageResolution"] == 150
        assert filter_map["UseLosslessCompression"] is False
        assert filter_map["Quality"] == 85

        # 4. Verify on-demand spawn when port 2002 is not listening + finally cleanup
        mock_proc = MagicMock()
        mock_proc.poll.return_value = None
        port_checks = iter([False, False, True])
        with (
            patch.object(uno_convert, "LO_PROFILE_DIR", Path(tmpdir_profile := str(Path.cwd() / "tmp_test_lo_profile"))),
            patch.object(uno_convert, "_is_port_open", side_effect=lambda *a, **kw: next(port_checks, True)),
            patch.object(uno_convert.subprocess, "Popen", return_value=mock_proc) as mock_popen,
            patch.object(uno_convert.subprocess, "run") as mock_pkill,
            patch.object(uno_convert.shutil, "rmtree") as mock_rmtree,
        ):
            uno_convert.convert_to_pdf("input.docx", "output.pdf", spawn_if_needed=True)
            assert mock_popen.call_count == 1
            spawn_cmd = mock_popen.call_args[0][0]
            assert "--accept=socket,host=127.0.0.1,port=2002;urp;StarOffice.ServiceManager" in spawn_cmd
            assert mock_proc.terminate.call_count == 1
            assert any(call.args[0] == ["pkill", "-9", "-f", "soffice.bin"] for call in mock_pkill.call_args_list)
            assert any(str(tmpdir_profile) in str(call.args[0]) for call in mock_rmtree.call_args_list)
            shutil.rmtree(tmpdir_profile, ignore_errors=True)

    print("✓ Lazy imports, >2 MB soffice recycling, on-demand UNO spawn/cleanup, and 150 DPI FilterData OK")

def test_pdf_layout_and_paragraph_edit():
    # Create a 2-page PDF: page 1 has a vector tinted box, page 2 has plain white text
    doc = fitz.open()
    page1 = doc.new_page(width=595, height=842)
    box_rect = fitz.Rect(40, 60, 420, 180)
    page1.draw_rect(box_rect, color=(30 / 255, 60 / 255, 90 / 255), fill=(30 / 255, 60 / 255, 90 / 255))
    page1.insert_textbox(
        fitz.Rect(50, 72, 410, 170),
        "Original multi-line paragraph inside a tinted box that needs seamless background matching.",
        fontname="tiro",
        fontsize=12,
        color=(1, 1, 1),
    )
    page2 = doc.new_page(width=595, height=842)
    page2.insert_text((50, 80), "Second page white background paragraph.", fontsize=12)
    pdf_bytes = doc.tobytes()
    doc.close()

    with TestClient(app) as c:
        # Request only page_num=1
        layout_res = c.post(
            "/api/pdf-layout",
            files={"file": ("tinted.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
            data={"page_num": "1"},
        )
        assert layout_res.status_code == 200
        page1_data = layout_res.json()
        assert page1_data["page_num"] == 1
        assert page1_data["total_pages"] == 2
        blocks = page1_data["blocks"]
        assert len(blocks) >= 1
        blk = blocks[0]
        assert blk["id"] == "p0_b0"
        assert "Original multi-line paragraph" in blk["text"]
        assert blk["font_family"] == "serif"
        assert blk["font_size"] > 0
        assert blk["color"] == "#ffffff"
        # Vector drawing inspection matches #1e3c5a (RGB 30, 60, 90) exactly with zero pixmap RAM
        assert blk["bg_color"] == "#1e3c5a", blk["bg_color"]

        # Request page_num=2 (no vector fill -> #ffffff)
        layout_p2 = c.post(
            "/api/pdf-layout",
            files={"file": ("tinted.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
            data={"page_num": "2"},
        )
        assert layout_p2.status_code == 200
        p2_data = layout_p2.json()
        assert p2_data["page_num"] == 2
        assert p2_data["blocks"][0]["bg_color"] == "#ffffff"

        # Out-of-range page_num returns 422
        bad_page = c.post(
            "/api/pdf-layout",
            files={"file": ("tinted.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
            data={"page_num": "99"},
        )
        assert bad_page.status_code == 422

        edits = [
            {
                "op": "replace_paragraph",
                "page": 0,
                "bbox": blk["bbox"],
                "new_text": "Updated paragraph text that reflows cleanly across multiple lines without any ugly white box mismatch.",
                "font_family": "sans",
                "font_size": 12,
                "bold": True,
                "italic": False,
                "color": "#ffffff",
                "bg_color": blk["bg_color"],
                "is_new": False,
            }
        ]
        edit_res = c.post(
            "/api/pdf-edit",
            files={"file": ("tinted.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
            data={"edits": json.dumps(edits)},
        )
        assert edit_res.status_code == 200
        assert edit_res.headers["content-type"] == "application/pdf"

        edited_doc = fitz.open(stream=edit_res.content, filetype="pdf")
        text_after = edited_doc[0].get_text()
        edited_doc.close()
        assert "Updated paragraph text" in text_after
        assert "Original multi-line paragraph" not in text_after

    print("✓ /api/pdf-layout per-page vector bg detection and /api/pdf-edit paragraph reflow OK")

def test_exact_style_trace_opacity_baseline_and_font_resolution():
    from app import _strip_subset_prefix, _resolve_system_font_file

    assert _strip_subset_prefix("ABCDEF+LiberationSans-Bold") == "LiberationSans-Bold"
    assert _strip_subset_prefix("ArialMT") == "ArialMT"

    reg_path, reg_b14, fam = _resolve_system_font_file("ABCDEF+Arial", 0, False, False)
    bold_path, bold_b14, _ = _resolve_system_font_file("ABCDEF+Arial-BoldMT", 16, True, False)
    ital_path, ital_b14, _ = _resolve_system_font_file("ABCDEF+TimesNewRomanPS-ItalicMT", 6, False, True)
    assert fam == "sans"
    assert reg_b14 == "helv" and bold_b14 == "hebo" and ital_b14 == "tiit"
    if reg_path and bold_path:
        assert reg_path != bold_path
    if reg_path and ital_path:
        assert reg_path != ital_path

    # Create a PDF containing semi-transparent text (opacity=0.45) and synthetic bold text (render_mode=2)
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text(
        (72, 120),
        "Faded Original",
        fontname="helv",
        fontsize=14,
        color=(0.2, 0.4, 0.8),
        fill=(0.2, 0.4, 0.8),
        fill_opacity=0.45,
        stroke_opacity=0.45,
    )
    page.insert_text(
        (72, 180),
        "Synthetic Bold",
        fontname="hebo",
        fontsize=16,
        color=(0.8, 0.1, 0.1),
        fill=(0.8, 0.1, 0.1),
        render_mode=2,
        border_width=0.04,
    )
    pdf_bytes = doc.tobytes()
    doc.close()

    with TestClient(app) as c:
        edits = [
            {
                "page": 0,
                "orig_bbox": [70, 105, 190, 128],
                "new_text": "Faded Updated",
                "bg_color": "#FFFFFF",
                "is_new": False,
            },
            {
                "page": 0,
                "orig_bbox": [70, 162, 210, 188],
                "new_text": "Synthetic Updated",
                "bg_color": "#FFFFFF",
                "is_new": False,
            },
        ]
        res = c.post(
            "/api/pdf-edit",
            files={"file": ("styled.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
            data={"edits": json.dumps(edits)},
        )
        assert res.status_code == 200

    out_doc = fitz.open(stream=res.content, filetype="pdf")
    out_page = out_doc[0]
    out_text = out_page.get_text()
    assert "Faded Updated" in out_text
    assert "Synthetic Updated" in out_text

    # Verify exact baseline y (120.0 and 180.0), preserved opacity (~0.45), and render_mode=2 stroke
    out_dict = out_page.get_text("dict")
    origins = []
    for blk in out_dict.get("blocks", []):
        if blk.get("type") != 0:
            continue
        for line in blk.get("lines", []):
            for sp in line.get("spans", []):
                origins.append((sp.get("text", ""), sp.get("origin")))

    faded_origin = next(orig for txt, orig in origins if "Faded Updated" in txt)
    synth_origin = next(orig for txt, orig in origins if "Synthetic Updated" in txt)
    assert abs(faded_origin[0] - 72.0) <= 0.5 and abs(faded_origin[1] - 120.0) <= 0.5, faded_origin
    assert abs(synth_origin[0] - 72.0) <= 0.5 and abs(synth_origin[1] - 180.0) <= 0.5, synth_origin

    out_traces = out_page.get_texttrace()
    assert any(abs(float(tr.get("opacity", 1.0)) - 0.45) <= 0.03 for tr in out_traces), out_traces
    assert any(int(tr.get("type", 0)) in (1, 2) and (tr.get("linewidth") or 0) > 0.3 for tr in out_traces), out_traces
    out_doc.close()

    print("✓ Exact trace/dict style, opacity, synthetic-bold stroke, baseline origin, and font resolution OK")

def _get_rss_mb() -> float:
    """Read current process RSS in MB across Windows and Linux."""
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        windll = getattr(ctypes, "windll", None)
        if windll is None:
            return 0.0

        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
        handle = windll.kernel32.GetCurrentProcess()
        if windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
            return counters.WorkingSetSize / (1024 * 1024)
        return 0.0
    import importlib
    resource_mod = importlib.import_module("resource")
    return float(resource_mod.getrusage(resource_mod.RUSAGE_SELF).ru_maxrss) / 1024.0


def test_two_tier_native_reuse_mixed_spans_and_memory():
    import os
    from app import _resolve_system_font_file

    # 1. Verify vector line art & fill survive redaction (PDF_REDACT_LINE_ART_NONE + fill=None)
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    page.draw_rect(fitz.Rect(40, 80, 350, 140), fill=(0.92, 0.96, 0.99), color=None)
    page.draw_line((40, 122), (350, 122), color=(0.1, 0.3, 0.5), width=1.0)
    page.insert_text((50, 110), "Keep Line Art", fontname="helv", fontsize=12)
    pdf_vec = doc.tobytes()
    doc.close()

    with TestClient(app) as c:
        vec_res = c.post(
            "/api/pdf-edit",
            files={"file": ("vec.pdf", io.BytesIO(pdf_vec), "application/pdf")},
            data={"edits": json.dumps([{"page": 0, "orig_bbox": [48, 96, 150, 116], "new_text": "Line Art Kept", "is_new": False}])},
        )
        assert vec_res.status_code == 200
        v_doc = fitz.open(stream=vec_res.content, filetype="pdf")
        assert "Line Art Kept" in v_doc[0].get_text()
        assert len(v_doc[0].get_drawings()) >= 2, "Vector box and underline must not be removed by redaction"
        v_doc.close()

    # 2. Tier 1 Native Embedded Subset Font Reuse + Tz/Tc + wrap_contents() isolation
    ttf_reg, _, _ = _resolve_system_font_file("Arial", 0, False, False)
    if ttf_reg and os.path.exists(ttf_reg):
        raw_doc = fitz.open()
        rp = raw_doc.new_page(width=595, height=842)
        rp.insert_font(fontname="F9", fontfile=ttf_reg, set_simple=False)
        rp.insert_text((50, 100), "Hello World", fontname="F9", fontsize=12, fill_opacity=0.65)
        tmp_bytes = raw_doc.tobytes()
        raw_doc.close()

        sub_doc = fitz.open("pdf", tmp_bytes)
        sub_doc.subset_fonts()
        sub_bytes = sub_doc.tobytes(garbage=3)
        sub_doc.close()

        # Inject explicit 94 Tz, 0.25 Tc, and an unclosed transform cm before BT to test wrap_contents()
        mod_doc = fitz.open("pdf", sub_bytes)
        mp = mod_doc[0]
        orig_stream = mp.read_contents()
        patched_stream = b"0.5 0 0 0.5 0 0 cm\n2 0 0 2 0 0 cm\n" + orig_stream.replace(
            b"/F9 12 Tf", b"/F9 12 Tf 94 Tz 0.25 Tc"
        )
        # Replace page contents stream cleanly
        c_key = mod_doc.xref_get_key(mp.xref, "Contents")
        c_xref = int(c_key[1].split()[0]) if c_key[0] == "xref" else int(re.findall(r"\d+", c_key[1])[0])
        mod_doc.update_stream(c_xref, patched_stream)
        tier1_pdf = mod_doc.tobytes(garbage=3)
        mod_doc.close()

        with TestClient(app) as c:
            t1_res = c.post(
                "/api/pdf-edit",
                files={"file": ("tier1.pdf", io.BytesIO(tier1_pdf), "application/pdf")},
                data={"edits": json.dumps([{"page": 0, "orig_bbox": [48, 86, 150, 110], "new_text": "World Hello", "style_modified": False, "is_new": False}])},
            )
            assert t1_res.status_code == 200
            out_t1 = fitz.open(stream=t1_res.content, filetype="pdf")
            assert "World Hello" in out_t1[0].get_text().replace("\xa0", " ")
            page_fonts = out_t1.get_page_fonts(0, full=True)
            font_names = [f[4] for f in page_fonts]
            assert "F9" in font_names, f"Expected native F9 font reuse, got {page_fonts}"
            assert not any(n.startswith("doom_") for n in font_names), f"Unexpected fallback font in Tier 1: {page_fonts}"
            stream_after = out_t1[0].read_contents()
            assert b"/F9 12.0000 Tf" in stream_after, stream_after
            assert b"94.000 Tz" in stream_after and b"0.2500 Tc" in stream_after, stream_after
            t1_traces = out_t1[0].get_texttrace()
            assert any(abs(float(tr.get("opacity", 1.0)) - 0.65) <= 0.03 for tr in t1_traces), t1_traces
            out_t1.close()

            # Tier 2 fallback when introducing a glyph outside the subset ('Z')
            t2_res = c.post(
                "/api/pdf-edit",
                files={"file": ("tier2.pdf", io.BytesIO(tier1_pdf), "application/pdf")},
                data={"edits": json.dumps([{"page": 0, "orig_bbox": [48, 86, 150, 110], "new_text": "Zebra World", "style_modified": False, "is_new": False}])},
            )
            assert t2_res.status_code == 200
            out_t2 = fitz.open(stream=t2_res.content, filetype="pdf")
            assert "Zebra World" in out_t2[0].get_text()
            out_t2.close()

    # 3. Verify Mixed Inline Spans Preservation (bold label + regular body + faded subtext)
    mix_doc = fitz.open()
    mp = mix_doc.new_page(width=595, height=842)
    mp.insert_text((50, 100), "Note:", fontname="hebo", fontsize=12, color=(0, 0, 0))
    mp.insert_text((88, 100), " regular body ", fontname="helv", fontsize=12, color=(0, 0, 0))
    mp.insert_text((160, 100), "(draft)", fontname="helv", fontsize=12, color=(0.2, 0.2, 0.2), fill=(0.2, 0.2, 0.2), fill_opacity=0.45)
    mix_bytes = mix_doc.tobytes()
    mix_doc.close()

    with TestClient(app) as c:
        mix_res = c.post(
            "/api/pdf-edit",
            files={"file": ("mixed.pdf", io.BytesIO(mix_bytes), "application/pdf")},
            data={
                "edits": json.dumps([
                    {
                        "op": "replace_paragraph",
                        "page": 0,
                        "bbox": [48, 86, 300, 112],
                        "new_text": "Note: edited body (draft)",
                        "style_modified": False,
                        "is_new": False,
                    }
                ])
            },
        )
        assert mix_res.status_code == 200
        out_mix = fitz.open(stream=mix_res.content, filetype="pdf")
        mix_traces = out_mix[0].get_texttrace()
        assert "Note:" in out_mix[0].get_text()
        assert "edited body" in out_mix[0].get_text()
        assert "(draft)" in out_mix[0].get_text()
        assert any(abs(float(tr.get("opacity", 1.0)) - 0.45) <= 0.04 for tr in mix_traces), mix_traces
        out_mix.close()

    # 4. Verify RSS memory stays strictly well under 512 MB after multi-page edit + store_shrink
    rss_mb = _get_rss_mb()
    assert rss_mb < 450.0, f"RSS too high: {rss_mb:.1f} MB"
    print(f"✓ Two-tier native font reuse, wrap_contents, mixed inline spans, line-art preservation & RSS ({rss_mb:.1f} MB) OK")


def test_cors_content_disposition_doc_validation_and_pdf2docx_layout():
    import time
    from unittest.mock import patch
    from docx import Document

    with TestClient(app) as c:
        # 1. Legacy .doc invalid signature returns 415
        bad_doc = c.post(
            "/api/word-to-pdf",
            files={"file": ("legacy.doc", io.BytesIO(b"INVALID_DOC_BYTES"), "application/msword")},
        )
        assert bad_doc.status_code == 415

        # 2. Valid OLE2 .doc signature queues cleanly and exposes Content-Disposition CORS header
        ole2_header = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64

        def fake_doc_convert(_soffice: str, jdir: Path, _in_path: Path) -> Path:
            out_pdf = jdir / "input.pdf"
            out_pdf.write_bytes(b"%PDF-1.4\n%%EOF\n")
            return out_pdf

        with patch("process_utils.shutil.which", return_value="soffice"), patch("process_utils._run_soffice_convert", side_effect=fake_doc_convert):
            doc_res = c.post(
                "/api/word-to-pdf",
                files={"file": ("legacy_report.doc", io.BytesIO(ole2_header), "application/msword")},
                headers={"Origin": "https://doom-pdf.vercel.app"},
            )
            assert doc_res.status_code == 202
            doc_job_id = doc_res.json()["job_id"]
            doc_status = None
            for _ in range(40):
                doc_status = c.get(f"/api/jobs/{doc_job_id}").json()
                if doc_status["status"] != "processing":
                    break
                time.sleep(0.05)
            assert doc_status is not None and doc_status["status"] == "done", doc_status
            dl_doc = c.get(
                f"/api/jobs/{doc_job_id}/download",
                headers={"Origin": "https://doom-pdf.vercel.app"},
            )
            assert dl_doc.status_code == 200
            assert "content-disposition" in dl_doc.headers.get("access-control-expose-headers", "").lower()

        # 3. Verify PDF -> Word with visual mode reconstructs structured table and text faithfully
        t_doc = fitz.open()
        tp = t_doc.new_page(width=612, height=792)
        tp.insert_text((72, 72), "Quarterly Report", fontsize=16)
        shape = tp.new_shape()
        shape.draw_rect(fitz.Rect(72, 110, 472, 190))
        shape.draw_line((272, 110), (272, 190))
        shape.draw_line((72, 150), (472, 150))
        shape.finish(color=(0, 0, 0), width=1)
        shape.commit()
        tp.insert_text((82, 135), "Metric", fontsize=11)
        tp.insert_text((282, 135), "Score", fontsize=11)
        tp.insert_text((82, 175), "Accuracy", fontsize=11)
        tp.insert_text((282, 175), "100%", fontsize=11)
        t_bytes = t_doc.tobytes()
        t_doc.close()

        p2w = c.post(
            "/api/pdf-to-word",
            files={"file": ("structured.pdf", io.BytesIO(t_bytes), "application/pdf")},
            data={"mode": "visual"},
        )
        assert p2w.status_code == 202
        p2w_id = p2w.json()["job_id"]
        p2w_status = None
        for _ in range(60):
            p2w_status = c.get(f"/api/jobs/{p2w_id}").json()
            if p2w_status["status"] != "processing":
                break
            time.sleep(0.05)
        assert p2w_status is not None and p2w_status["status"] == "done", p2w_status
        p2w_dl = c.get(
            f"/api/jobs/{p2w_id}/download",
            headers={"Origin": "https://doom-pdf.vercel.app"},
        )
        assert p2w_dl.status_code == 200
        assert "wordprocessingml.document" in p2w_dl.headers["content-type"]
        parsed_docx = Document(io.BytesIO(p2w_dl.content))
        assert len(parsed_docx.tables) >= 1
        all_text = "\n".join(p.text for p in parsed_docx.paragraphs)
        table_text = " ".join(cell.text for t in parsed_docx.tables for row in t.rows for cell in row.cells)
        assert "Quarterly Report" in all_text
        assert "Accuracy" in table_text and "100%" in table_text

    print("✓ CORS Content-Disposition expose_headers, .doc validation & pdf2docx layout/table reconstruction OK")


def test_rotated_inline_edit_and_added_text_defaults():
    rot_doc = fitz.open()
    rp = rot_doc.new_page(width=595, height=842)
    rp.set_rotation(90)
    rp.insert_text((100, 100), "Rotated Paragraph Text", fontsize=14)
    rot_bytes = rot_doc.tobytes()
    rot_doc.close()

    with TestClient(app) as c:
        lay_res = c.post(
            "/api/pdf-layout",
            files={"file": ("rotated.pdf", io.BytesIO(rot_bytes), "application/pdf")},
            data={"page_num": "1"},
        )
        assert lay_res.status_code == 200
        lay_data = lay_res.json()
        assert lay_data["width"] == 842.0 and lay_data["height"] == 595.0
        assert len(lay_data["blocks"]) >= 1
        blk = lay_data["blocks"][0]

        edit_res = c.post(
            "/api/pdf-edit",
            files={"file": ("rotated.pdf", io.BytesIO(rot_bytes), "application/pdf")},
            data={
                "edits": json.dumps([
                    {
                        "op": "replace_paragraph",
                        "page": 0,
                        "bbox": blk["bbox"],
                        "orig_bbox": blk["bbox"],
                        "new_text": "Updated Rotated Copy",
                        "style_modified": False,
                        "is_new": False,
                    },
                    {
                        "page": 0,
                        "is_new": True,
                        "x": 120,
                        "y": 210,
                        "opacity": None,
                        "new_text": "Added Label",
                        "font_size": 12,
                        "font_family": "sans",
                    },
                ])
            },
        )
        assert edit_res.status_code == 200
        out_rot = fitz.open(stream=edit_res.content, filetype="pdf")
        out_txt = out_rot[0].get_text()
        assert "Updated Rotated" in out_txt and "Added Label" in out_txt
        out_rot.close()

    print("✓ Rotated PDF layout, inline replacement & added-text null-opacity defaults OK")


def test_ppt_to_pdf_endpoint():
    import warnings
    from unittest.mock import patch
    from app import semaphore

    with warnings.catch_warnings(record=True) as caught_warnings:
        warnings.simplefilter("always")
        schema = app.openapi()
        assert "/api/ppt-to-pdf" in schema["paths"]
        dup_warnings = [w for w in caught_warnings if "Duplicate Operation ID" in str(w.message)]
        assert not dup_warnings, [str(w.message) for w in dup_warnings]

    with TestClient(app) as c:
        # 1. Invalid extension returns 415
        bad_ext = c.post(
            "/api/ppt-to-pdf",
            files={"file": ("notes.txt", io.BytesIO(b"hello"), "text/plain")},
        )
        assert bad_ext.status_code == 415

        # 2. Invalid magic bytes for .pptx and .ppt return 415
        with patch("process_utils._find_soffice_path", return_value="soffice"):
            bad_pptx = c.post(
                "/api/ppt-to-pdf",
                files={"file": ("slides.pptx", io.BytesIO(b"NOT_A_ZIP_PPTX"), "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
            )
            assert bad_pptx.status_code == 415

            bad_ppt = c.post(
                "/api/ppt-to-pdf",
                files={"file": ("slides.ppt", io.BytesIO(b"NOT_A_VALID_PPT"), "application/vnd.ms-powerpoint")},
            )
            assert bad_ppt.status_code == 415

            # 3. Valid .pptx and .ppt execute headless conversion, return application/pdf, expose Content-Disposition, and purge job_dir
            created_dirs: list[Path] = []

            def fake_ppt_convert(_soffice: str, jdir: Path, in_path: Path) -> Path:
                created_dirs.append(jdir)
                out_pdf = jdir / f"{in_path.stem}.pdf"
                out_pdf.write_bytes(b"%PDF-1.4\n%%EOF\n")
                return out_pdf

            with patch("process_utils._run_soffice_convert", side_effect=fake_ppt_convert):
                pptx_res = c.post(
                    "/api/ppt-to-pdf",
                    files={"file": ("pitch_deck.pptx", io.BytesIO(b"PK\x03\x04fake_pptx_archive"), "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
                    headers={"Origin": "https://doom-pdf.vercel.app"},
                )
                assert pptx_res.status_code == 200
                assert "application/pdf" in pptx_res.headers["content-type"]
                assert pptx_res.content.startswith(b"%PDF-")
                assert "content-disposition" in pptx_res.headers.get("access-control-expose-headers", "").lower()
                assert created_dirs and not created_dirs[-1].exists()

                ole2_ppt = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64
                ppt_res = c.post(
                    "/api/ppt-to-pdf",
                    files={"file": ("legacy_slides.ppt", io.BytesIO(ole2_ppt), "application/vnd.ms-powerpoint")},
                    headers={"Origin": "https://doom-pdf.vercel.app"},
                )
                assert ppt_res.status_code == 200
                assert "application/pdf" in ppt_res.headers["content-type"]
                assert ppt_res.content.startswith(b"%PDF-")
                assert len(created_dirs) >= 2 and not created_dirs[-1].exists()

            with patch("process_utils._run_soffice_convert", side_effect=TimeoutError("Timed out")):
                to_res = c.post(
                    "/api/ppt-to-pdf",
                    files={"file": ("slow.pptx", io.BytesIO(b"PK\x03\x04slow_pptx"), "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
                )
                assert to_res.status_code == 504

    assert semaphore._value == 1
    print("✓ PPT to PDF (.ppt/.pptx) validation, MIME type, CORS header, 504 timeout & temp cleanup OK")


def test_generic_error_responses_do_not_leak_exceptions():
    import logging
    from unittest.mock import patch
    from app import JOBS

    secret_marker = "INTERNAL_DB_PATH_SECRET_DO_NOT_LEAK"
    pdf_bytes = create_sample_pdf()
    log_messages: list[str] = []

    class CaptureHandler(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            log_messages.append(record.getMessage())

    doom_logger = logging.getLogger("doompdf")
    handler = CaptureHandler()
    doom_logger.addHandler(handler)
    try:
        with TestClient(app, raise_server_exceptions=False) as c:
            # 1. Inspect PDF unexpected error -> 500 generic detail, detail logged server-side
            with patch("routes.inspect._run_inspect_pdf", side_effect=RuntimeError(secret_marker)):
                res = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("sample.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                )
                assert res.status_code == 500
                assert secret_marker not in res.text
                assert res.json()["detail"] == "PDF inspection failed."

            # 2. PDF layout unexpected error -> 500 generic detail
            with patch("routes.pdf_layout._run_pdf_layout", side_effect=RuntimeError(secret_marker)):
                res = c.post(
                    "/api/pdf-layout",
                    files={"file": ("sample.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                    data={"page_num": "1"},
                )
                assert res.status_code == 500
                assert secret_marker not in res.text
                assert res.json()["detail"] == "PDF layout extraction failed."

            # 3. Apply edits invalid JSON & internal error -> generic 422 / 500
            bad_json_res = c.post(
                "/api/pdf-edit",
                files={"file": ("sample.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                data={"edits": f"{secret_marker}_not_json"},
            )
            assert bad_json_res.status_code == 422
            assert secret_marker not in bad_json_res.text

            with patch("routes.pdf_edit._run_apply_edits", side_effect=RuntimeError(secret_marker)):
                res = c.post(
                    "/api/pdf-edit",
                    files={"file": ("sample.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                    data={"edits": "[]"},
                )
                assert res.status_code == 500
                assert secret_marker not in res.text
                assert res.json()["detail"] == "Applying PDF edits failed."

            # 4. PPT timeout & internal error -> generic 504 / 500
            with patch("process_utils._find_soffice_path", return_value="soffice"):
                with patch("process_utils._run_soffice_convert", side_effect=TimeoutError(secret_marker)):
                    to_res = c.post(
                        "/api/ppt-to-pdf",
                        files={"file": ("deck.pptx", io.BytesIO(b"PK\x03\x04pptx"), "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
                    )
                    assert to_res.status_code == 504
                    assert secret_marker not in to_res.text

                with patch("process_utils._run_soffice_convert", side_effect=RuntimeError(secret_marker)):
                    err_res = c.post(
                        "/api/ppt-to-pdf",
                        files={"file": ("deck.pptx", io.BytesIO(b"PK\x03\x04pptx"), "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
                    )
                    assert err_res.status_code == 500
                    assert secret_marker not in err_res.text

            # 5. Async job error stored & returned as generic message
            import time
            with patch("routes.conversions._run_pdf2docx_convert", side_effect=RuntimeError(secret_marker)):
                q_res = c.post(
                    "/api/pdf-to-word",
                    files={"file": ("doc.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                )
                assert q_res.status_code == 202
                jid = q_res.json()["job_id"]
                status_payload = None
                for _ in range(40):
                    s_res = c.get(f"/api/jobs/{jid}")
                    status_payload = s_res.json()
                    if status_payload["status"] != "processing":
                        break
                    time.sleep(0.05)
                assert status_payload is not None and status_payload["status"] == "error"
                assert secret_marker not in str(status_payload.get("error", ""))
                dl_err = c.get(f"/api/jobs/{jid}/download")
                assert dl_err.status_code == 500
                assert secret_marker not in dl_err.text
                JOBS.pop(jid, None)

        assert any("failed" in m.lower() or "rejected" in m.lower() for m in log_messages)
    finally:
        doom_logger.removeHandler(handler)

    print("✓ Generic server error responses & exception suppression OK")


def test_rate_limiting_and_proxy_ip_safety():
    from unittest.mock import patch
    from app import reset_rate_limiter

    pdf_bytes = create_sample_pdf()
    reset_rate_limiter()
    try:
        with TestClient(app) as c:
            with patch("config.RATE_LIMIT_ENABLED", True), patch("config.RATE_LIMIT_PROCESSING_REQUESTS", 3), patch("config.RATE_LIMIT_TRUST_PROXY", False):
                for idx in range(3):
                    # Spoofed X-Forwarded-For must be ignored when proxy trust is disabled
                    ok_res = c.post(
                        "/api/inspect-pdf",
                        files={"file": ("s.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                        headers={"X-Forwarded-For": f"203.0.113.{idx + 1}"},
                    )
                    assert ok_res.status_code == 200

                blocked_res = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("s.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                    headers={"X-Forwarded-For": "203.0.113.99"},
                )
                assert blocked_res.status_code == 429
                assert "retry-after" in blocked_res.headers
                assert "too many requests" in blocked_res.json()["detail"].lower()

            reset_rate_limiter()
            with patch("config.RATE_LIMIT_ENABLED", True), patch("config.RATE_LIMIT_PROCESSING_REQUESTS", 2), patch("config.RATE_LIMIT_TRUST_PROXY", True), patch("config.RATE_LIMIT_TRUSTED_PROXIES", ""), patch("config.RATE_LIMIT_PROXY_HOPS", 1):
                # Leftmost spoofed IPs do not bypass rate limit for the rightmost real client IP (198.51.100.5)
                r1 = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("s.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                    headers={"X-Forwarded-For": "1.1.1.1, 198.51.100.5"},
                )
                r2 = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("s.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                    headers={"X-Forwarded-For": "8.8.8.8, 198.51.100.5"},
                )
                r3 = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("s.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                    headers={"X-Forwarded-For": "9.9.9.9, 198.51.100.5"},
                )
                assert r1.status_code == 200 and r2.status_code == 200
                assert r3.status_code == 429

                # Different client IP (198.51.100.6) has independent allowance
                r_other = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("s.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                    headers={"X-Forwarded-For": "198.51.100.6"},
                )
                assert r_other.status_code == 200
    finally:
        reset_rate_limiter()

    print("✓ Rate limiting & safe X-Forwarded-For proxy IP handling OK")


def test_bounded_conversion_queue_and_rejections():
    import config as config_mod
    import app as app_mod
    from unittest.mock import patch
    from app import try_reserve_conversion_slot, release_conversion_slot, reset_rate_limiter

    pdf_bytes = create_sample_pdf()
    reset_rate_limiter()
    try:
        with TestClient(app) as c:
            with patch("config.MAX_CONVERSION_QUEUE", 2):
                assert try_reserve_conversion_slot() is True
                assert try_reserve_conversion_slot() is True
                assert try_reserve_conversion_slot() is False

                try:
                    # Excess async pdf-to-word rejected cleanly with 503 + Retry-After
                    rej_p2w = c.post(
                        "/api/pdf-to-word",
                        files={"file": ("full.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
                    )
                    assert rej_p2w.status_code == 503
                    assert "retry-after" in rej_p2w.headers

                    # Excess async word-to-pdf rejected cleanly with 503
                    with patch("process_utils._find_soffice_path", return_value="soffice"):
                        rej_w2p = c.post(
                            "/api/word-to-pdf",
                            files={"file": ("full.docx", io.BytesIO(b"PK\x03\x04docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
                        )
                        assert rej_w2p.status_code == 503

                        # Excess sync ppt-to-pdf rejected cleanly with 503
                        rej_ppt = c.post(
                            "/api/ppt-to-pdf",
                            files={"file": ("full.pptx", io.BytesIO(b"PK\x03\x04pptx"), "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
                        )
                        assert rej_ppt.status_code == 503
                finally:
                    release_conversion_slot()
                    release_conversion_slot()

        import jobs as jobs_mod
        assert jobs_mod.ACTIVE_CONVERSION_TASKS == 0
    finally:
        reset_rate_limiter()

    print("✓ Bounded conversion queue & graceful 503 rejections OK")


def test_temp_file_cleanup_boundaries_and_stale_jobs():
    import os
    import time
    from app import (
        JOBS,
        JOBS_LOCK,
        cleanup,
        cleanup_stale_temp_dirs,
        get_temp_base,
        make_job_dir,
        reset_rate_limiter,
    )

    reset_rate_limiter()
    base = get_temp_base()
    unrelated_dir = base / f"unrelated_test_dir_{int(time.time() * 1000)}"
    unrelated_dir.mkdir(parents=True, exist_ok=True)
    stale_dir = base / f"doompdf_stale_{int(time.time() * 1000)}"
    stale_dir.mkdir(parents=True, exist_ok=True)
    active_job_dir = make_job_dir("active_protect_test")
    expired_job_dir = make_job_dir("expired_prune_test")

    try:
        # 1. cleanup() refuses to touch non-doompdf directories
        cleanup(unrelated_dir)
        assert unrelated_dir.exists()

        # 2. Backdate stale orphan dir so startup/janitor sweeps it while sparing active sync & job dirs
        old_ts = time.time() - 3600
        os.utime(stale_dir, (old_ts, old_ts))

        with JOBS_LOCK:
            JOBS["expired_prune_test"] = {
                "job_id": "expired_prune_test",
                "status": "done",
                "error": None,
                "job_dir": expired_job_dir,
                "output_path": None,
                "created_at": time.time() - 7200,
                "finished_at": time.time() - 7200,
            }

        removed_count = cleanup_stale_temp_dirs(max_age_seconds=0)
        assert removed_count >= 2
        assert not stale_dir.exists()
        assert not expired_job_dir.exists()
        assert "expired_prune_test" not in JOBS
        assert active_job_dir.exists()  # Active registered dir was NOT deleted
        assert unrelated_dir.exists()
    finally:
        cleanup(active_job_dir)
        unrelated_dir.rmdir() if unrelated_dir.exists() else None
        if stale_dir.exists():
            cleanup(stale_dir)
        with JOBS_LOCK:
            JOBS.pop("expired_prune_test", None)

    print("✓ Temp cleanup safety boundaries, active job protection & stale sweep OK")


def test_pdf_resource_limits_and_timeouts():
    import time
    from unittest.mock import patch
    from app import cleanup, get_temp_base, reset_rate_limiter, semaphore

    reset_rate_limiter()
    # Oversized dimensions PDF (6000x6000 pt > MAX_PDF_PAGE_DIM_PT=5000)
    big_doc = fitz.open()
    big_doc.new_page(width=6000, height=6000)
    big_bytes = big_doc.tobytes()
    big_doc.close()

    # 3-page standard PDF for page limit checks
    multi_doc = fitz.open()
    for _ in range(3):
        p = multi_doc.new_page(width=595, height=842)
        p.insert_text((50, 100), "Page limit test", fontsize=12)
    multi_bytes = multi_doc.tobytes()
    multi_doc.close()

    before_dirs = {d.name for d in get_temp_base().glob("doompdf_*")}
    try:
        with TestClient(app) as c:
            # 1. Dimension rejection across inspect-pdf, pdf-layout, and pdf-edit
            res_ins = c.post(
                "/api/inspect-pdf",
                files={"file": ("big.pdf", io.BytesIO(big_bytes), "application/pdf")},
            )
            assert res_ins.status_code == 422
            assert "dimensions" in res_ins.json()["detail"].lower()

            res_lay = c.post(
                "/api/pdf-layout",
                files={"file": ("big.pdf", io.BytesIO(big_bytes), "application/pdf")},
                data={"page_num": "1"},
            )
            assert res_lay.status_code == 422

            res_edit = c.post(
                "/api/pdf-edit",
                files={"file": ("big.pdf", io.BytesIO(big_bytes), "application/pdf")},
                data={"edits": json.dumps([{"page": 0, "is_new": True, "new_text": "hi"}])},
            )
            assert res_edit.status_code == 422

            # 2. Page limit enforcement on inspect-pdf & pdf-to-word
            with patch("config.MAX_PAGES_INSPECT", 2):
                res_p = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("3p.pdf", io.BytesIO(multi_bytes), "application/pdf")},
                )
                assert res_p.status_code == 422
                assert "page limit" in res_p.json()["detail"].lower()

            with patch("config.MAX_PAGES_PDF_TO_WORD", 2):
                res_p2w = c.post(
                    "/api/pdf-to-word",
                    files={"file": ("3p.pdf", io.BytesIO(multi_bytes), "application/pdf")},
                )
                assert res_p2w.status_code == 422

            # 3. Edit operations count cap
            with patch("config.MAX_EDIT_OPERATIONS", 2):
                too_many_edits = [{"page": 0, "is_new": True, "new_text": str(i)} for i in range(3)]
                res_ops = c.post(
                    "/api/pdf-edit",
                    files={"file": ("3p.pdf", io.BytesIO(multi_bytes), "application/pdf")},
                    data={"edits": json.dumps(too_many_edits)},
                )
                assert res_ops.status_code == 422

            # 4. Async thread timeout returns 504, cleans temp dir, and releases semaphore
            def slow_inspect(_in_pdf):
                time.sleep(0.25)
                return []

            with patch("config.PDF_OP_TIMEOUT_S", 0.05), patch("routes.inspect._run_inspect_pdf", side_effect=slow_inspect):
                to_res = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("slow.pdf", io.BytesIO(multi_bytes), "application/pdf")},
                )
                assert to_res.status_code == 504
            time.sleep(0.3)

        after_dirs = {d.name for d in get_temp_base().glob("doompdf_*")}
        assert after_dirs == before_dirs
        assert semaphore._value == 1
    finally:
        reset_rate_limiter()

    print("✓ PDF page/dimension/pixel/edit limits, timeouts & zero temp leaks OK")


def test_pymupdf_timeout_holds_semaphore_and_temp_until_thread_exits():
    import threading
    import time
    from unittest.mock import patch
    from app import get_temp_base, reset_rate_limiter, semaphore

    reset_rate_limiter()
    sample_bytes = create_sample_pdf()
    before_dirs = {d.name for d in get_temp_base().glob("doompdf_*")}

    try:
        # Case 1: Slow inspect-pdf hits 504 while worker thread continues running;
        # semaphore must remain held and job_dir must stay alive until thread exits cleanly.
        started_ev = threading.Event()
        release_ev = threading.Event()
        finished_ev = threading.Event()
        observed_in_pdf_exists = {"during_run": False, "at_finish": False}

        def blocked_inspect(in_pdf):
            observed_in_pdf_exists["during_run"] = in_pdf.exists()
            started_ev.set()
            release_ev.wait(timeout=5.0)
            observed_in_pdf_exists["at_finish"] = in_pdf.exists()
            finished_ev.set()
            return []

        with TestClient(app) as c:
            with patch("config.PDF_OP_TIMEOUT_S", 0.05), patch("config.MAX_SEMAPHORE_WAIT_S", 0.04), patch("routes.inspect._run_inspect_pdf", side_effect=blocked_inspect):
                t0 = time.monotonic()
                res_timeout = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("slow.pdf", io.BytesIO(sample_bytes), "application/pdf")},
                )
                elapsed = time.monotonic() - t0
                assert res_timeout.status_code == 504
                assert elapsed < 0.4, f"504 should return promptly, took {elapsed:.3f}s"
                assert started_ev.wait(timeout=1.0)
                assert semaphore._value == 0, "Semaphore released prematurely while timed-out thread still running!"

                active_dirs = {d.name for d in get_temp_base().glob("doompdf_*")} - before_dirs
                assert len(active_dirs) == 1, f"Expected live temp dir preserved during thread work, got {active_dirs}"

                # Concurrent request while thread still runs must receive 503 (never overlap fitz work)
                res_busy = c.post(
                    "/api/inspect-pdf",
                    files={"file": ("second.pdf", io.BytesIO(sample_bytes), "application/pdf")},
                )
                assert res_busy.status_code == 503

                # Unblock slow worker thread and verify cleanup + semaphore release
                release_ev.set()
                assert finished_ev.wait(timeout=2.0)
                # Poll briefly for loop.call_soon_threadsafe release callback to execute
                for _ in range(40):
                    if semaphore._value == 1 and ({d.name for d in get_temp_base().glob("doompdf_*")} == before_dirs):
                        break
                    time.sleep(0.02)

                assert observed_in_pdf_exists["during_run"] is True
                assert observed_in_pdf_exists["at_finish"] is True, "Temp file deleted before running thread finished!"
                assert semaphore._value == 1
                assert {d.name for d in get_temp_base().glob("doompdf_*")} == before_dirs

            # Normal subsequent request recovers cleanly
            res_ok = c.post(
                "/api/inspect-pdf",
                files={"file": ("recover.pdf", io.BytesIO(sample_bytes), "application/pdf")},
            )
            assert res_ok.status_code == 200

        # Case 2: Post-timeout worker exception on /api/pdf-edit is drained cleanly without leaking semaphore or dir
        edit_started = threading.Event()
        edit_release = threading.Event()
        edit_done = threading.Event()

        def failing_after_timeout_edit(in_pdf, out_pdf, edits_list):
            edit_started.set()
            edit_release.wait(timeout=5.0)
            try:
                assert in_pdf.exists(), "Input PDF deleted before running edit thread finished!"
                raise RuntimeError("Synthetic background fitz failure after timeout")
            finally:
                edit_done.set()

        with TestClient(app) as c:
            with patch("config.PDF_OP_TIMEOUT_S", 0.05), patch("config.MAX_SEMAPHORE_WAIT_S", 0.04), patch("routes.pdf_edit._run_apply_edits", side_effect=failing_after_timeout_edit):
                res_to_edit = c.post(
                    "/api/pdf-edit",
                    files={"file": ("slow_edit.pdf", io.BytesIO(sample_bytes), "application/pdf")},
                    data={"edits": json.dumps([{"page": 0, "is_new": True, "new_text": "hi"}])},
                )
                assert res_to_edit.status_code == 504
                assert edit_started.wait(timeout=1.0)
                assert semaphore._value == 0

                edit_release.set()
                assert edit_done.wait(timeout=2.0)
                for _ in range(40):
                    if semaphore._value == 1 and ({d.name for d in get_temp_base().glob("doompdf_*")} == before_dirs):
                        break
                    time.sleep(0.02)

                assert semaphore._value == 1
                assert {d.name for d in get_temp_base().glob("doompdf_*")} == before_dirs
    finally:
        reset_rate_limiter()

    print("✓ PyMuPDF timeout concurrency, temp preservation & post-timeout exception safety OK")


def test_cross_worker_temp_dir_protection_and_crash_orphan_cleanup():
    import os
    import subprocess
    import sys
    import time
    from pathlib import Path
    from app import cleanup_stale_temp_dirs, get_temp_base, make_job_dir

    server_dir = str(Path(__file__).resolve().parent)
    before_dirs = {d.name for d in get_temp_base().glob("doompdf_*")}

    live_script = (
        "import sys; "
        f"sys.path.insert(0, {server_dir!r}); "
        "from app import make_job_dir; "
        "d = make_job_dir('worker_live_sim'); "
        "print(str(d), flush=True); "
        "sys.stdin.read()"
    )
    crash_script = (
        "import sys; "
        f"sys.path.insert(0, {server_dir!r}); "
        "from app import make_job_dir; "
        "d = make_job_dir('worker_crash_sim'); "
        "print(str(d), flush=True)"
    )

    live_proc = subprocess.Popen(
        [sys.executable, "-c", live_script],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    live_dir = None
    crash_dir = None

    try:
        live_line = live_proc.stdout.readline().strip()
        assert live_line, f"Live worker subprocess failed: {live_proc.stderr.read()}"
        live_dir = Path(live_line)
        assert live_dir.exists()

        # Backdate live worker's temp dir well past STALE_STARTUP_TEMP_AGE_S
        old_ts = time.time() - 7200
        os.utime(live_dir, (old_ts, old_ts))

        # Simulate a second worker process that created a dir and exited without cleanup
        crash_proc = subprocess.Popen(
            [sys.executable, "-c", crash_script],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        crash_line = crash_proc.stdout.readline().strip()
        crash_rc = crash_proc.wait(timeout=10)
        assert crash_rc == 0
        crash_dir = Path(crash_line)
        assert crash_dir.exists()

        # Run startup/janitor cleanup from current worker (even aggressive max_age_seconds=0)
        removed = cleanup_stale_temp_dirs(max_age_seconds=0)
        assert removed >= 1
        assert not crash_dir.exists(), "Crash orphan from dead worker should be purged!"
        assert live_dir.exists(), "Live worker temp dir must NEVER be deleted by another worker!"

        # Terminate live worker cleanly without temp cleanup; subsequent sweep must purge it
        if live_proc.stdin:
            live_proc.stdin.close()
        live_proc.wait(timeout=10)

        removed_after = cleanup_stale_temp_dirs()
        assert removed_after >= 1
        assert not live_dir.exists(), "Exited worker temp dir should be purged once process ends!"
        assert {d.name for d in get_temp_base().glob("doompdf_*")} == before_dirs
    finally:
        if live_proc.poll() is None:
            live_proc.kill()
            live_proc.wait(timeout=5)
        if live_dir and live_dir.exists():
            import shutil
            shutil.rmtree(live_dir, ignore_errors=True)
        if crash_dir and crash_dir.exists():
            import shutil
            shutil.rmtree(crash_dir, ignore_errors=True)

    print("✓ Cross-worker temp protection & dead-worker crash orphan cleanup OK")


def test_concurrent_queue_capacity_expiry_and_rate_limit_bounds():
    import threading
    import time
    from concurrent.futures import ThreadPoolExecutor
    from pathlib import Path
    from unittest.mock import patch
    import config as config_mod
    import app as app_mod
    from app import (
        JOBS,
        JOBS_LOCK,
        RATE_LIMITER,
        get_temp_base,
        make_job_dir,
        reset_rate_limiter,
    )

    sample_pdf = create_sample_pdf()
    before_dirs = {d.name for d in get_temp_base().glob("doompdf_*")}
    reset_rate_limiter()
    try:
        # 1. Concurrent burst across word-to-pdf, pdf-to-word, ppt-to-pdf enforces bounded queue
        gate_ev = threading.Event()
        peak_lock = threading.Lock()
        state_stats = {"peak_active": 0}

        import jobs as jobs_mod
        def slow_fake_office(soffice_path, job_dir: Path, in_path: Path) -> Path:
            with JOBS_LOCK:
                cur = jobs_mod.ACTIVE_CONVERSION_TASKS
            with peak_lock:
                state_stats["peak_active"] = max(state_stats["peak_active"], cur)
            gate_ev.wait(timeout=2.0)
            out_p = job_dir / f"{in_path.stem}.pdf"
            out_p.write_bytes(sample_pdf)
            return out_p

        def slow_fake_p2w(in_pdf: Path, out_docx: Path, mode: str = "text") -> None:
            with JOBS_LOCK:
                cur = jobs_mod.ACTIVE_CONVERSION_TASKS
            with peak_lock:
                state_stats["peak_active"] = max(state_stats["peak_active"], cur)
            gate_ev.wait(timeout=2.0)
            out_docx.write_bytes(b"PK\x03\x04fake-docx")

        with TestClient(app) as c:
            with patch("config.MAX_CONVERSION_QUEUE", 2), patch("config.RATE_LIMIT_ENABLED", False), patch("process_utils._find_soffice_path", return_value="soffice"), patch("process_utils._run_soffice_convert", side_effect=slow_fake_office), patch("routes.conversions._run_pdf2docx_convert", side_effect=slow_fake_p2w):
                def _fire_request(idx: int):
                    kind = idx % 3
                    if kind == 0:
                        return c.post("/api/word-to-pdf", files={"file": (f"w{idx}.docx", io.BytesIO(b"PK\x03\x04docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")})
                    if kind == 1:
                        return c.post("/api/pdf-to-word", files={"file": (f"p{idx}.pdf", io.BytesIO(sample_pdf), "application/pdf")})
                    return c.post("/api/ppt-to-pdf", files={"file": (f"s{idx}.pptx", io.BytesIO(b"PK\x03\x04pptx"), "application/vnd.openxmlformats-officedocument.presentationml.presentation")})

                with ThreadPoolExecutor(max_workers=8) as pool:
                    futures = [pool.submit(_fire_request, i) for i in range(8)]
                    time.sleep(0.15)
                    gate_ev.set()
                    responses = [f.result(timeout=5) for f in futures]

                accepted_async_ids = []
                accepted_sync = 0
                rejected = 0
                for resp in responses:
                    assert resp.status_code in (200, 202, 503), f"Unexpected status {resp.status_code}: {resp.text}"
                    if resp.status_code == 202:
                        accepted_async_ids.append(resp.json()["job_id"])
                    elif resp.status_code == 200:
                        accepted_sync += 1
                    else:
                        rejected += 1

                assert rejected >= 1, "Expected 503 queue rejections during burst with MAX_CONVERSION_QUEUE=2"
                assert state_stats["peak_active"] <= 2, f"Queue capacity exceeded: peak={state_stats['peak_active']}"

                # Poll accepted async jobs to completion and verify zero rejected ghosts in JOBS
                with JOBS_LOCK:
                    stored_ids = set(JOBS.keys())
                assert set(accepted_async_ids).issubset(stored_ids)
                assert len(stored_ids) == len(accepted_async_ids)

                for jid in accepted_async_ids:
                    for _ in range(40):
                        st = c.get(f"/api/jobs/{jid}").json()["status"]
                        if st == "done":
                            break
                        time.sleep(0.02)
                    dl = c.get(f"/api/jobs/{jid}/download")
                    assert dl.status_code == 200

            assert jobs_mod.ACTIVE_CONVERSION_TASKS == 0
            assert {d.name for d in get_temp_base().glob("doompdf_*")} == before_dirs

            # 2. Expired finished job cannot be polled or downloaded even BEFORE janitor tick
            exp_dir = make_job_dir("expired_direct_download")
            exp_file = exp_dir / "done.pdf"
            exp_file.write_bytes(sample_pdf)
            with JOBS_LOCK:
                JOBS["expired_direct_download"] = {
                    "job_id": "expired_direct_download",
                    "status": "done",
                    "error": None,
                    "job_dir": exp_dir,
                    "output_path": exp_file,
                    "download_filename": "expired.pdf",
                    "media_type": "application/pdf",
                    "created_at": time.time() - 5000,
                    "finished_at": time.time() - 5000,
                }

            res_exp_dl = c.get("/api/jobs/expired_direct_download/download")
            assert res_exp_dl.status_code == 404
            assert not exp_dir.exists()
            with JOBS_LOCK:
                assert "expired_direct_download" not in JOBS

            # 3. Rate limiter bucket map stays strictly bounded by RATE_LIMIT_MAX_CLIENTS
            reset_rate_limiter()
            with patch("config.RATE_LIMIT_ENABLED", True), patch("config.RATE_LIMIT_MAX_CLIENTS", 100), patch("config.RATE_LIMIT_PROCESSING_REQUESTS", 5), patch("config.RATE_LIMIT_TRUST_PROXY", True), patch("config.RATE_LIMIT_PROXY_HOPS", 1):
                for i in range(135):
                    r = c.post(
                        "/api/inspect-pdf",
                        files={"file": ("b.pdf", io.BytesIO(sample_pdf), "application/pdf")},
                        headers={"X-Forwarded-For": f"198.51.{i // 250}.{i % 250 + 1}"},
                    )
                    assert r.status_code == 200
                assert len(RATE_LIMITER._buckets) <= 100
    finally:
        reset_rate_limiter()

    print("✓ Concurrent queue burst, expired download 404 & rate-limiter bound checks OK")


def test_libreoffice_timeout_cleans_listener_and_profile():
    import os
    import subprocess
    import sys
    import tempfile
    import time
    from pathlib import Path
    from types import SimpleNamespace
    from unittest.mock import MagicMock, patch
    import config as config_mod
    import app as app_mod
    from app import (
        _assign_process_to_windows_job,
        _close_windows_handle,
        _create_windows_kill_on_close_job,
        _find_doompdf_libreoffice_pids,
        _find_pgid_member_pids,
        _is_pid_alive,
        _recycle_soffice_listener,
        _remove_uno_profile_if_idle,
        _resume_windows_process,
        _run_soffice_convert,
        _spawn_tracked_subprocess,
        _terminate_process_tree,
        _terminate_windows_job,
        _try_uno_convert,
    )

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        in_doc = tmp / "sample.docx"
        out_pdf = tmp / "sample.pdf"
        in_doc.write_bytes(b"PK\x03\x04dummy")

        # 1. Real subprocess tree timeout test on _try_uno_convert:
        # Launches a python script that spawns a child sleep process; verifying timeout kills both parent & child.
        pid_file = tmp / "child_pids.txt"
        hang_script = tmp / "hang_uno.py"
        hang_script.write_text(
            "import os, subprocess, sys, time\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
            f"open({str(pid_file)!r}, 'w').write(f'{{os.getpid()}},{{child.pid}}')\n"
            "time.sleep(30)\n",
            encoding="utf-8",
        )

        with (
            patch("process_utils._find_uno_python", return_value=sys.executable),
            patch("config.UNO_CONVERT_SCRIPT", hang_script),
            patch("process_utils._recycle_soffice_listener", return_value=True) as mock_recycle,
        ):
            hit_timeout = False
            try:
                _try_uno_convert(in_doc, out_pdf, timeout=0.35)
            except TimeoutError:
                hit_timeout = True
            assert hit_timeout
            mock_recycle.assert_called_once()

        pids_text = pid_file.read_text(encoding="utf-8").strip()
        parent_pid, child_pid = (int(x) for x in pids_text.split(","))
        for _ in range(30):
            if not _is_pid_alive(parent_pid) and not _is_pid_alive(child_pid):
                break
            time.sleep(0.05)
        assert not _is_pid_alive(parent_pid), f"Timed-out UNO parent pid={parent_pid} stayed alive"
        assert not _is_pid_alive(child_pid), f"Timed-out UNO child pid={child_pid} stayed alive"

        # 1b. Parent exits immediately (rc=0) while spawned child stays alive holding inherited pipes:
        #     _try_uno_convert timeout cleanup must still kill child & return promptly without hanging.
        orphan_pid_file = tmp / "orphan_pids.txt"
        parent_exit_script = tmp / "parent_exit_uno.py"
        parent_exit_script.write_text(
            "import os, subprocess, sys\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
            f"open({str(orphan_pid_file)!r}, 'w').write(f'{{os.getpid()}},{{child.pid}}')\n"
            "sys.exit(0)\n",
            encoding="utf-8",
        )
        t_start = time.monotonic()
        with (
            patch("process_utils._find_uno_python", return_value=sys.executable),
            patch("config.UNO_CONVERT_SCRIPT", parent_exit_script),
            patch("process_utils._recycle_soffice_listener", return_value=True),
        ):
            hit_orphan_timeout = False
            try:
                _try_uno_convert(in_doc, out_pdf, timeout=0.35)
            except TimeoutError:
                hit_orphan_timeout = True
            assert hit_orphan_timeout
        elapsed_orphan = time.monotonic() - t_start
        assert elapsed_orphan < 5.0, f"Parent-exited child pipe drain hung for {elapsed_orphan:.2f}s"

        _, orphan_child_pid = (int(x) for x in orphan_pid_file.read_text(encoding="utf-8").strip().split(","))
        for _ in range(30):
            if not _is_pid_alive(orphan_child_pid):
                break
            time.sleep(0.05)
        assert not _is_pid_alive(orphan_child_pid), f"Orphan child pid={orphan_child_pid} survived after parent exit"

        # 1c. Platform-specific direct & suspended Job Object guarantees
        assert not hasattr(app_mod, "_terminate_windows_descendants_fallback"), (
            "Toolhelp descendant fallback must be removed"
        )
        unrelated_proc = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(20)"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=(os.name != "nt"),
        )
        try:
            if os.name != "nt":
                # POSIX direct _terminate_process_tree reaps surviving PGID children after parent exits
                direct_pid_file = tmp / "direct_orphan_pid.txt"
                direct_parent_script = tmp / "direct_parent_exit.py"
                direct_parent_script.write_text(
                    "import subprocess, sys\n"
                    "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
                    f"with open({str(direct_pid_file)!r}, 'w') as fh:\n"
                    "    fh.write(str(child.pid))\n"
                    "sys.exit(0)\n",
                    encoding="utf-8",
                )
                direct_proc = subprocess.Popen(
                    [sys.executable, str(direct_parent_script)],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    start_new_session=True,
                )
                rc = direct_proc.wait(timeout=5)
                assert rc == 0
                direct_child_pid = int(direct_pid_file.read_text(encoding="utf-8").strip())
                assert _is_pid_alive(direct_child_pid)

                t_direct = time.monotonic()
                _terminate_process_tree(direct_proc, label="direct_parent_exited_probe")
                assert (time.monotonic() - t_direct) < 5.0

                for _ in range(30):
                    if not _is_pid_alive(direct_child_pid):
                        break
                    time.sleep(0.05)
                assert not _is_pid_alive(direct_child_pid)
                assert unrelated_proc.poll() is None and _is_pid_alive(unrelated_proc.pid)
            else:
                # Windows 1c-i: Descendant is created ONLY after suspended parent is assigned & resumed
                resume_marker = tmp / "resumed_marker.txt"
                child_pid_out = tmp / "post_resume_child.txt"
                gated_script = tmp / "gated_spawn.py"
                gated_script.write_text(
                    "import subprocess, sys\n"
                    f"open({str(resume_marker)!r}, 'w').write('running')\n"
                    "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
                    f"open({str(child_pid_out)!r}, 'w').write(str(child.pid))\n"
                    "sys.exit(0)\n",
                    encoding="utf-8",
                )
                observed_pre_resume = {"poll": "unset", "marker_existed": True, "child_existed": True}
                real_resume = _resume_windows_process

                def spy_resume(proc_obj):
                    time.sleep(0.1)
                    observed_pre_resume["poll"] = proc_obj.poll()
                    observed_pre_resume["marker_existed"] = resume_marker.exists()
                    observed_pre_resume["child_existed"] = child_pid_out.exists()
                    return real_resume(proc_obj)

                with patch("process_utils._resume_windows_process", side_effect=spy_resume):
                    tracked_proc, tracking_meta = _spawn_tracked_subprocess(
                        [sys.executable, str(gated_script)],
                        label="suspended_resume_probe",
                    )

                try:
                    assert observed_pre_resume["poll"] is None
                    assert observed_pre_resume["marker_existed"] is False, "Parent executed before resume!"
                    assert observed_pre_resume["child_existed"] is False, "Descendant spawned before resume!"

                    for _ in range(40):
                        if child_pid_out.exists() and tracked_proc.poll() is not None:
                            break
                        time.sleep(0.05)
                    assert resume_marker.exists(), "Parent did not execute after resume"
                    spawned_child_pid = int(child_pid_out.read_text(encoding="utf-8").strip())
                    assert _is_pid_alive(spawned_child_pid)
                    assert tracked_proc.poll() == 0  # Parent already exited while child lives
                finally:
                    _terminate_process_tree(
                        tracked_proc,
                        label="suspended_resume_cleanup",
                        job_handle=tracking_meta.pop("job_handle", None),
                    )

                for _ in range(30):
                    if not _is_pid_alive(spawned_child_pid):
                        break
                    time.sleep(0.05)
                assert not _is_pid_alive(spawned_child_pid), "Job Object did not kill surviving child"
                assert unrelated_proc.poll() is None and _is_pid_alive(unrelated_proc.pid)

                # Windows 1c-ii: Job Object assignment failure never resumes child, uses no global scan,
                #                closes handle, terminates direct process, and leaves unrelated processes alive
                never_run_marker = tmp / "never_should_run.txt"
                never_run_script = tmp / "never_run.py"
                never_run_script.write_text(
                    f"open({str(never_run_marker)!r}, 'w').write('BAD')\n",
                    encoding="utf-8",
                )
                with (
                    patch("process_utils._assign_process_to_windows_job", return_value=False),
                    patch("process_utils._resume_windows_process") as mock_resume,
                    patch("process_utils._close_windows_handle", wraps=_close_windows_handle) as mock_close_hdl,
                    patch("process_utils.subprocess.run") as mock_sub_run_fail,
                ):
                    raised_assign_err = False
                    try:
                        _spawn_tracked_subprocess(
                            [sys.executable, str(never_run_script)],
                            label="assign_fail_probe",
                        )
                    except OSError:
                        raised_assign_err = True
                    assert raised_assign_err
                    mock_resume.assert_not_called()
                    mock_sub_run_fail.assert_not_called()
                    assert mock_close_hdl.call_count >= 1
                assert not never_run_marker.exists(), "Suspended process ran despite Job assignment failure!"
                assert unrelated_proc.poll() is None and _is_pid_alive(unrelated_proc.pid)

                # Windows 1c-iib: Resume failure terminates Job Object & direct process without leaking handles
                with (
                    patch("process_utils._resume_windows_process", return_value=False),
                    patch("process_utils._terminate_windows_job", wraps=_terminate_windows_job) as mock_term_job,
                ):
                    raised_resume_err = False
                    try:
                        _spawn_tracked_subprocess(
                            [sys.executable, str(never_run_script)],
                            label="resume_fail_probe",
                        )
                    except OSError:
                        raised_resume_err = True
                    assert raised_resume_err
                    mock_term_job.assert_called_once()
                assert not never_run_marker.exists()
                assert unrelated_proc.poll() is None and _is_pid_alive(unrelated_proc.pid)

                # Windows 1c-iii: Job Object creation failure kills only direct process & logs limitation
                with (
                    patch("process_utils._create_windows_kill_on_close_job", return_value=None),
                    patch("process_utils.subprocess.run") as mock_sub_run_direct,
                ):
                    direct_only_proc, direct_meta = _spawn_tracked_subprocess(
                        [sys.executable, "-c", "import time; time.sleep(20)"],
                        label="no_job_direct_probe",
                    )
                    assert direct_meta["job_handle"] is None
                    assert _is_pid_alive(direct_only_proc.pid)
                    _terminate_process_tree(direct_only_proc, label="no_job_direct_probe", job_handle=None)
                    mock_sub_run_direct.assert_not_called()
                    assert direct_only_proc.poll() is not None and not _is_pid_alive(direct_only_proc.pid)
                    assert unrelated_proc.poll() is None and _is_pid_alive(unrelated_proc.pid)
        finally:
            if unrelated_proc.poll() is None:
                unrelated_proc.kill()
                unrelated_proc.wait(timeout=3)

        # 2. _terminate_process_tree is safe & non-blocking on already-exited processes
        done_proc = subprocess.Popen([sys.executable, "-c", "print('done')"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        done_proc.wait(timeout=5)
        _terminate_process_tree(done_proc, label="already_exited_probe")
        assert done_proc.returncode == 0

        # 3. _run_soffice_convert timeout kills ONLY its own process (never invokes global _recycle_soffice_listener)
        #    and passes a finite timeout when draining pipes
        mock_proc = MagicMock()
        mock_proc.pid = 999999
        mock_proc.poll.side_effect = [None, None, None, None, None, -9]
        mock_proc.communicate.side_effect = [
            subprocess.TimeoutExpired(cmd=["soffice"], timeout=1),
            (b"", b""),
        ]
        with (
            patch("process_utils._try_uno_convert", return_value=False),
            patch("process_utils.subprocess.Popen", return_value=mock_proc),
            patch("process_utils.subprocess.run") as mock_sub_run,
            patch("process_utils._recycle_soffice_listener") as mock_global_recycle,
        ):
            hit_timeout2 = False
            try:
                _run_soffice_convert("soffice", tmp, in_doc)
            except TimeoutError:
                hit_timeout2 = True
            assert hit_timeout2
            mock_global_recycle.assert_not_called()
            mock_sub_run.assert_not_called()
            mock_proc.kill.assert_called_once()
            # Drain call MUST specify a bounded timeout so cleanup cannot hang indefinitely
            assert mock_proc.communicate.call_args_list[-1].kwargs.get("timeout") is not None

        # 4. _find_doompdf_libreoffice_pids strictly spares unrelated LibreOffice, wrong UIDs, scripts, & other jobs
        fake_proc = tmp / "fake_proc"
        fake_entries = {
            "1001": ("soffice.bin", "/usr/lib/libreoffice/program/soffice.bin --writer /home/user/private.docx", 1000),
            "1002": ("python3", "/usr/bin/python3 -c soffice.bin /tmp/lo_profile", 1000),
            "1003": ("soffice.bin", "/usr/lib/libreoffice/program/soffice.bin -env:UserInstallation=file:///tmp/doompdf_otherjob/lo_profile", 1000),
            "1004": ("soffice.bin", "/usr/lib/libreoffice/program/soffice.bin -env:UserInstallation=file:///tmp/lo_profile --accept=socket,host=127.0.0.1,port=2002;urp;StarOffice.ServiceManager", 2000),
            "1005": ("oosplash", "/usr/lib/libreoffice/program/oosplash -env:UserInstallation=file:///tmp/lo_profile --accept=socket,host=127.0.0.1,port=2002;urp;StarOffice.ServiceManager", 1000),
            "1006": ("soffice.bin", "/usr/lib/libreoffice/program/soffice.bin -env:UserInstallation=file:///tmp/lo_profile", 1000),
        }
        uid_by_pid = {}
        for pid_str, (comm_val, cmd_val, uid_val) in fake_entries.items():
            pdir = fake_proc / pid_str
            pdir.mkdir(parents=True)
            (pdir / "comm").write_text(comm_val, encoding="utf-8")
            (pdir / "cmdline").write_bytes(cmd_val.replace(" ", "\x00").encode("utf-8"))
            uid_by_pid[pid_str] = uid_val

        orig_stat = Path.stat

        def fake_stat(self, *args, **kwargs):
            if self.parent == fake_proc and self.name in uid_by_pid:
                return SimpleNamespace(st_uid=uid_by_pid[self.name])
            return orig_stat(self, *args, **kwargs)

        with patch.object(Path, "stat", fake_stat):
            matched = _find_doompdf_libreoffice_pids(
                fake_proc,
                owner_uid=1000,
                profile_dir=Path("/tmp/lo_profile"),
                exclude_pid=9999,
            )
        assert set(matched) == {1005, 1006}, f"Unexpected matched LibreOffice PIDs: {matched}"

        # 4b. _find_pgid_member_pids strictly matches active UID + PGID + SID, ignoring zombies & other groups
        pgid_proc = tmp / "pgid_proc"
        pgid_entries = {
            "2001": ("2001 (python3) Z 1 2000 2000", 1000),  # zombie
            "2002": ("2002 (soffice.bin) S 1 2000 2000", 1000),  # active target member
            "2003": ("2003 (child) R 2002 2000 2000", 1000),  # active target child
            "2004": ("2004 (other_sid) S 1 2000 9999", 1000),  # mismatched session
            "2005": ("2005 (other_uid) S 1 2000 2000", 2000),  # different UID
            "2006": ("2006 (other_pgid) S 1 3000 2000", 1000),  # different PGID
        }
        uid_pgid_map = {}
        for pstr, (stat_text, uval) in pgid_entries.items():
            pdir = pgid_proc / pstr
            pdir.mkdir(parents=True)
            (pdir / "stat").write_text(stat_text, encoding="utf-8")
            uid_pgid_map[pstr] = uval

        def fake_pgid_stat(self, *args, **kwargs):
            if self.parent == pgid_proc and self.name in uid_pgid_map:
                return SimpleNamespace(st_uid=uid_pgid_map[self.name])
            return orig_stat(self, *args, **kwargs)

        with patch.object(Path, "stat", fake_pgid_stat):
            pgid_members = _find_pgid_member_pids(
                pgid_proc,
                target_pgid=2000,
                owner_uid=1000,
                exclude_pid=9999,
                required_sid=2000,
            )
        assert set(pgid_members) == {2002, 2003}, f"Unexpected pgid members: {pgid_members}"

        # 5. Profile cleanup removes profile dir ONLY once worker & listener have both exited (never while in use)
        profile_dir = tmp / "uno_profile_probe"
        profile_dir.mkdir()
        (profile_dir / "marker.txt").write_text("active", encoding="utf-8")

        assert _remove_uno_profile_if_idle(profile_dir, worker_exited=True, listener_stopped=False) is False
        assert profile_dir.exists()
        assert _remove_uno_profile_if_idle(profile_dir, worker_exited=False, listener_stopped=True) is False
        assert profile_dir.exists()
        assert _remove_uno_profile_if_idle(profile_dir, worker_exited=True, listener_stopped=True) is True
        assert not profile_dir.exists()

    print("✓ LibreOffice process tree cleanup, UID/workflow scoping & safe profile removal OK")


def test_windows_suspended_job_object_process_tree():
    import os
    import subprocess
    import sys
    import tempfile
    import time
    from pathlib import Path
    from app import (
        _get_windows_popen_handle_int,
        _is_pid_alive,
        _spawn_tracked_subprocess,
        _terminate_process_tree,
    )

    if os.name != "nt":
        print("✓ Windows suspended Job Object real process-tree test skipped cleanly (non-Windows host)")
        return

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        resumed_file = tmp / "resumed.txt"
        child_pid_file = tmp / "child_pid.txt"
        parent_script = tmp / "real_win_job_parent.py"
        parent_script.write_text(
            "import subprocess, sys\n"
            f"with open({str(resumed_file)!r}, 'w') as rf:\n"
            "    rf.write('resumed')\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
            f"with open({str(child_pid_file)!r}, 'w') as cf:\n"
            "    cf.write(str(child.pid))\n"
            "sys.exit(0)\n",
            encoding="utf-8",
        )

        unrelated_proc = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(20)"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        proc = None
        tracking = {}
        try:
            proc, tracking = _spawn_tracked_subprocess(
                [sys.executable, str(parent_script)],
                label="real_win_job_probe",
            )
            assert isinstance(tracking.get("job_handle"), int) and tracking["job_handle"] > 0

            # Verify runtime Popen._handle type & non-destructive handle extraction
            assert isinstance(proc._handle, int)
            extracted = _get_windows_popen_handle_int(proc)
            assert extracted == int(proc._handle) and extracted > 0
            assert not getattr(proc._handle, "closed", False)

            # Parent resumes automatically after Job Object assignment, spawns child, and exits
            for _ in range(60):
                if resumed_file.exists() and child_pid_file.exists() and proc.poll() is not None:
                    break
                time.sleep(0.05)

            assert resumed_file.exists(), "Suspended subprocess failed to resume"
            assert proc.poll() == 0
            child_pid = int(child_pid_file.read_text(encoding="utf-8").strip())
            assert _is_pid_alive(child_pid), "Child must be alive after parent exits"

            # Terminate Job Object and verify surviving descendant is killed promptly while sibling stays alive
            t0 = time.monotonic()
            _terminate_process_tree(
                proc,
                label="real_win_job_probe",
                job_handle=tracking.pop("job_handle", None),
            )
            assert (time.monotonic() - t0) < 4.0

            for _ in range(30):
                if not _is_pid_alive(child_pid):
                    break
                time.sleep(0.05)
            assert not _is_pid_alive(child_pid), f"Surviving descendant pid={child_pid} was not killed by Job Object"
            assert unrelated_proc.poll() is None and _is_pid_alive(unrelated_proc.pid)
        finally:
            if tracking.get("job_handle") is not None:
                _terminate_process_tree(proc, label="real_win_job_cleanup", job_handle=tracking.pop("job_handle", None))
            if unrelated_proc.poll() is None:
                unrelated_proc.kill()
                unrelated_proc.wait(timeout=3)

    print("✓ Real Windows CREATE_SUSPENDED + Job Object assignment + NtResumeProcess + descendant kill OK")


def test_recycle_soffice_listener_pid_reuse_and_pidfd():
    import os
    import signal
    import tempfile
    from pathlib import Path
    from types import SimpleNamespace
    from unittest.mock import patch
    from app import _recycle_soffice_listener

    def _stat_line(pid: int, comm: str, state: str, starttime: str) -> str:
        # Fields: pid (comm) state ppid pgrp session tty_nr tpgid flags minflt cminflt majflt cmajflt
        #         utime stime cutime cstime priority nice num_threads itrealvalue starttime (index 19 after ') ')
        fields = [state, "1", "100", "100"] + ["0"] * 15 + [starttime]
        return f"{pid} ({comm}) {' '.join(fields)}"

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        fake_proc = tmp / "fake_proc"
        fake_proc.mkdir()

        def write_proc(pid: int, comm: str, cmdline: str, starttime: str, state: str = "S") -> None:
            pdir = fake_proc / str(pid)
            pdir.mkdir(exist_ok=True)
            (pdir / "comm").write_text(comm, encoding="utf-8")
            (pdir / "cmdline").write_bytes(cmdline.replace(" ", "\x00").encode("utf-8"))
            (pdir / "stat").write_text(_stat_line(pid, comm, state, starttime), encoding="utf-8")

        orig_stat = Path.stat
        uid_map = {4242: 1000, 4243: 1000, 4244: 1000}

        def fake_stat(self, *args, **kwargs):
            res = orig_stat(self, *args, **kwargs)
            if self.parent == fake_proc and self.name.isdigit() and int(self.name) in uid_map:
                return SimpleNamespace(st_uid=uid_map[int(self.name)], st_mode=res.st_mode)
            return res

        # Scenario A: Fallback starttime/identity guard prevents SIGKILL on PID reuse between SIGTERM and SIGKILL
        write_proc(4242, "soffice.bin", "/usr/lib/libreoffice/program/soffice.bin -env:UserInstallation=file:///tmp/lo_profile", "111111")
        write_proc(4243, "soffice.bin", "/usr/lib/libreoffice/program/soffice.bin -env:UserInstallation=file:///tmp/lo_profile", "222222")
        write_proc(4244, "soffice.bin", "/usr/lib/libreoffice/program/soffice.bin -env:UserInstallation=file:///tmp/lo_profile", "333333")

        kill_calls = []

        def fake_os_kill(pid: int, sig: int) -> None:
            kill_calls.append((pid, sig))
            if sig != 15:
                return
            if pid == 4242:
                # PID 4242 exited cleanly and an unrelated nginx reused PID 4242!
                write_proc(4242, "nginx", "/usr/sbin/nginx -g daemon off;", "999999")
            elif pid == 4243:
                # Even if an unrelated soffice.bin started at PID 4243, starttime changed!
                write_proc(4243, "soffice.bin", "/usr/lib/libreoffice/program/soffice.bin --calc", "888888")
            elif pid == 4244:
                # 4244 did NOT exit and stayed alive (exact same starttime=333333) -> should get SIGKILL!
                pass

        with (
            patch.object(Path, "stat", fake_stat),
            patch("process_utils.os.pidfd_open", side_effect=PermissionError("no pidfd in seccomp"), create=True),
            patch("process_utils.signal.pidfd_send_signal", create=True),
            patch("process_utils.os.kill", side_effect=fake_os_kill),
        ):
            ok_fallback = _recycle_soffice_listener(
                profile_dir=Path("/tmp/lo_profile"),
                reason="pid reuse test fallback",
                _proc_root=fake_proc,
                _platform_name="posix",
                _owner_uid=1000,
            )

        sigkill_val = getattr(signal, "SIGKILL", 9)
        assert ok_fallback is False  # 4244 mocked as refusing termination in fake_proc
        assert (4242, 15) in kill_calls and (4243, 15) in kill_calls and (4244, 15) in kill_calls
        sigkill_pids = [p for p, s in kill_calls if s == sigkill_val]
        assert sigkill_pids == [4244], f"Expected SIGKILL strictly on [4244], got {kill_calls}"

        # Scenario B: pidfd_open + pidfd_send_signal pins exact process & skips newcomer on PID reuse
        write_proc(4242, "soffice.bin", "/usr/lib/libreoffice/program/soffice.bin -env:UserInstallation=file:///tmp/lo_profile", "111111")
        for p_rm in (fake_proc / "4243", fake_proc / "4244"):
            for child_f in p_rm.iterdir():
                child_f.unlink()
            p_rm.rmdir()

        pidfd_calls = []
        closed_fds = []
        real_close = os.close
        pidfd_exited = {"4242": False}

        def fake_pidfd_send(fd: int, sig: int) -> None:
            pidfd_calls.append((fd, sig))
            if fd != 777:
                return
            if sig == 15:
                pidfd_exited["4242"] = True
                # Simulate unrelated process reusing PID 4242 immediately after SIGTERM!
                write_proc(4242, "nginx", "/usr/sbin/nginx", "999999")
            elif sig == 0 and pidfd_exited["4242"]:
                raise ProcessLookupError("Original process behind pidfd exited")

        def fake_close(fd: int) -> None:
            if fd == 777:
                closed_fds.append(fd)
            else:
                real_close(fd)

        with (
            patch.object(Path, "stat", fake_stat),
            patch("process_utils.os.pidfd_open", return_value=777, create=True) as mock_pidfd_open,
            patch("process_utils.signal.pidfd_send_signal", side_effect=fake_pidfd_send, create=True),
            patch("process_utils.os.close", side_effect=fake_close),
            patch("process_utils.os.kill") as mock_os_kill,
        ):
            ok_pidfd = _recycle_soffice_listener(
                profile_dir=Path("/tmp/lo_profile"),
                reason="pidfd test",
                _proc_root=fake_proc,
                _platform_name="posix",
                _owner_uid=1000,
            )

        assert ok_pidfd is True
        mock_pidfd_open.assert_called_once_with(4242, 0)
        mock_os_kill.assert_not_called()
        assert (777, 15) in pidfd_calls
        assert (777, sigkill_val) not in pidfd_calls
        assert closed_fds == [777], "pidfd must be closed without FD leaks"

    print("✓ _recycle_soffice_listener pidfd & starttime PID reuse protection OK")


def test_recycle_soffice_listener_permission_and_partial_failure():
    import os
    import shutil
    import signal
    import tempfile
    from pathlib import Path
    from types import SimpleNamespace
    from unittest.mock import patch
    from app import _recycle_soffice_listener, _remove_uno_profile_if_idle

    def _stat_line(pid: int, comm: str, state: str, starttime: str) -> str:
        fields = [state, "1", "100", "100"] + ["0"] * 15 + [starttime]
        return f"{pid} ({comm}) {' '.join(fields)}"

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        fake_proc = tmp / "fake_proc_perm"
        fake_proc.mkdir()
        uno_profile = tmp / "lo_profile"
        uno_profile.mkdir()
        (uno_profile / "marker.txt").write_text("in-use", encoding="utf-8")

        def reset_proc(entries):
            for child in list(fake_proc.iterdir()):
                shutil.rmtree(child)
            for pid, (comm, cmdline, starttime) in entries.items():
                pdir = fake_proc / str(pid)
                pdir.mkdir(exist_ok=True)
                (pdir / "comm").write_text(comm, encoding="utf-8")
                (pdir / "cmdline").write_bytes(cmdline.replace(" ", "\x00").encode("utf-8"))
                (pdir / "stat").write_text(_stat_line(pid, comm, "S", starttime), encoding="utf-8")

        def remove_proc(pid: int) -> None:
            pdir = fake_proc / str(pid)
            if pdir.exists():
                shutil.rmtree(pdir)

        orig_stat = Path.stat
        lo_cmd = "/usr/lib/libreoffice/program/soffice.bin -env:UserInstallation=file:///tmp/lo_profile"

        def fake_stat(self, *args, **kwargs):
            res = orig_stat(self, *args, **kwargs)
            if self.parent == fake_proc and self.name.isdigit():
                return SimpleNamespace(st_uid=1000, st_mode=res.st_mode)
            return res

        real_close = os.close

        def run_case(entries, pidfd_open_fn, pidfd_send_fn, os_kill_fn):
            reset_proc(entries)
            opened_fds = []
            closed_fds = []

            def wrapped_pidfd_open(pid: int, flags: int = 0) -> int:
                fd = pidfd_open_fn(pid, flags)
                opened_fds.append(fd)
                return fd

            def wrapped_close(fd: int) -> None:
                if fd >= 7000:
                    assert fd not in closed_fds, f"Double-close on pidfd {fd}"
                    closed_fds.append(fd)
                else:
                    real_close(fd)

            with (
                patch.object(Path, "stat", fake_stat),
                patch("process_utils.os.pidfd_open", side_effect=wrapped_pidfd_open, create=True),
                patch("process_utils.signal.pidfd_send_signal", side_effect=pidfd_send_fn, create=True),
                patch("process_utils.os.close", side_effect=wrapped_close),
                patch("process_utils.os.kill", side_effect=os_kill_fn),
            ):
                ok = _recycle_soffice_listener(
                    profile_dir=Path("/tmp/lo_profile"),
                    reason="permission matrix test",
                    _proc_root=fake_proc,
                    _platform_name="posix",
                    _owner_uid=1000,
                )

            assert sorted(opened_fds) == sorted(closed_fds), (
                f"Leaked or mismatched pidfds: opened={opened_fds}, closed={closed_fds}"
            )
            return ok, opened_fds, closed_fds

        sigkill_val = getattr(signal, "SIGKILL", 9)

        # 1a. pidfd SIGTERM PermissionError -> safe revalidated os.kill fallback kills original & closes pidfd
        kill_log_1a = []

        def os_kill_1a(pid: int, sig: int) -> None:
            kill_log_1a.append((pid, sig))
            remove_proc(pid)

        ok_1a, opened_1a, _ = run_case(
            {5101: ("soffice.bin", lo_cmd, "101")},
            lambda pid, flags: 7001,
            lambda fd, sig: (_ for _ in ()).throw(PermissionError("pidfd_send_signal blocked")),
            os_kill_1a,
        )
        assert ok_1a is True
        assert kill_log_1a == [(5101, 15)]
        assert opened_1a == [7001]

        # 1b. pidfd SIGTERM PermissionError when PID reused concurrently -> fallback must NOT signal newcomer
        kill_log_1b = []

        def pidfd_send_1b(fd: int, sig: int) -> None:
            pdir = fake_proc / "5101"
            (pdir / "comm").write_text("nginx", encoding="utf-8")
            (pdir / "cmdline").write_bytes(b"/usr/sbin/nginx")
            (pdir / "stat").write_text(_stat_line(5101, "nginx", "S", "9999"), encoding="utf-8")
            raise PermissionError("pidfd_send_signal blocked")

        ok_1b, opened_1b, _ = run_case(
            {5101: ("soffice.bin", lo_cmd, "101")},
            lambda pid, flags: 7002,
            pidfd_send_1b,
            lambda pid, sig: kill_log_1b.append((pid, sig)),
        )
        assert ok_1b is True  # Original LibreOffice process exited (PID reused by nginx)
        assert kill_log_1b == []
        assert opened_1b == [7002]

        # 1c. pidfd SIGTERM denied AND fallback os.kill SIGTERM denied -> unresolved (False) & profile preserved
        ok_1c, opened_1c, _ = run_case(
            {5101: ("soffice.bin", lo_cmd, "101")},
            lambda pid, flags: 7003,
            lambda fd, sig: (_ for _ in ()).throw(PermissionError("pidfd blocked")),
            lambda pid, sig: (_ for _ in ()).throw(PermissionError("os.kill blocked")),
        )
        assert ok_1c is False
        assert opened_1c == [7003]
        assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_1c) is False
        assert uno_profile.exists() and (uno_profile / "marker.txt").exists()

        # 2. Direct fallback os.kill(SIGTERM) PermissionError -> unresolved (False) & profile preserved
        ok_2, opened_2, _ = run_case(
            {5201: ("soffice.bin", lo_cmd, "201")},
            lambda pid, flags: (_ for _ in ()).throw(PermissionError("no pidfd_open")),
            lambda fd, sig: None,
            lambda pid, sig: (_ for _ in ()).throw(PermissionError("kill denied")),
        )
        assert ok_2 is False
        assert opened_2 == []
        assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_2) is False
        assert uno_profile.exists()

        # 3 & 5 & 6. One target succeeds while another fails -> MUST return False & prevent profile removal & close all pidfds
        fd_map_3 = {5301: 7011, 5302: 7012}
        kill_log_3 = []

        def pidfd_send_3(fd: int, sig: int) -> None:
            if fd == 7011 and sig == 15:
                remove_proc(5301)
                return
            if fd == 7011 and sig == 0:
                raise ProcessLookupError("5301 exited")
            raise PermissionError("5302 denied")

        def os_kill_3(pid: int, sig: int) -> None:
            kill_log_3.append((pid, sig))
            raise PermissionError("5302 os.kill denied")

        ok_3, opened_3, _ = run_case(
            {
                5301: ("soffice.bin", lo_cmd, "301"),
                5302: ("soffice.bin", lo_cmd, "302"),
            },
            lambda pid, flags: fd_map_3[pid],
            pidfd_send_3,
            os_kill_3,
        )
        assert ok_3 is False, "Partial success on 5301 must not hide unresolved failure on 5302"
        assert sorted(opened_3) == [7011, 7012]
        assert kill_log_3 == [(5302, 15)]
        assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_3) is False
        assert uno_profile.exists()

        # 4. Listener remains alive past SIGKILL (including pidfd_send_signal(fd, 0) raising PermissionError) -> False
        pidfd_sigkill_seen = []

        def pidfd_send_4(fd: int, sig: int) -> None:
            if sig == 0:
                raise PermissionError("probe blocked; must verify via /proc instead of assuming dead")
            pidfd_sigkill_seen.append((fd, sig))
            if sig == sigkill_val:
                # Target refuses termination / still present in /proc
                return

        ok_4, opened_4, _ = run_case(
            {5401: ("soffice.bin", lo_cmd, "401")},
            lambda pid, flags: 7021,
            pidfd_send_4,
            lambda pid, sig: None,
        )
        assert ok_4 is False
        assert (7021, sigkill_val) in pidfd_sigkill_seen
        assert opened_4 == [7021]
        assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_4) is False
        assert uno_profile.exists()

        # 6b. Scan->pidfd_open race where target disappears after pidfd_open -> FD closed cleanly, no leak
        def pidfd_open_6b(pid: int, flags: int = 0) -> int:
            remove_proc(pid)
            return 7031

        ok_6b, opened_6b, _ = run_case(
            {5501: ("soffice.bin", lo_cmd, "501")},
            pidfd_open_6b,
            lambda fd, sig: None,
            lambda pid, sig: None,
        )
        assert ok_6b is True
        assert opened_6b == [7031]

        # 6c. Unexpected exception after opening one pidfd closes every opened FD in finally & returns False
        fd_map_6c = {5601: 7041, 5602: 7042}

        def pidfd_send_6c(fd: int, sig: int) -> None:
            if fd == 7042:
                raise RuntimeError("simulated mid-loop error")

        ok_6c, opened_6c, _ = run_case(
            {
                5601: ("soffice.bin", lo_cmd, "601"),
                5602: ("soffice.bin", lo_cmd, "602"),
            },
            lambda pid, flags: fd_map_6c[pid],
            pidfd_send_6c,
            lambda pid, sig: None,
        )
        assert ok_6c is False
        assert sorted(opened_6c) == [7041, 7042]

    print("✓ _recycle_soffice_listener permission denied, partial failure & pidfd leak guards OK")


def test_recycle_soffice_listener_missing_or_incomplete_proc():
    import logging
    import tempfile
    from pathlib import Path
    from types import SimpleNamespace
    from unittest.mock import patch
    from app import (
        ProcScanError,
        _find_doompdf_libreoffice_pids,
        _find_doompdf_libreoffice_targets,
        _recycle_soffice_listener,
        _remove_uno_profile_if_idle,
    )

    class _LogCaptureHandler(logging.Handler):
        def __init__(self):
            super().__init__()
            self.messages = []

        def emit(self, record):
            self.messages.append(self.format(record))

    app_logger = logging.getLogger("doompdf")
    cap_handler = _LogCaptureHandler()
    app_logger.addHandler(cap_handler)

    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            uno_profile = tmp / "lo_profile"
            uno_profile.mkdir()
            (uno_profile / "marker.txt").write_text("active", encoding="utf-8")

            # 1. Missing /proc: targets & pids raise ProcScanError; recycle returns False, logs reason & keeps profile
            missing_proc = tmp / "does_not_exist_proc"
            raised_missing_targets = False
            try:
                _find_doompdf_libreoffice_targets(missing_proc, owner_uid=1000)
            except ProcScanError:
                raised_missing_targets = True
            assert raised_missing_targets

            raised_missing_pids = False
            try:
                _find_doompdf_libreoffice_pids(missing_proc, owner_uid=1000)
            except ProcScanError:
                raised_missing_pids = True
            assert raised_missing_pids

            cap_handler.messages.clear()
            ok_missing = _recycle_soffice_listener(
                profile_dir=Path("/tmp/lo_profile"),
                reason="missing proc probe",
                _proc_root=missing_proc,
                _platform_name="posix",
                _owner_uid=1000,
            )
            assert ok_missing is False
            assert any("Cannot verify" in m and "missing" in m for m in cap_handler.messages), cap_handler.messages
            assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_missing) is False
            assert uno_profile.exists() and (uno_profile / "marker.txt").exists()

            # 2a. Inaccessible /proc (iterdir PermissionError): raises ProcScanError, returns False, logs & keeps profile
            inaccessible_proc = tmp / "inaccessible_proc"
            inaccessible_proc.mkdir()
            orig_iterdir = Path.iterdir

            def deny_proc_iterdir(self):
                if self == inaccessible_proc:
                    raise PermissionError("proc dir unreadable")
                return orig_iterdir(self)

            with patch.object(Path, "iterdir", deny_proc_iterdir):
                raised_iter_err = False
                try:
                    _find_doompdf_libreoffice_targets(inaccessible_proc, owner_uid=1000)
                except ProcScanError:
                    raised_iter_err = True
                assert raised_iter_err

                cap_handler.messages.clear()
                ok_iter_denied = _recycle_soffice_listener(
                    profile_dir=Path("/tmp/lo_profile"),
                    reason="inaccessible proc iterdir probe",
                    _proc_root=inaccessible_proc,
                    _platform_name="posix",
                    _owner_uid=1000,
                )
            assert ok_iter_denied is False
            assert any("Cannot verify" in m for m in cap_handler.messages), cap_handler.messages
            assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_iter_denied) is False
            assert uno_profile.exists()

            # 2b. Incomplete scan: owned /proc/<pid> raises PermissionError on cmdline read -> ProcScanError & False
            partial_proc = tmp / "partial_proc"
            (partial_proc / "6101").mkdir(parents=True)
            (partial_proc / "6101" / "comm").write_text("python3", encoding="utf-8")
            (partial_proc / "6101" / "cmdline").write_bytes(b"/usr/bin/python3")
            (partial_proc / "6102").mkdir(parents=True)
            (partial_proc / "6102" / "comm").write_text("soffice.bin", encoding="utf-8")
            (partial_proc / "6102" / "cmdline").write_bytes(b"unreadable")

            orig_stat = Path.stat
            orig_read_bytes = Path.read_bytes

            def fake_stat_610x(self, *args, **kwargs):
                res = orig_stat(self, *args, **kwargs)
                if self.parent == partial_proc and self.name.isdigit():
                    return SimpleNamespace(st_uid=1000, st_mode=res.st_mode)
                return res

            def fake_read_bytes_6102(self):
                if self == (partial_proc / "6102" / "cmdline"):
                    raise PermissionError("cmdline access denied")
                return orig_read_bytes(self)

            with (
                patch.object(Path, "stat", fake_stat_610x),
                patch.object(Path, "read_bytes", fake_read_bytes_6102),
            ):
                raised_partial = False
                try:
                    _find_doompdf_libreoffice_pids(partial_proc, owner_uid=1000)
                except ProcScanError:
                    raised_partial = True
                assert raised_partial

                cap_handler.messages.clear()
                ok_partial = _recycle_soffice_listener(
                    profile_dir=Path("/tmp/lo_profile"),
                    reason="incomplete proc entry probe",
                    _proc_root=partial_proc,
                    _platform_name="posix",
                    _owner_uid=1000,
                )
            assert ok_partial is False
            assert any("Cannot verify" in m and "Incomplete" in m for m in cap_handler.messages), cap_handler.messages
            assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_partial) is False
            assert uno_profile.exists()

            # 2c. Incomplete scan where entry.stat() itself raises PermissionError -> cannot verify ownership -> False
            def fake_stat_entry_denied(self, *args, **kwargs):
                if self == (partial_proc / "6102"):
                    raise PermissionError("hidepid entry stat denied")
                return fake_stat_610x(self, *args, **kwargs)

            with patch.object(Path, "stat", fake_stat_entry_denied):
                ok_stat_denied = _recycle_soffice_listener(
                    profile_dir=Path("/tmp/lo_profile"),
                    reason="entry stat denied probe",
                    _proc_root=partial_proc,
                    _platform_name="posix",
                    _owner_uid=1000,
                )
            assert ok_stat_denied is False
            assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_stat_denied) is False
            assert uno_profile.exists()

            # 3. Genuinely empty, successfully scanned /proc (and foreign-UID process whose cmdline isn't needed):
            #    returns [] / True cleanly and allows profile removal
            empty_proc = tmp / "empty_proc"
            empty_proc.mkdir()
            assert _find_doompdf_libreoffice_targets(empty_proc, owner_uid=1000) == []
            assert _find_doompdf_libreoffice_pids(empty_proc, owner_uid=1000) == []
            ok_empty = _recycle_soffice_listener(
                profile_dir=Path("/tmp/lo_profile"),
                reason="empty proc probe",
                _proc_root=empty_proc,
                _platform_name="posix",
                _owner_uid=1000,
            )
            assert ok_empty is True

            # Also verify a foreign-UID entry whose cmdline is unreadable is skipped safely (not same user)
            (empty_proc / "7001").mkdir()

            def fake_stat_foreign(self, *args, **kwargs):
                res = orig_stat(self, *args, **kwargs)
                if self == (empty_proc / "7001"):
                    return SimpleNamespace(st_uid=2000, st_mode=res.st_mode)
                return res

            with patch.object(Path, "stat", fake_stat_foreign):
                assert _find_doompdf_libreoffice_targets(empty_proc, owner_uid=1000) == []
                assert _recycle_soffice_listener(
                    profile_dir=Path("/tmp/lo_profile"),
                    reason="foreign uid only probe",
                    _proc_root=empty_proc,
                    _platform_name="posix",
                    _owner_uid=1000,
                ) is True

            assert _remove_uno_profile_if_idle(uno_profile, worker_exited=True, listener_stopped=ok_empty) is True
            assert not uno_profile.exists()
    finally:
        app_logger.removeHandler(cap_handler)

    print("✓ _recycle_soffice_listener missing, inaccessible & genuinely empty /proc checks OK")


def test_sanitize_download_filename():
    from app import MAX_DOWNLOAD_FILENAME_LEN, _sanitize_download_filename

    # 1. Strips POSIX and Windows path traversal / separators
    assert _sanitize_download_filename("../../etc/passwd.pdf", default_stem="document", ext=".pdf", prefix="DOOM_PDF_") == "DOOM_PDF_passwd.pdf"
    assert _sanitize_download_filename(r"C:\Users\evil\..\secret\report.docx", default_stem="document", ext=".docx", prefix="DOOM_PDF_") == "DOOM_PDF_report.docx"
    assert _sanitize_download_filename("../../../", default_stem="document", ext=".pdf", prefix="DOOM_PDF_") == "DOOM_PDF_document.pdf"

    # 2. Strips control chars (CR, LF, NUL, C1), quotes, and header-injection delimiters
    dirty = 'my"evil\r\nSet-Cookie: a=1\x00\x07\x1f\x85\'`;.pdf'
    cleaned = _sanitize_download_filename(dirty, default_stem="document", ext=".pdf", prefix="DOOM_PDF_")
    assert cleaned.startswith("DOOM_PDF_") and cleaned.endswith(".pdf")
    for forbidden in ("/", "\\", '"', "'", "`", ";", ":", "\r", "\n", "\x00", "\x07", "\x1f", "\x85"):
        assert forbidden not in cleaned, f"Forbidden char {forbidden!r} remained in {cleaned!r}"

    # 3. Enforces hard 120-character limit while preserving prefix, suffix, and extension
    very_long = ("a" * 300) + ".pdf"
    capped = _sanitize_download_filename(very_long, default_stem="document", ext=".pdf", prefix="DOOM_PDF_", suffix="_edited")
    assert len(capped) == MAX_DOWNLOAD_FILENAME_LEN == 120, f"Expected len 120, got {len(capped)}"
    assert capped.startswith("DOOM_PDF_") and capped.endswith("_edited.pdf"), capped

    # 4. Defense-in-depth on job metadata (ext=None preserves valid extension or falls back cleanly)
    assert _sanitize_download_filename("DOOM_PDF_clean.docx", default_stem="DOOM_PDF_output", ext=None) == "DOOM_PDF_clean.docx"
    assert _sanitize_download_filename("../../evil\r\n\"name\".pdf", default_stem="DOOM_PDF_output", ext=None) == "evilname.pdf"
    assert _sanitize_download_filename("..pdf", default_stem="document", ext=".pdf", prefix="DOOM_PDF_") == "DOOM_PDF_document.pdf"
    assert _sanitize_download_filename("", default_stem="DOOM_PDF_output", ext=None) == "DOOM_PDF_output"
    assert _sanitize_download_filename(None, default_stem="DOOM_PDF_output", ext=None) == "DOOM_PDF_output"

    # 5. Strips separators/quotes/control chars in non-extension fallback too
    meta_long = "../../" + ("b" * 200) + "\r\n\".pdf"
    meta_capped = _sanitize_download_filename(meta_long, default_stem="DOOM_PDF_output", ext=None)
    assert len(meta_capped) == 120
    assert meta_capped.endswith(".pdf")
    assert "/" not in meta_capped and "\\" not in meta_capped and '"' not in meta_capped and "\r" not in meta_capped

    print("✓ Download filename sanitizer OK")


def test_cors_allowlist_and_api_key_auth():
    import logging
    from unittest.mock import patch
    import config as config_mod
    import app as app_mod

    # 1. Verify ALLOWED_ORIGINS parser handles whitespace, trailing slashes, and duplicates
    assert app_mod._parse_allowed_origins("https://a.example.com/, http://localhost:5173, https://a.example.com") == [
        "https://a.example.com",
        "http://localhost:5173",
    ]
    assert "https://doom-pdf.vercel.app" in app_mod.ALLOWED_ORIGINS
    assert "http://localhost:5173" in app_mod.ALLOWED_ORIGINS

    # 2. Verify disallowed origin does not receive Access-Control-Allow-Origin while allowlisted origin does
    with TestClient(app) as c:
        ok_cors = c.get("/health", headers={"Origin": "https://doom-pdf.vercel.app"})
        assert ok_cors.headers.get("access-control-allow-origin") == "https://doom-pdf.vercel.app"
        bad_cors = c.get("/health", headers={"Origin": "https://evil.example.com"})
        assert bad_cors.headers.get("access-control-allow-origin") is None

        # 3. Verify API_KEY enforced on all 7 expensive routes while /health & job routes stay open
        protected_routes = [
            "/api/word-to-pdf",
            "/api/ppt-to-pdf",
            "/api/pdf-to-word",
            "/api/pdf-layout",
            "/api/inspect-pdf",
            "/api/pdf-edit",
            "/api/apply-pdf-edits",
        ]
        with patch.object(config_mod, "API_KEY", "test-secret-key"):
            for route in protected_routes:
                missing_res = c.post(route)
                assert missing_res.status_code == 401, f"{route} without key returned {missing_res.status_code}"
                wrong_res = c.post(route, headers={"X-API-Key": "wrong-key"})
                assert wrong_res.status_code == 401, f"{route} with wrong key returned {wrong_res.status_code}"
            # /health and job routes remain accessible without X-API-Key
            assert c.get("/health").status_code == 200
            assert c.get("/api/jobs/nonexistent").status_code == 404
            assert c.get("/api/jobs/nonexistent/download").status_code == 404
            # Correct key passes dependency (returns 422 missing file, not 401)
            ok_key_res = c.post("/api/inspect-pdf", headers={"X-API-Key": "test-secret-key"})
            assert ok_key_res.status_code != 401, ok_key_res.status_code

        # 4. Verify unset API_KEY logs a warning and allows request
        warnings: list[str] = []

        class WarnCap(logging.Handler):
            def emit(self, record: logging.LogRecord) -> None:
                if record.levelno >= logging.WARNING:
                    warnings.append(record.getMessage())

        app_logger = logging.getLogger("doompdf")
        h = WarnCap()
        app_logger.addHandler(h)
        try:
            with patch.object(config_mod, "API_KEY", ""):
                res_unset = c.post("/api/inspect-pdf")
                assert res_unset.status_code != 401
        finally:
            app_logger.removeHandler(h)
        assert any("API_KEY" in w for w in warnings), warnings

    print("✓ CORS allowlist & X-API-Key auth dependency OK")


if __name__ == "__main__":
    test_health_endpoint()
    test_magic_bytes_validation_mismatch()
    test_oversized_upload_413()
    test_inspect_pdf()
    test_apply_pdf_edits()
    test_concurrency_queue()
    test_soffice_convert_flags_env_and_timeout()
    test_async_jobs_and_chunked_pdf_to_word()
    test_memory_optimizations()
    test_pdf_layout_and_paragraph_edit()
    test_exact_style_trace_opacity_baseline_and_font_resolution()
    test_two_tier_native_reuse_mixed_spans_and_memory()
    test_cors_content_disposition_doc_validation_and_pdf2docx_layout()
    test_rotated_inline_edit_and_added_text_defaults()
    test_ppt_to_pdf_endpoint()
    test_generic_error_responses_do_not_leak_exceptions()
    test_rate_limiting_and_proxy_ip_safety()
    test_bounded_conversion_queue_and_rejections()
    test_temp_file_cleanup_boundaries_and_stale_jobs()
    test_pdf_resource_limits_and_timeouts()
    test_pymupdf_timeout_holds_semaphore_and_temp_until_thread_exits()
    test_cross_worker_temp_dir_protection_and_crash_orphan_cleanup()
    test_concurrent_queue_capacity_expiry_and_rate_limit_bounds()
    test_libreoffice_timeout_cleans_listener_and_profile()
    test_windows_suspended_job_object_process_tree()
    test_recycle_soffice_listener_pid_reuse_and_pidfd()
    test_recycle_soffice_listener_permission_and_partial_failure()
    test_recycle_soffice_listener_missing_or_incomplete_proc()
    test_sanitize_download_filename()
    test_cors_allowlist_and_api_key_auth()
    print("\nALL SERVER TESTS PASSED PERFECTLY!")
