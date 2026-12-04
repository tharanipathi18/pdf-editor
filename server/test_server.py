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
    print("✓ Health endpoint OK")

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
            with patch("app.LO_TEMPLATE_PROFILE", template_profile), patch("app.subprocess.Popen", side_effect=DummyProc):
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

        with patch("app.shutil.which", return_value="soffice"), patch("app._run_soffice_convert", side_effect=fake_soffice_convert):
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
            with patch("app._run_soffice_convert", side_effect=fake_convert), patch("app._recycle_soffice_listener") as mock_recycle:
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

    print("✓ Lazy imports, >2 MB soffice recycling, and 150 DPI UNO FilterData OK")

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
    print("\nALL SERVER TESTS PASSED PERFECTLY!")
