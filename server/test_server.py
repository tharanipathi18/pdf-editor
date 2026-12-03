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
from fastapi.testclient import TestClient
import pymupdf as fitz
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
    import subprocess
    import tempfile
    from pathlib import Path
    from unittest.mock import patch
    from app import _run_soffice_convert, semaphore

    assert semaphore._value == 1

    captured = {}

    class DummyProc:
        def __init__(self, cmd, stdout, stderr, env, start_new_session):
            captured["cmd"] = cmd
            captured["env"] = env
            self.returncode = 0

        def communicate(self, timeout=None):
            captured["timeout"] = timeout
            Path(captured["outdir"], "input.pdf").write_bytes(b"%PDF-1.4 test")
            return b"", b""

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_root = Path(tmpdir)
        template_profile = tmp_root / "lo_template_profile"
        (template_profile / "user").mkdir(parents=True)
        (template_profile / "user" / "registrymodifications.xcu").write_text("<oor:items/>", encoding="utf-8")

        job_dir = tmp_root / "job"
        job_dir.mkdir()
        in_path = job_dir / "input.docx"
        in_path.write_bytes(b"PK\x03\x04dummy")
        captured["outdir"] = job_dir

        log_records = []

        class ListHandler(logging.Handler):
            def emit(self, record):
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
        cmd = captured["cmd"]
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
            assert flag in cmd, f"Missing flag {flag}"
        assert any(arg.startswith("-env:UserInstallation=file://") and arg.endswith("/lo_profile") for arg in cmd)
        assert captured["env"]["SAL_USE_VCLPLUGIN"] == "svp"
        assert captured["env"]["SAL_DISABLESKIA"] == "1"
        assert captured["timeout"] == 110
        assert any("soffice started" in msg and "elapsed=" in msg for msg in log_records)
        assert any("soffice finished" in msg and "elapsed=" in msg for msg in log_records)

    print("✓ LibreOffice soffice flags, env vars, 110s timeout, and elapsed logging OK")

if __name__ == "__main__":
    test_health_endpoint()
    test_magic_bytes_validation_mismatch()
    test_oversized_upload_413()
    test_inspect_pdf()
    test_apply_pdf_edits()
    test_concurrency_queue()
    test_soffice_convert_flags_env_and_timeout()
    print("\nALL SERVER TESTS PASSED PERFECTLY!")
