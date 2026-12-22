"""
Reproducibly generate PDF fidelity benchmark fixtures in server/fixtures/.
"""

from pathlib import Path

import pymupdf as fitz

FIXTURES_DIR = Path(__file__).resolve().parent


def _find_indic_font() -> str | None:
    for candidate in (
        r"C:\Windows\Fonts\Nirmala.ttc",
        r"C:\Windows\Fonts\Latha.ttf",
        "/usr/share/fonts/truetype/noto/NotoSansTamil-Regular.ttf",
        "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf",
        "/usr/share/fonts/truetype/lohit-tamil/Lohit-Tamil.ttf",
    ):
        if Path(candidate).exists():
            return candidate
    return None


def _make_swatch_pixmap(width: int, height: int, rgb: tuple[int, int, int], label_rgb: tuple[int, int, int]) -> fitz.Pixmap:
    """Create a synthetic crisp RGB pixmap with a contrasting inner border/cross."""
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, width, height), 0)
    samples = bytearray(width * height * 3)
    r0, g0, b0 = rgb
    r1, g1, b1 = label_rgb
    for y in range(height):
        for x in range(width):
            idx = (y * width + x) * 3
            border = x < 6 or x >= width - 6 or y < 6 or y >= height - 6
            diag = abs((x / max(1, width)) - (y / max(1, height))) < 0.04
            if border or diag:
                samples[idx : idx + 3] = bytes((r1, g1, b1))
            else:
                samples[idx : idx + 3] = bytes((r0, g0, b0))
    pix.set_rect(pix.irect, rgb)
    return fitz.Pixmap(fitz.csRGB, width, height, bytes(samples), 0)


def generate_plain_text_report(out_path: Path) -> None:
    doc = fitz.open()
    p1 = doc.new_page(width=612, height=792)
    p1.insert_text((72, 72), "Annual Operations Report", fontsize=22, fontname="hebo")
    p1.insert_text((72, 100), "Prepared for Executive Leadership — Fiscal Year 2026", fontsize=11, fontname="heit")
    body1 = (
        "This report summarizes operational performance, cost discipline, and service "
        "reliability across all regional business units during the 2026 fiscal year. "
        "Total document processing throughput increased by 28 percent while median "
        "conversion latency remained below two seconds per file."
    )
    p1.insert_textbox(fitz.Rect(72, 130, 540, 260), body1, fontsize=11, fontname="helv")
    p1.insert_text((72, 275), "1. Key Highlights", fontsize=15, fontname="tibo")
    body2 = (
        "Zero-retention processing eliminated persistent document storage across all "
        "cloud regions. Automated quality checks caught font substitution regressions "
        "prior to production releases. Customer satisfaction reached 98.4 percent."
    )
    p1.insert_textbox(fitz.Rect(72, 300, 540, 420), body2, fontsize=11, fontname="tiro")
    p1.insert_text((72, 440), "Reference Code: RPT-2026-Q4-ALPHA", fontsize=10, fontname="cour")

    p2 = doc.new_page(width=612, height=792)
    p2.insert_text((72, 72), "2. Strategic Priorities", fontsize=15, fontname="hebo")
    body3 = (
        "During the next twelve months, engineering will prioritize conversion fidelity "
        "for scanned archives, multi-column publications, complex financial statements, "
        "and multilingual documents including Tamil and Devanagari scripts."
    )
    p2.insert_textbox(fitz.Rect(72, 100, 540, 230), body3, fontsize=11, fontname="helv")
    doc.save(str(out_path))
    doc.close()


def generate_multi_column_article(out_path: Path) -> None:
    doc = fitz.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((50, 65), "The Future of Document Engineering", fontsize=20, fontname="tibo")
    page.insert_text((50, 88), "By Technical Editorial Staff", fontsize=10, fontname="tiit")
    left_col = (
        "Modern digital workflows rely heavily on PDF documents for archival fidelity. "
        "However, converting fixed-layout pages back into editable word-processing formats "
        "remains challenging when multiple columns, sidebars, and custom typefaces are used.\n\n"
        "Accurate column segmentation ensures reading order is preserved when a user opens "
        "the resulting DOCX file in Microsoft Word or LibreOffice Writer."
    )
    right_col = (
        "A second major challenge involves typography. PDFs frequently embed subsetted fonts "
        "whose names contain random six-letter prefixes or proprietary metrics. Mapping these "
        "cleanly to Word-safe fonts keeps line wraps and visual tone consistent.\n\n"
        "Finally, transparency about OCR usage and font substitutions helps users trust "
        "the converted output and spot anything requiring manual review."
    )
    page.insert_textbox(fitz.Rect(50, 115, 290, 680), left_col, fontsize=10.5, fontname="tiro")
    page.insert_textbox(fitz.Rect(322, 115, 562, 680), right_col, fontsize=10.5, fontname="tiro")
    doc.save(str(out_path))
    doc.close()


