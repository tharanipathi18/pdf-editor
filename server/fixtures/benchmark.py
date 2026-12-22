"""
Benchmark PDF-to-Word conversion fidelity across server/fixtures/*.pdf.

Usage:
  python server/fixtures/benchmark.py --save-json before.json
  python server/fixtures/benchmark.py --compare before.json --write-report server/fixtures/REPORT.md
"""

import argparse
from difflib import SequenceMatcher
import json
from pathlib import Path
import re
import sys
import tempfile
import time
import zipfile

SERVER_DIR = Path(__file__).resolve().parent.parent
FIXTURES_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import pymupdf as fitz
from docx import Document

from routes.conversions import _run_pdf2docx_convert


def _normalize_text(raw: str) -> str:
    return re.sub(r"\s+", " ", (raw or "")).strip()


def _extract_pdf_text(pdf_path: Path) -> tuple[int, str]:
    with fitz.open(str(pdf_path)) as doc:
        pages = len(doc)
        parts = [page.get_text("text") or "" for page in doc]
    return pages, _normalize_text("\n".join(parts))


def _extract_docx_metrics(docx_path: Path) -> dict:
    from docx.oxml.ns import qn

    doc = Document(str(docx_path))
    parts: list[str] = []
    # Walk body children in document reading order (paragraphs & tables interleaved)
    body = doc.element.body
    p_tag = qn("w:p")
    tbl_tag = qn("w:tbl")
    for child in body:
        if child.tag == p_tag:
            text = "".join(t.text or "" for t in child.iter(qn("w:t")))
            if text.strip():
                parts.append(text)
        elif child.tag == tbl_tag:
            for tc in child.iter(qn("w:tc")):
                cell_text = " ".join(
                    "".join(t.text or "" for t in p.iter(qn("w:t"))).strip()
                    for p in tc.iter(qn("w:p"))
                ).strip()
                if cell_text:
                    parts.append(cell_text)
    text = _normalize_text("\n".join(parts))

    # Count media images embedded inside the DOCX archive
    with zipfile.ZipFile(str(docx_path), "r") as zf:
        media_count = sum(1 for n in zf.namelist() if n.startswith("word/media/"))

    # Estimate true page count: count explicit page breaks + non-continuous section breaks
    page_breaks = len(doc.element.xpath(".//w:br[@w:type='page']"))
    last_rendered = len(doc.element.xpath(".//w:lastRenderedPageBreak"))
    new_page_sections = 1
    for sec in doc.sections[1:]:
        type_nodes = sec._sectPr.findall(qn("w:type"))
        sec_type = type_nodes[0].get(qn("w:val")) if type_nodes else "nextPage"
        if sec_type != "continuous":
            new_page_sections += 1
    est_pages = max(new_page_sections, page_breaks + 1, last_rendered + 1)

    return {
        "docx_pages": est_pages,
        "text": text,
        "tables": len(doc.tables),
        "images": media_count,
    }


def run_benchmark(modes: tuple[str, ...] = ("text", "visual")) -> list[dict]:
    pdfs = sorted(p for p in FIXTURES_DIR.glob("*.pdf"))
    results = []
    with tempfile.TemporaryDirectory(prefix="doompdf_bench_") as td:
        tmp_dir = Path(td)
        for pdf_path in pdfs:
            pdf_pages, pdf_text = _extract_pdf_text(pdf_path)
            for mode in modes:
                out_docx = tmp_dir / f"{pdf_path.stem}_{mode}.docx"
                t0 = time.monotonic()
                meta = _run_pdf2docx_convert(pdf_path, out_docx, mode=mode)
                elapsed = time.monotonic() - t0
                docx_info = _extract_docx_metrics(out_docx)
                if pdf_text:
                    sim = SequenceMatcher(None, pdf_text, docx_info["text"]).ratio()
                else:
                    sim = 1.0 if not docx_info["text"] else 0.0
                font_subs = (meta or {}).get("font_substitutions", {}) if isinstance(meta, dict) else {}
                ocr_pages = (meta or {}).get("ocr_pages", []) if isinstance(meta, dict) else []
                img_only = (meta or {}).get("image_only_pages", []) if isinstance(meta, dict) else []
                results.append(
                    {
                        "fixture": pdf_path.name,
                        "mode": mode,
                        "pdf_pages": pdf_pages,
                        "docx_pages": docx_info["docx_pages"],
                        "page_match": pdf_pages == docx_info["docx_pages"],
                        "text_similarity": round(sim, 4),
                        "tables": docx_info["tables"],
                        "images": docx_info["images"],
                        "font_substitutions": font_subs,
                        "ocr_pages": ocr_pages,
                        "image_only_pages": img_only,
                        "elapsed_s": round(elapsed, 3),
                    }
                )
    return results


def format_report_markdown(after: list[dict], before: list[dict] | None = None) -> str:
    before_map = {(r["fixture"], r["mode"]): r for r in (before or [])}
    lines = [
        "# PDF-to-Word Fidelity Benchmark Report",
        "",
        "| Fixture | Mode | Pages (PDF/DOCX) | Text Similarity (Before → After) | Tables | Images | Font Substitutions | OCR / Image-Only | Time (s) |",
        "| --- | --- | --- | --- | ---: | ---: | --- | --- | ---: |",
    ]
    for r in after:
        key = (r["fixture"], r["mode"])
        prev = before_map.get(key)
        sim_str = (
            f"{prev['text_similarity']:.2%} → {r['text_similarity']:.2%}"
            if prev
            else f"{r['text_similarity']:.2%}"
        )
        page_str = f"{r['pdf_pages']} / {r['docx_pages']}" + (" ✓" if r["page_match"] else " ✗")
        subs = r.get("font_substitutions") or {}
        sub_str = ", ".join(f"{k}→{v}" for k, v in sorted(subs.items())) if subs else "none"
        ocr_str = f"OCR:{r.get('ocr_pages') or []} ImgOnly:{r.get('image_only_pages') or []}"
        lines.append(
            f"| `{r['fixture']}` | `{r['mode']}` | {page_str} | {sim_str} | {r['tables']} | {r['images']} | {sub_str} | {ocr_str} | {r['elapsed_s']:.3f} |"
        )
    lines.extend(
        [
            "",
            "## Notes",
            "- `docx_pages` is estimated from `word/document.xml` section count and explicit/rendered page breaks (`python-docx` does not run Word's layout engine).",
            "- `scanned_page.pdf` has no text layer in the source PDF; without local `ocrmypdf`/`tesseract` installed, it is reported as `image_only_pages` rather than fabricated text.",
            "- `images_and_captions.pdf` and `scanned_page.pdf` are expected to show `0.00%` or `100.00%` similarity depending on whether source text exists (see `image_only_pages`).",
        ]
    )
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--save-json", type=Path, default=None)
    parser.add_argument("--compare", type=Path, default=None)
    parser.add_argument("--write-report", type=Path, default=None)
    args = parser.parse_args()

    after = run_benchmark()
    before = json.loads(args.compare.read_text(encoding="utf-8")) if args.compare and args.compare.exists() else None
    report = format_report_markdown(after, before)
    print(report)

    if args.save_json:
        args.save_json.write_text(json.dumps(after, indent=2), encoding="utf-8")
    if args.write_report:
        args.write_report.write_text(report, encoding="utf-8")


if __name__ == "__main__":
    main()
