"""Validate a PDF or render its first page. Run by the backend in a limited child process.

Usage: python3 -I pdf_inspect.py inspect <file> <max-pages>
       python3 -I pdf_inspect.py thumbnail <file> <output.png>
Prints one JSON object. Exit code 0 means the JSON was written (it may describe an error).
"""
import json
import math
import sys

MAX_PAGE_UNITS = 14400
THUMBNAIL_LONG_EDGE = 640
THUMBNAIL_MAX_PIXELS = 409_600


def has_encrypt_dictionary(path):
    # PDFium reports some unreadable files as password errors; only trust that for real /Encrypt entries.
    with open(path, "rb") as source:
        return b"/Encrypt" in source.read()


def metadata_text(document, key):
    try:
        value = document.get_metadata_value(key)
    except Exception:
        return None
    value = " ".join(str(value or "").split())[:200]
    return value or None


def page_size(page):
    width, height = page.get_size()
    if not (math.isfinite(width) and math.isfinite(height)) or width <= 0 or height <= 0 \
            or width > MAX_PAGE_UNITS or height > MAX_PAGE_UNITS:
        raise ValueError("invalid page size")
    return width, height


def main(mode, path, argument):
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw

    try:
        document = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as error:
        encrypted = getattr(error, "err_code", None) == raw.FPDF_ERR_PASSWORD and has_encrypt_dictionary(path)
        return {"ok": False, "error": "encrypted" if encrypted else "unreadable"}
    page = bitmap = image = None
    try:
        if raw.FPDF_GetSecurityHandlerRevision(document) != -1:
            return {"ok": False, "error": "encrypted"}
        page_count = len(document)
        if page_count < 1:
            return {"ok": False, "error": "empty"}
        if mode == "inspect" and page_count > int(argument):
            return {"ok": False, "error": "too_many_pages", "pageCount": page_count}
        page = document[0]
        width, height = page_size(page)
        if mode == "thumbnail":
            scale = min(THUMBNAIL_LONG_EDGE / max(width, height), math.sqrt(THUMBNAIL_MAX_PIXELS / (width * height)))
            bitmap = page.render(scale=scale, may_draw_forms=False, fill_color=(255, 255, 255, 255))
            image = bitmap.to_pil()
            image.convert("RGB").save(argument, format="PNG")
            return {"ok": True}
        version = document.get_version()
        return {"ok": True, "pageCount": page_count,
                "pdfVersion": f"{version // 10}.{version % 10}" if isinstance(version, int) and version > 0 else None,
                "firstPageWidth": round(width, 2), "firstPageHeight": round(height, 2),
                "title": metadata_text(document, "Title"), "author": metadata_text(document, "Author")}
    except Exception:
        return {"ok": False, "error": "unreadable"}
    finally:
        for item in (image, bitmap, page, document):
            if item is not None:
                try:
                    item.close()
                except Exception:
                    pass


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in ("inspect", "thumbnail"):
        print(json.dumps({"ok": False, "error": "usage"}))
        sys.exit(2)
    print(json.dumps(main(*sys.argv[1:]), ensure_ascii=False))