def generate_table_heavy_financial(out_path: Path) -> None:
    doc = fitz.open()

    def draw_table(page, top_y, rows, col_widths, header_bg=(0.9, 0.92, 0.95)):
        x0 = 50
        row_h = 24
        shape = page.new_shape()
        for r_idx, row in enumerate(rows):
            y = top_y + r_idx * row_h
            x = x0
            for c_idx, cell in enumerate(row):
                w = col_widths[c_idx]
                rect = fitz.Rect(x, y, x + w, y + row_h)
                if r_idx == 0:
                    shape.draw_rect(rect)
                    shape.finish(color=(0.2, 0.2, 0.2), fill=header_bg, width=0.8)
                else:
                    shape.draw_rect(rect)
                    shape.finish(color=(0.3, 0.3, 0.3), width=0.6)
                page.insert_text(
                    (x + 6, y + 16),
                    str(cell),
                    fontsize=9.5,
                    fontname="hebo" if r_idx == 0 else "helv",
                )
                x += w
        shape.commit()

    p1 = doc.new_page(width=612, height=792)
    p1.insert_text((50, 58), "Quarterly Financial Summary — FY 2026", fontsize=17, fontname="hebo")
    draw_table(
        p1,
        85,
        [
            ["Segment", "Q1", "Q2", "Q3", "Q4", "Total"],
            ["Cloud Services", "120.4", "134.8", "149.2", "162.1", "566.5"],
            ["Enterprise Docs", "84.2", "88.0", "91.5", "95.3", "359.0"],
            ["API Platform", "42.7", "48.1", "53.9", "61.0", "205.7"],
            ["Support", "19.5", "20.2", "21.1", "22.4", "83.2"],
            ["Total Revenue", "266.8", "291.1", "315.7", "340.8", "1214.4"],
        ],
        [150, 70, 70, 70, 70, 82],
    )
    p1.insert_text((50, 265), "Operating Expenses (USD Millions)", fontsize=13, fontname="hebo")
    draw_table(
        p1,
        285,
        [
            ["Category", "FY 2025", "FY 2026", "Variance"],
            ["Research & Development", "142.0", "168.5", "+18.7%"],
            ["Infrastructure & Hosting", "88.4", "94.1", "+6.4%"],
            ["Sales & Marketing", "110.2", "118.0", "+7.1%"],
            ["General & Admin", "52.8", "54.2", "+2.7%"],
        ],
        [210, 100, 100, 102],
    )

    p2 = doc.new_page(width=612, height=792)
    p2.insert_text((50, 58), "Balance Sheet Highlights", fontsize=15, fontname="hebo")
    draw_table(
        p2,
        85,
        [
            ["Line Item", "2025", "2026", "Change"],
            ["Cash & Equivalents", "310.0", "428.6", "+118.6"],
            ["Accounts Receivable", "92.4", "104.2", "+11.8"],
            ["Total Current Assets", "402.4", "532.8", "+130.4"],
            ["Total Liabilities", "185.0", "192.5", "+7.5"],
            ["Shareholders Equity", "217.4", "340.3", "+122.9"],
        ],
        [220, 95, 95, 102],
    )
    doc.save(str(out_path))
    doc.close()


def generate_form(out_path: Path) -> None:
    doc = fitz.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((50, 62), "Vendor Onboarding Application Form", fontsize=18, fontname="hebo")
    shape = page.new_shape()
    fields = [
        ("Legal Business Name:", "Northwind Document Solutions Inc."),
        ("Primary Contact:", "Priya Sundaram"),
        ("Email Address:", "priya.sundaram@example.com"),
        ("Tax Identification No.:", "XX-XXXX482"),
    ]
    y = 105
    for label, value in fields:
        page.insert_text((50, y + 16), label, fontsize=10.5, fontname="hebo")
        box = fitz.Rect(210, y, 560, y + 26)
        shape.draw_rect(box)
        shape.finish(color=(0.25, 0.25, 0.25), width=0.8)
        page.insert_text((218, y + 17), value, fontsize=10.5, fontname="helv")
        y += 42

    page.insert_text((50, y + 16), "Service Tier:", fontsize=10.5, fontname="hebo")
    for idx, tier in enumerate(("Standard", "Professional", "Enterprise")):
        bx = 210 + idx * 115
        cb = fitz.Rect(bx, y + 4, bx + 14, y + 18)
        shape.draw_rect(cb)
        shape.finish(color=(0.2, 0.2, 0.2), fill=(0.1, 0.1, 0.1) if idx == 2 else None, width=0.8)
        page.insert_text((bx + 20, y + 16), tier, fontsize=10, fontname="helv")

    shape.commit()
    doc.save(str(out_path))
    doc.close()


