import subprocess
from pathlib import Path

import pytest
from PIL import Image

pytest.importorskip("pypdfium2")

import pdf_processing  # noqa: E402
from pdf_analysis import analyze_pdf  # noqa: E402
from pdf_processing import TEXT_BYTE_LIMIT, run_extraction, truncate_utf8, visual_page_indices  # noqa: E402

FIXTURES = Path(__file__).parent / "fixtures" / "pdf"


def extract(name, tmp_path):
    return run_extraction((FIXTURES / name).read_bytes(), tmp_path)


def test_visual_pages_are_first_middle_last_without_duplicates():
    assert [visual_page_indices(n) for n in (0, 1, 2, 3, 25)] == [[], [0], [0, 1], [0, 1, 2], [0, 12, 24]]


def test_utf8_truncation_never_splits_a_character():
    assert truncate_utf8("ab水晶😀", 4) == ("ab", True)
    assert truncate_utf8("ab水晶😀", 7) == ("ab水", True)
    assert truncate_utf8("ab水晶😀", 11) == ("ab水晶", True)
    assert truncate_utf8("ab水晶😀", 12) == ("ab水晶😀", False)


def test_long_document_scans_twenty_pages_and_renders_the_last_page(tmp_path):
    summary = extract("guide-25.pdf", tmp_path)
    assert summary["pageCount"] == 25
    assert summary["visual"]["pages"] == [1, 13, 25]
    assert summary["text"]["scannedPages"] == list(range(1, 21))
    assert summary["text"]["limitReached"] == "page_limit"
    assert summary["text"]["status"] == "completed"
    texts = {page["pageNumber"]: page["text"] for page in summary["pages"]}
    assert "crystal sword" in texts[3]
    assert not any("uniquephrase22" in text for text in texts.values())
    assert all("\r" not in text for text in texts.values())


def test_text_budget_stops_on_a_character_boundary(tmp_path):
    summary = extract("large-text.pdf", tmp_path)
    text = summary["text"]
    used = sum(len(page["text"].encode()) for page in summary["pages"]) + 2 * (len(summary["pages"]) - 1)
    assert text["limitReached"] == "text_bytes" and text["status"] == "partial" and text["lastPagePartial"]
    assert used == text["extractedBytes"] <= TEXT_BYTE_LIMIT
    assert text["scannedPages"][-1] == summary["pages"][-1]["pageNumber"] < 20


def test_rotation_is_applied_and_cjk_text_is_kept(tmp_path):
    summary = extract("rotated.pdf", tmp_path)
    sizes = {image["pageNumber"]: Image.open(image["path"]).size for image in summary["visual"]["images"]}
    assert sizes[1][1] > sizes[1][0] and sizes[2][0] > sizes[2][1]
    assert max(max(size) for size in sizes.values()) <= 2048
    (tmp_path / "mixed").mkdir()
    mixed = extract("mixed-cjk.pdf", tmp_path / "mixed")
    assert "龙的概念设计" in mixed["pages"][0]["text"]


@pytest.mark.parametrize("name,error", [("encrypted-owner.pdf", "encrypted"), ("corrupt.pdf", "unreadable"), ("not-a-pdf.pdf", "unreadable")])
def test_unsupported_files_fail_without_raising(tmp_path, name, error):
    summary = extract(name, tmp_path)
    assert summary["error"] == error
    assert summary["pages"] == []


def test_timeouts_and_crashes_are_reported(tmp_path, monkeypatch):
    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired(args[0], 1)
    monkeypatch.setattr(pdf_processing.subprocess, "run", timeout)
    assert run_extraction(b"%PDF-1.4", tmp_path) == {"error": "timeout"}
    monkeypatch.setattr(pdf_processing.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, -9, b"", b""))
    assert run_extraction(b"%PDF-1.4", tmp_path) == {"error": "crashed"}


class FakeTagger:
    def __init__(self, fail_page=None):
        self.calls, self.fail_page = 0, fail_page

    def classify(self, image, vocabulary, asset_type):
        assert asset_type == "image" and image.mode == "RGB"
        self.calls += 1
        if self.calls == self.fail_page:
            raise RuntimeError("model failure")
        scores = [{"label": "sword", "score": 0.30 + self.calls / 100, "facet": "content"}]
        if self.calls == 1:
            scores.append({"label": "logo", "score": 0.26, "facet": "form"})
        return [], [s["label"] for s in scores], {"model": "clip", "vocabularyRevision": "r1", "promptVersion": "p1", "tagScores": scores}


class FakeKeyBERT:
    def extract_keywords(self, chunk, **kwargs):
        return [("crystal sword", 0.6), ("palette notes", 0.4)]


def test_analysis_keeps_page_sources_and_independent_statuses(tmp_path, monkeypatch):
    monkeypatch.setattr("pdf_analysis.analyze_text", lambda data, fmt, model, source: {
        "keywords": ["crystal sword"], "analysis": {"status": "completed", "format": fmt, "sourceFilename": source, "bytes": len(data)}})
    body = analyze_pdf((FIXTURES / "guide-25.pdf").read_bytes(), FakeTagger(fail_page=2), {}, FakeKeyBERT(), "a.pdf", 25)
    pdf = body["metadata"]["ai"]["pdf"]
    assert pdf["visual"]["status"] == "partial" and pdf["visual"]["pages"] == [1, 25] and pdf["visual"]["failedPages"] == [13]
    assert pdf["visual"]["candidates"][0] == {"name": "sword", "facet": "content", "pages": [1, 25], "maxScore": 0.33}
    assert {c["name"] for c in pdf["visual"]["candidates"]} == {"sword", "logo"}
    assert body["metadata"]["ai"]["keywords"] == ["crystal sword"] and pdf["keywords"]["format"] == "txt"
    assert [page["pageNumber"] for page in body["content"]["pages"]][:3] == [1, 2, 3]


def test_failed_extraction_reports_failed_branches(tmp_path):
    body = analyze_pdf((FIXTURES / "corrupt.pdf").read_bytes(), FakeTagger(), {}, FakeKeyBERT(), "a.pdf", 1)
    pdf = body["metadata"]["ai"]["pdf"]
    assert (pdf["pageCount"], pdf["visual"]["status"], pdf["text"]["status"], pdf["keywords"]["status"]) == (1, "failed", "failed", "failed")
    assert body["content"]["pages"] == [] and body["metadata"]["ai"]["keywords"] == []
