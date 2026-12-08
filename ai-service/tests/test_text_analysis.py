import re
import json
import unittest
from types import SimpleNamespace

from text_analysis import MAX_BYTES, MAX_CHUNKS, analyze_text, extract_parts, sample_corpus


class FakeTokenizer:
    model_max_length = 12

    def num_special_tokens_to_add(self, pair=False):
        return 2

    def __call__(self, text, **kwargs):
        return {"offset_mapping": [match.span() for match in re.finditer(r"\w+", text)]}

    def encode(self, text, **kwargs):
        return re.findall(r"\w+", text)


class FakeKeyBERT:
    def __init__(self, broken=False):
        self.model = SimpleNamespace(embedding_model=SimpleNamespace(tokenizer=FakeTokenizer(), max_seq_length=14))
        self.inputs = []
        self.broken = broken

    def extract_keywords(self, text, **options):
        self.inputs.append(text)
        if self.broken:
            raise RuntimeError("model offline")
        return [("navigation beacon", 0.64), ("unreliable", 0.01)]


class TextAnalysisTest(unittest.TestCase):
    def test_workbook_keywords_use_visible_labels_and_ignore_numeric_only_sheets(self):
        workbook = {"visibleSheetCount": 1, "sheets": [{"name": "Navigation", "truncated": True, "rows": [
            {"values": ["record ID", "Description", "Cooldown"]},
            {"values": ["SecretCode", "The navigation beacon guides pilots through the storm.", 15]}]}]}
        model = FakeKeyBERT()
        result = analyze_text(json.dumps(workbook).encode(), "xlsx", model, "a.xlsx")
        self.assertEqual(result["analysis"]["status"], "completed")
        self.assertTrue(result["analysis"]["sampled"])
        self.assertEqual(result["keywords"], ["navigation beacon"])
        self.assertNotIn("Secret", " ".join(model.inputs))
        workbook["sheets"][0].update(name="Sheet1", rows=[{"values": [12, 34.5]}])
        result = analyze_text(json.dumps(workbook).encode(), "xlsx", model, "a.xlsx")
        self.assertEqual(result["analysis"]["status"], "skipped_empty")
        self.assertEqual(result["keywords"], [])

    def test_structured_extraction_respects_logical_rows_and_avoids_paths_and_pure_numbers(self):
        parts, method = extract_parts('id,dialogue,asset\r\n12,"The beacon, \r\n stays lit.",res://audio/test.ogg', "csv")
        self.assertEqual(method, "table_header")
        self.assertEqual(parts[-1], "The beacon, stays lit.")
        self.assertEqual(extract_parts("Launch the beacon\tRadio\nWait here\tSignals", "tsv")[1], "table_records")
        self.assertEqual(extract_parts('{"navigationHint":"Restore the beacon","path":"res://scene.tscn","count":200}', "json")[0],
                         ["navigation Hint Restore the beacon"])
        self.assertIn("Restore the navigation beacon", extract_parts("label: Restore the navigation beacon", "yml")[0])
        self.assertIn("navigation Hint Restore the beacon", extract_parts("<navigationHint>Restore the beacon</navigationHint>", "xml")[0])

    def test_markdown_and_script_keep_prose_and_identifiers_without_executing_anything(self):
        parts, _ = extract_parts("# Beacon repairs\n\nUse the [navigation map](https://example.com).\n\n```js\nunsafeFunction()\n```", "md")
        self.assertIn("Beacon repairs", parts)
        self.assertNotIn("unsafeFunction", " ".join(parts))
        self.assertNotIn("example.com", " ".join(parts))
        parts, _ = extract_parts("# Emergency radio repairs\nfunc restoreNavigationBeacon():\n\tload(\"res://code.gd\")", "gd")
        self.assertIn("Emergency radio repairs", parts)
        self.assertIn("restore Navigation Beacon", parts)
        self.assertNotIn("res://", " ".join(parts))

    def test_distinguishes_empty_encoding_limits_unsafe_structures_and_model_failure(self):
        cases = [
            (b"hp,damage\n100,200\n400,600\n", "csv", "skipped_empty"),
            (b"\xff", "txt", "skipped_invalid_encoding"),
            (b"", "txt", "skipped_empty"),
            (b"x" * (MAX_BYTES + 1), "txt", "skipped_limit"),
            (b'a,b\n1,"broken', "csv", "skipped_invalid_structure"),
            (b'{"broken":}', "json", "skipped_invalid_structure"),
            (b'[' * 50 + b'0' + b']' * 50, "json", "skipped_limit"),
            (b'a: &a [word]\nb: [*a,*a]', "yaml", "skipped_invalid_structure"),
            (b'a: !unsafe command', "yaml", "skipped_invalid_structure"),
            (b'<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>', "xml", "skipped_invalid_structure"),
        ]
        model = FakeKeyBERT()
        for data, format, expected in cases:
            with self.subTest(expected=expected, format=format):
                result = analyze_text(data, format, model, "source." + format)
                self.assertEqual(result["analysis"]["status"], expected)
                self.assertEqual(result["keywords"], [])
        self.assertEqual(model.inputs, [])
        with self.assertLogs("text_analysis", "ERROR"):
            result = analyze_text(b"Repair the emergency navigation beacon.", "txt", FakeKeyBERT(broken=True), "example.txt")
        self.assertEqual(result["analysis"]["status"], "failed")

    def test_keeps_unicode_upload_separate_from_english_only_ai(self):
        cases = [
            ("\ufeffThe lighthouse keeper repairs the emergency navigation beacon.", "completed"),
            ("这个关卡的灯塔需要修复。", "skipped_unsupported_language"),
            ("Repair the beacon. 请先检查无线电设备。", "skipped_unsupported_language"),
            ("Pemain perlu membaiki lampu kecemasan sebelum mereka boleh belayar ke pulau yang berdekatan.", "skipped_unsupported_language"),
        ]
        for text, expected in cases:
            with self.subTest(text=text):
                result = analyze_text(text.encode(), "txt", FakeKeyBERT(), "source.txt")
                self.assertEqual(result["analysis"]["status"], expected)

    def test_sampling_includes_tail_and_limits_each_embedding_call(self):
        corpus, partial = sample_corpus([f"Record {i} " + "navigation " * 60 for i in range(300)] + ["Unique tail beacon"])
        self.assertTrue(partial)
        self.assertIn("Unique tail beacon", corpus)
        model = FakeKeyBERT()
        source = ("The lighthouse crew repairs the emergency radio and guides passing ships. " * 40
                  + "A new navigation beacon awaits near the lighthouse.").encode()
        result = analyze_text(source, "txt", model, "long.txt")
        self.assertTrue(result["analysis"]["sampled"])
        self.assertLessEqual(len(model.inputs), MAX_CHUNKS)
        self.assertTrue(all(len(model.model.embedding_model.tokenizer.encode(text)) <= 10 for text in model.inputs))
        self.assertTrue(any("lighthouse" in text and "awaits" in text for text in model.inputs))
        self.assertEqual(result["keywords"], ["navigation beacon"])


if __name__ == "__main__":
    unittest.main()