def generate_scanned_page(out_path: Path) -> None:
    """Create a 1-page image-only PDF with zero selectable text layer."""
    tmp = fitz.open()
    tp = tmp.new_page(width=612, height=792)
    tp.insert_text((64, 90), "SCANNED ARCHIVE DOCUMENT", fontsize=20, fontname="hebo")
    tp.insert_textbox(
        fitz.Rect(64, 130, 548, 360),
        (
            "This page was rasterized into a bitmap image with no embedded text layer. "
            "Without OCR, text cannot be searched or edited in the resulting Word document. "
            "Invoice Number: INV-2026-00914\n"
            "Amount Due: $1,450.00"
        ),
        fontsize=13,
        fontname="helv",
    )
    pix = tp.get_pixmap(dpi=150, alpha=False)
    tmp.close()

    doc = fitz.open()
    page = doc.new_page(width=612, height=792)
    page.insert_image(page.rect, pixmap=pix)
    doc.save(str(out_path))
    doc.close()


def generate_non_latin_text(out_path: Path) -> None:
    """Create a PDF with real embedded Tamil text (falling back cleanly if no Indic font exists)."""
    doc = fitz.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((60, 72), "Multilingual Document Sample (Tamil)", fontsize=16, fontname="hebo")
    font_path = _find_indic_font()
    if font_path:
        page.insert_font(fontname="indic", fontfile=font_path)
        tamil_lines = [
            "வணக்கம்! இது தமிழ் ஆவண மாதிரி.",
            "ஆவணங்களை வேர்ட் வடிவத்திற்கு துல்லியமாக மாற்றுதல்.",
            "தரவு பாதுகாப்பு மற்றும் தனியுரிமை முக்கியம்.",
        ]
        y = 125
        for line in tamil_lines:
            page.insert_text((60, y), line, fontsize=14, fontname="indic")
            y += 32
    else:
        page.insert_text((60, 125), "Tamil font not available on generator host.", fontsize=12, fontname="helv")
    page.insert_text((60, 260), "English summary line verifying mixed-script extraction.", fontsize=11, fontname="helv")
    doc.save(str(out_path))
    doc.close()


def generate_images_and_captions(out_path: Path) -> None:
    doc = fitz.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((50, 58), "Product Visuals & Captions", fontsize=18, fontname="hebo")

    img1 = _make_swatch_pixmap(240, 140, (220, 232, 248), (30, 80, 150))
    page.insert_image(fitz.Rect(50, 90, 290, 230), pixmap=img1)
    page.insert_text((50, 248), "Figure 1: Regional throughput overview diagram.", fontsize=9.5, fontname="heit")

    img2 = _make_swatch_pixmap(240, 140, (225, 244, 230), (35, 115, 65))
    page.insert_image(fitz.Rect(322, 90, 562, 230), pixmap=img2)
    page.insert_text((322, 248), "Figure 2: Memory utilization trend chart.", fontsize=9.5, fontname="heit")

    img3 = _make_swatch_pixmap(512, 180, (248, 232, 224), (175, 70, 40))
    page.insert_image(fitz.Rect(50, 290, 562, 470), pixmap=img3)
    page.insert_text((50, 488), "Figure 3: End-to-end zero-retention processing architecture.", fontsize=9.5, fontname="heit")

    doc.save(str(out_path))
    doc.close()


def generate_all() -> None:
    FIXTURES_DIR.mkdir(parents=True, exist_ok=True)
    builders = {
        "plain_text_report.pdf": generate_plain_text_report,
        "multi_column_article.pdf": generate_multi_column_article,
        "table_heavy_financial.pdf": generate_table_heavy_financial,
        "form.pdf": generate_form,
        "scanned_page.pdf": generate_scanned_page,
        "non_latin_text.pdf": generate_non_latin_text,
        "images_and_captions.pdf": generate_images_and_captions,
    }
    for name, fn in builders.items():
        path = FIXTURES_DIR / name
        fn(path)
        print(f"Generated {path.name} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    generate_all()
