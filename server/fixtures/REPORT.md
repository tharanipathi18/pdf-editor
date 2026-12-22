# PDF-to-Word Fidelity Benchmark Report

| Fixture | Mode | Pages (PDF/DOCX) | Text Similarity (Before → After) | Tables | Images | Font Substitutions | OCR / Image-Only | Time (s) |
| --- | --- | --- | --- | ---: | ---: | --- | --- | ---: |
| `form.pdf` | `text` | 1 / 1 ✓ | 27.13% → 54.07% | 1 | 0 | Helvetica→Arial | OCR:[] ImgOnly:[] | 0.699 |
| `form.pdf` | `visual` | 1 / 1 ✓ | 27.13% → 54.07% | 1 | 0 | Helvetica→Arial | OCR:[] ImgOnly:[] | 0.369 |
| `images_and_captions.pdf` | `text` | 1 / 2 ✗ | 100.00% → 100.00% | 0 | 3 | Helvetica→Arial | OCR:[] ImgOnly:[] | 0.292 |
| `images_and_captions.pdf` | `visual` | 1 / 2 ✗ | 100.00% → 100.00% | 0 | 3 | Helvetica→Arial | OCR:[] ImgOnly:[] | 0.292 |
| `multi_column_article.pdf` | `text` | 1 / 2 ✗ | 100.00% → 100.00% | 0 | 0 | Times→Times New Roman | OCR:[] ImgOnly:[] | 0.276 |
| `multi_column_article.pdf` | `visual` | 1 / 2 ✗ | 100.00% → 100.00% | 0 | 0 | Times→Times New Roman | OCR:[] ImgOnly:[] | 0.298 |
| `non_latin_text.pdf` | `text` | 1 / 1 ✓ | 99.77% → 99.77% | 0 | 0 | Helvetica→Arial | OCR:[] ImgOnly:[] | 0.385 |
| `non_latin_text.pdf` | `visual` | 1 / 1 ✓ | 99.77% → 99.77% | 0 | 0 | Helvetica→Arial | OCR:[] ImgOnly:[] | 0.291 |
| `plain_text_report.pdf` | `text` | 2 / 2 ✓ | 100.00% → 100.00% | 0 | 0 | Courier→Courier New, Helvetica→Arial, Times→Times New Roman | OCR:[] ImgOnly:[] | 0.324 |
| `plain_text_report.pdf` | `visual` | 2 / 2 ✓ | 100.00% → 100.00% | 0 | 0 | Courier→Courier New, Helvetica→Arial, Times→Times New Roman | OCR:[] ImgOnly:[] | 0.313 |
| `scanned_page.pdf` | `text` | 1 / 1 ✓ | 100.00% → 100.00% | 0 | 1 | none | OCR:[] ImgOnly:[1] | 0.434 |
| `scanned_page.pdf` | `visual` | 1 / 1 ✓ | 100.00% → 100.00% | 0 | 1 | none | OCR:[] ImgOnly:[1] | 0.432 |
| `table_heavy_financial.pdf` | `text` | 2 / 2 ✓ | 36.86% → 100.00% | 3 | 0 | Helvetica→Arial | OCR:[] ImgOnly:[] | 1.848 |
| `table_heavy_financial.pdf` | `visual` | 2 / 2 ✓ | 36.86% → 100.00% | 3 | 0 | Helvetica→Arial | OCR:[] ImgOnly:[] | 1.897 |

## Notes
- `docx_pages` is estimated from `word/document.xml` section count and explicit/rendered page breaks (`python-docx` does not run Word's layout engine).
- `scanned_page.pdf` has no text layer in the source PDF; without local `ocrmypdf`/`tesseract` installed, it is reported as `image_only_pages` rather than fabricated text.
- `images_and_captions.pdf` and `scanned_page.pdf` are expected to show `0.00%` or `100.00%` similarity depending on whether source text exists (see `image_only_pages`).
