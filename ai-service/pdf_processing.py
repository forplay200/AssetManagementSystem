"""Bounded PDF page rendering and text extraction with pypdfium2.

PDFium is not thread-safe and native calls cannot be interrupted from Python, so
all parsing happens in a short-lived child process with CPU, memory and wall-clock
limits. The parent (the AI worker) only reads the JSON summary and rendered PNGs.
"""
import json
import math
import os
import re
import resource
import subprocess
import sys
import tempfile
from pathlib import Path

PROCESSOR_VERSION = "pdf-v1"
MAX_PAGES = 500
TEXT_PAGE_LIMIT = 20
TEXT_BYTE_LIMIT = 2 * 1024 * 1024
PAGE_SEPARATOR = "\n\n"
RENDER_LONG_EDGE = 2048
RENDER_MAX_PIXELS = 4_194_304
CHILD_SECONDS = int(os.getenv("PDF_CHILD_SECONDS", "60"))
CHILD_MEMORY_BYTES = int(os.getenv("PDF_CHILD_MEMORY_MB", "1536")) * 1024 * 1024
# PDF user space is capped at 14,400 units per side by the specification's implementation limits.
MAX_PAGE_UNITS = 14400
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f￾￿]")


def visual_page_indices(page_count):
    """First, middle and last page (0-based), sorted and de-duplicated."""
    if page_count < 1:
        return []
    return sorted({0, (page_count - 1) // 2, page_count - 1})


def clean_text(value):
    text = value.replace("\r\n", "\n").replace("\r", "\n")
    return CONTROL.sub("", text)


def truncate_utf8(text, limit):
    """Return the longest prefix of text whose UTF-8 encoding fits limit, never splitting a character."""
    encoded = text.encode("utf-8")
    if len(encoded) <= limit:
        return text, False
    return encoded[:max(0, limit)].decode("utf-8", errors="ignore"), True


def render_scale(width, height):
    if not (math.isfinite(width) and math.isfinite(height)) or width <= 0 or height <= 0:
        raise ValueError("invalid page size")
    if width > MAX_PAGE_UNITS or height > MAX_PAGE_UNITS:
        raise ValueError("page size exceeds the PDF limit")
    return min(RENDER_LONG_EDGE / max(width, height), math.sqrt(RENDER_MAX_PIXELS / (width * height)))


def _close(*objects):
    for item in objects:
        if item is not None:
            try:
                item.close()
            except Exception:
                pass


def extract(path, output_dir):
    """Child-process entry point. Returns a JSON-serialisable summary."""
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw

    summary = {"processorVersion": PROCESSOR_VERSION, "pageCount": 0,
               "visual": {"status": "failed", "pages": [], "failedPages": [], "images": []},
               "text": {"status": "failed", "scannedPages": [], "textPages": [], "failedPages": [],
                        "limitReached": None, "lastPagePartial": False, "extractedBytes": 0},
               "pages": []}
    try:
        document = pdfium.PdfDocument(path)
    except pdfium.PdfiumError:
        summary["error"] = "unreadable"
        return summary
    try:
        if raw.FPDF_GetSecurityHandlerRevision(document) != -1:
            summary["error"] = "encrypted"
            return summary
        page_count = len(document)
        summary["pageCount"] = page_count
        if page_count < 1 or page_count > MAX_PAGES:
            summary["error"] = "page_count"
            return summary

        visual = summary["visual"]
        for index in visual_page_indices(page_count):
            page = bitmap = image = None
            try:
                page = document[index]
                scale = render_scale(*page.get_size())
                # Page /Rotate is applied by PDFium; forms are not drawn and no scripts run.
                bitmap = page.render(scale=scale, may_draw_forms=False, fill_color=(255, 255, 255, 255))
                image = bitmap.to_pil()
                target = Path(output_dir) / f"page-{index + 1}.png"
                # to_pil() may share the bitmap buffer: write the copy before releasing native memory.
                image.convert("RGB").save(target, format="PNG")
                visual["pages"].append(index + 1)
                visual["images"].append({"pageNumber": index + 1, "path": str(target)})
            except Exception:
                visual["failedPages"].append(index + 1)
            finally:
                _close(image, bitmap, page)
        visual["status"] = ("completed" if not visual["failedPages"]
                            else "partial" if visual["pages"] else "failed")

        text = summary["text"]
        used = 0
        scan_count = min(page_count, TEXT_PAGE_LIMIT)
        for index in range(scan_count):
            number = index + 1
            page = textpage = None
            try:
                page = document[index]
                textpage = page.get_textpage()
                value = clean_text(textpage.get_text_bounded(errors="replace"))
            except Exception:
                text["scannedPages"].append(number)
                text["failedPages"].append(number)
                continue
            finally:
                _close(textpage, page)
            text["scannedPages"].append(number)
            if not value.strip():
                continue
            separator = len(PAGE_SEPARATOR.encode()) if summary["pages"] else 0
            value, truncated = truncate_utf8(value, TEXT_BYTE_LIMIT - used - separator)
            if value.strip():
                summary["pages"].append({"pageNumber": number, "text": value})
                text["textPages"].append(number)
                used += separator + len(value.encode("utf-8"))
            if truncated:
                text["limitReached"] = "text_bytes"
                text["lastPagePartial"] = bool(value.strip())
                break
        if text["limitReached"] is None and page_count > TEXT_PAGE_LIMIT:
            text["limitReached"] = "page_limit"
        text["extractedBytes"] = used
        if text["failedPages"] and len(text["failedPages"]) == len(text["scannedPages"]):
            text["status"] = "failed"
        elif text["failedPages"] or text["limitReached"] == "text_bytes":
            text["status"] = "partial"
        else:
            text["status"] = "completed" if summary["pages"] else "empty"
        return summary
    finally:
        _close(document)


def _limit_child():
    resource.setrlimit(resource.RLIMIT_AS, (CHILD_MEMORY_BYTES, CHILD_MEMORY_BYTES))
    resource.setrlimit(resource.RLIMIT_CPU, (CHILD_SECONDS, CHILD_SECONDS + 5))
    resource.setrlimit(resource.RLIMIT_FSIZE, (64 * 1024 * 1024, 64 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def run_extraction(content, workdir):
    """Write the PDF to workdir and process it in a limited child. Never raises for bad PDFs."""
    source = Path(workdir) / "source.pdf"
    source.write_bytes(content)
    try:
        completed = subprocess.run(
            [sys.executable, "-I", str(Path(__file__).resolve()), str(source), str(workdir)],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=CHILD_SECONDS,
            preexec_fn=_limit_child, check=False)
    except subprocess.TimeoutExpired:
        return {"error": "timeout"}
    if completed.returncode != 0:
        return {"error": "crashed"}
    try:
        summary = json.loads(completed.stdout.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {"error": "crashed"}
    workdir_path = Path(workdir).resolve()
    for image in summary.get("visual", {}).get("images", []):
        if Path(image.get("path", "")).resolve().parent != workdir_path:
            return {"error": "crashed"}
    return summary


if __name__ == "__main__":
    print(json.dumps(extract(sys.argv[1], sys.argv[2]), ensure_ascii=False))
