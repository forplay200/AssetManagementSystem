"""PDF asset analysis: CLIP on sampled pages and keywords from extracted text."""
import logging
import tempfile

from PIL import Image

from pdf_processing import PAGE_SEPARATOR, PROCESSOR_VERSION, run_extraction
from text_analysis import analyze_text

MAX_VISUAL_CANDIDATES = 10


def _failed_text():
    return {"status": "failed", "scannedPages": [], "textPages": [], "failedPages": [],
            "limitReached": None, "lastPagePartial": False, "extractedBytes": 0}


def tag_pages(images, tagger, vocabulary):
    """Classify each sampled page. A label's score is its maximum on any sampled page, with page sources kept."""
    candidates, analysed, failed, provenance = {}, [], [], {}
    for item in images:
        number = item["pageNumber"]
        try:
            with Image.open(item["path"], formats=["PNG"]) as page:
                page.load()
                _, _, metadata = tagger.classify(page, vocabulary, "image")
        except Exception as error:
            logging.getLogger(__name__).warning("PDF page %s could not be tagged: %s", number, type(error).__name__)
            failed.append(number)
            continue
        analysed.append(number)
        provenance = metadata
        for score in metadata.get("tagScores", []):
            entry = candidates.setdefault(score["label"], {"name": score["label"], "facet": score.get("facet", "content"),
                                                           "pages": [], "maxScore": score["score"]})
            entry["pages"].append(number)
            entry["maxScore"] = max(entry["maxScore"], score["score"])
    ranked = sorted(candidates.values(), key=lambda entry: (-entry["maxScore"], entry["name"]))[:MAX_VISUAL_CANDIDATES]
    for entry in ranked:
        entry["maxScore"] = round(float(entry["maxScore"]), 6)
    return ranked, analysed, failed, {
        "model": provenance.get("model"), "vocabularyRevision": provenance.get("vocabularyRevision"),
        "promptVersion": provenance.get("promptVersion")}


def analyze_pdf(content, tagger, vocabulary, keybert, source, expected_page_count):
    with tempfile.TemporaryDirectory(prefix="pdf-job-") as workdir:
        summary = run_extraction(content, workdir)
        pages = summary.get("pages", []) if not summary.get("error") else []
        text = summary.get("text") if not summary.get("error") else _failed_text()
        visual = {"status": "failed", "pages": [], "failedPages": [], "candidates": [], "provenance": {}}
        if not summary.get("error"):
            planned = summary.get("visual", {})
            candidates, analysed, failed, provenance = tag_pages(planned.get("images", []), tagger, vocabulary)
            failed = sorted(set(failed) | set(planned.get("failedPages", [])))
            visual = {"status": "completed" if analysed and not failed else "partial" if analysed else "failed",
                      "pages": analysed, "failedPages": failed, "candidates": candidates if analysed else [],
                      "provenance": provenance}

    keywords, analysis = [], {"status": "failed"}
    if text["status"] in ("completed", "partial") and pages:
        corpus = PAGE_SEPARATOR.join(page["text"] for page in pages).encode("utf-8")
        result = analyze_text(corpus, "txt", keybert, source)
        keywords, analysis = result["keywords"], result["analysis"]
    elif text["status"] == "empty":
        analysis = {"status": "skipped_no_text"}

    return {
        "metadata": {"ai": {
            "type": "pdf", "keywords": keywords,
            "pdf": {"processorVersion": PROCESSOR_VERSION, "pageCount": summary.get("pageCount") or expected_page_count,
                    "visual": visual, "text": text, "keywords": analysis,
                    **({"error": summary["error"]} if summary.get("error") else {})},
        }},
        "content": {"pages": pages},
    }
