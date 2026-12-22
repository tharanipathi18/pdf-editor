# Test Baseline Findings

Recorded while establishing the test baseline on branch `word` (without changing application behavior).

## 1. Python Backend (`server/test_server.py`)

### Environment gaps
- **`pytest` is not installed** in either local Python interpreter (`Python 3.11.9` or `Python 3.14.7`), so `npm run test:server` (`pytest server/`) fails locally until `pytest` is installed.
- **`httpx` is missing in Python 3.11.9** (it has `httpx2` instead), so `fastapi.testclient.TestClient` cannot import there. `server/test_server.py` was executed using local Python 3.14.7 (`httpx 0.28.1`).
- CI installs `pytest` and `httpx` explicitly alongside `server/requirements.txt` on Python 3.11.

### Real bug found
- **`_sanitize_download_filename("..pdf", ...)` differs between Python 3.11 and Python 3.14** (`server/app.py` / `test_sanitize_download_filename` in `server/test_server.py`):
  - On Python 3.11: `Path("..pdf").stem` is `"."` and `.suffix` is `".pdf"`, so `_sanitize_download_filename("..pdf", default_stem="document", ext=".pdf", prefix="DOOM_PDF_")` returns `"DOOM_PDF_document.pdf"` (test passes).
  - On Python 3.14: `Path("..pdf").stem` is `"..pdf"` and `.suffix` is `""`, so the function returns `"DOOM_PDF_..pdf.pdf"` instead of `"DOOM_PDF_document.pdf"` (test **fails** at line 2761).
  - All other 29 test functions in `server/test_server.py` passed under Python 3.14 (28 pre-existing tests plus `test_cors_allowlist_and_api_key_auth`, which was run separately after `__main__` aborted at line 2870).

### Minor test / warning observations
- `fitz` deprecation warning (`FutureWarning: The fitz API is deprecated...`) appears from `pdf2docx` internals on Python 3.14 / PyMuPDF 2.1.
- Starlette logs a deprecation warning about using `httpx` with `starlette.testclient` on FastAPI 0.165.0 (`Python 3.14.7`).

## 2. JavaScript Test Scripts (`scripts/test-*.js`)

All 8 scripts run headlessly under Node (`v24.21.0`), with no browser required. Current results:

| Script | Status | Notes |
| --- | --- | --- |
| `scripts/test-engines.js` | **PASS** | Pure client-side PDF merge/split/compress. Emits advisory stderr warning from `pdfjs-dist` (`Please use the legacy build in Node.js environments.`). |
| `scripts/test-visual-editor-engine.js` | **PASS** | Pure client-side visual burn/coordinate test. |
| `scripts/test-all-tool-previews.js` | **FAIL** | Steps 1–5 pass headlessly, then step 6 (`pdf-to-word`) attempts a live call to `https://doom-pdf.onrender.com` and fails with `Conversion server is waking up...`. Step 8 (`edit-pdf`) also calls the live backend. |
| `scripts/test-editor-and-convert.js` | **FAIL** | Section 1 (`burnVisualElementsToPdf`) passes headlessly; section 2 (`pdfToWord`) requires a live backend server (`https://doom-pdf.onrender.com`). |
| `scripts/test-layout-preservation.js` | **FAIL** | PDF generation succeeds headlessly; fails in `pdfToWord` (and also calls `wordToPdf`) because it requires a live backend server. |
| `scripts/test-phase4-features.js` | **FAIL** | Tests 1–2 (`protect-pdf`, `unlock-pdf`) pass headlessly; Tests 3–4 (`pdfToWord`, `wordToPdf`) require a live backend server. Test 5 (`scan-pdf`) was not reached. |
| `scripts/test-phase5-features.js` | **FAIL** | Test 1 (`burnVisualElementsToPdf`) passes headlessly; Tests 2–3 (`pdfToWord`, `wordToPdf`) require a live backend server. |
| `scripts/test-url-security.js` | **FAIL** (6 pass, 3 fail) | Untracked file in the working tree. Uses `node:test` and runs without network, but 3 tests import deleted modules removed in commit `dbbfda0` (`src/lib/adminService.js` and `/src/components/AdSlot.jsx`). |

### Additional potential app bug noticed in test output
- **Double `DOOM_PDF_` prefix on Unlock PDF output filename**: In `scripts/test-phase4-features.js`, unlocking `DOOM_PDF_financial_report_protected.pdf` produced `DOOM_PDF_DOOM_PDF_financial_report_protected_unlocked.pdf` (in `src/engines/securityEngine.js`). Not modified here since application behavior must remain unchanged.

### CI impact
- Because `.github/workflows/ci.yml` runs `npm run test` (which invokes all `scripts/test-*.js` files via `scripts/run-tests.js`), the `frontend` job will currently fail on pull requests until the 5 live-backend scripts are mocked or separated into integration tests, and the untracked/stale `scripts/test-url-security.js` tests referencing removed modules are updated or removed.
