"""
Minimal UNO client for converting Word documents to PDF via a persistent
LibreOffice listener on 127.0.0.1:2002 (executed by system python3 with python3-uno).
"""

import gc
import os
import sys
import uno
from com.sun.star.beans import PropertyValue

DEFAULT_TIMEOUT_S = 300


def convert_to_pdf(in_path: str, out_path: str, host: str = "127.0.0.1", port: int = 2002) -> None:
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

    try:
        filter_data = (
            PropertyValue("ReduceImageResolution", 0, True, 0),
            PropertyValue("MaxImageResolution", 0, 150, 0),
            PropertyValue("UseLosslessCompression", 0, False, 0),
            PropertyValue("Quality", 0, 85, 0),
        )
        export_props = (
            PropertyValue("FilterName", 0, "writer_pdf_Export", 0),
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
        try:
            doc.close(True)
        except Exception:
            try:
                doc.dispose()
            except Exception:
                pass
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
