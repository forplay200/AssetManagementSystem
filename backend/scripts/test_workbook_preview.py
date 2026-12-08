import json
import tempfile
import unittest
from xml.etree import ElementTree
from pathlib import Path
from zipfile import ZipFile

from openpyxl import Workbook

from workbook_preview import inspect


class WorkbookPreviewTest(unittest.TestCase):
    def test_preview_uses_saved_values_visible_sheets_and_bounded_grid(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, result = Path(tmp, "balance.xlsx"), Path(tmp, "preview.json")
            book = Workbook()
            sheet = book.active
            sheet.title = "Skills"
            sheet.append(["Skill", "Damage", "Internal notes", "Cost"])
            sheet.append(["Fireball", 30, "Private cost", "=B2*2"])
            sheet.append(["Hidden skill"])
            sheet.row_dimensions[3].hidden = True
            sheet.column_dimensions["C"].hidden = True
            sheet["A201"] = "Outside preview"
            book.create_sheet("Drops").append(["Iron sword", 0.25])
            book.create_sheet("Drafts").sheet_state = "hidden"
            book.save(source)
            original = source.read_bytes()
            self.assertEqual(inspect(source, result)["visibleSheetCount"], 2)
            first, second = json.loads(result.read_text(encoding="utf-8"))["sheets"]
            self.assertEqual(first["columns"], [1, 2, 4])
            self.assertTrue(first["truncated"])
            self.assertEqual(first["rows"][1]["values"], ["Fireball", 30])
            self.assertEqual(second["name"], "Drops")
            self.assertEqual(second["rows"][0]["values"], ["Iron sword", 0.25])
            self.assertFalse(any(x in result.read_text() for x in ["Hidden skill", "Private cost", "B2*2", "Outside preview", "Drafts"]))
            self.assertEqual(source.read_bytes(), original)

    def test_rejects_renamed_non_workbook_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            fake = Path(tmp, "invalid.xlsx")
            with ZipFile(fake, "w") as archive:
                archive.writestr("[Content_Types].xml", "<Types/>")
            with self.assertRaises(ValueError):
                inspect(fake, Path(tmp, "preview.json"))

    def test_cached_formula_result_and_macro_container(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp, "base.xlsx")
            book = Workbook()
            book.active["A1"] = "=2+3"
            book.save(base)
            for macro in [False, True]:
                source, preview = Path(tmp, "upload.xlsx"), Path(tmp, "preview.json")
                with ZipFile(base) as original, ZipFile(source, "w") as updated:
                    for entry in original.infolist():
                        data = original.read(entry)
                        if entry.filename == "xl/worksheets/sheet1.xml":
                            document = ElementTree.fromstring(data)
                            document.find(".//{*}c/{*}v").text = "5"
                            data = ElementTree.tostring(document, encoding="utf-8")
                        if macro and entry.filename == "[Content_Types].xml":
                            data = data.replace(b"spreadsheetml.sheet.main+xml", b"ms-excel.sheet.macroEnabled.main+xml")
                        updated.writestr(entry, data)
                if macro:
                    with self.assertRaises(ValueError):
                        inspect(source, preview)
                else:
                    inspect(source, preview)
                    rows = json.loads(preview.read_text())["sheets"][0]["rows"]
                    self.assertEqual(rows, [{"number": 1, "values": [5]}])

    def test_accepts_extensionless_upload_temp_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            staged = Path(tmp, "550e8400-e29b-41d4-a716-446655440000")
            book = Workbook()
            book.active.append(["Skill", "Damage"])
            book.active.append(["Fireball", 30])
            with staged.open("wb") as out:
                book.save(out)
            preview = Path(tmp, "preview.json")
            self.assertEqual(inspect(staged, preview)["visibleSheetCount"], 1)
            rows = json.loads(preview.read_text(encoding="utf-8"))["sheets"][0]["rows"]
            self.assertEqual(rows[1], {"number": 2, "values": ["Fireball", 30]})
