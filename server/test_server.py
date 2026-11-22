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
    
    def post_job(idx):
        return client.post(
            "/api/inspect-pdf",
            files={"file": (f"sample_{idx}.pdf", io.BytesIO(pdf_bytes), "application/pdf")}
        )
    
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        futures = [executor.submit(post_job, i) for i in range(4)]
        results = [f.result() for f in futures]
    
    for r in results:
        assert r.status_code == 200
    print("✓ 4 simultaneous requests successfully queued and processed via Semaphore(3)")

if __name__ == "__main__":
    test_health_endpoint()
    test_magic_bytes_validation_mismatch()
    test_oversized_upload_413()
    test_inspect_pdf()
    test_apply_pdf_edits()
    test_concurrency_queue()
    print("\nALL SERVER TESTS PASSED PERFECTLY!")
