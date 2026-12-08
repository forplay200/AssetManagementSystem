"""Validate an uploaded .xlsx and produce a bounded, values-only preview."""
import json
import sys
from datetime import date, time, timedelta
from pathlib import Path
from zipfile import ZipFile

from defusedxml import ElementTree as XML
from openpyxl import load_workbook
from openpyxl.utils.cell import coordinate_to_tuple

ROWS, COLS = 200, 50
SHEETS, CELL_CHARS, SHEET_CHARS = 32, 500, 32768
MAIN_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"


def check_package(archive):
    parts = archive.infolist()
    if len(parts) > 4096 or sum(p.file_size for p in parts) > 128 * 1024**2:
        raise ValueError("Workbook exceeds the processing limit.")
    names = [p.filename.casefold() for p in parts]
    if len(set(names)) != len(names) or any(p.flag_bits & 1 for p in parts):
        raise ValueError("Use an unencrypted .xlsx workbook.")
    types = XML.fromstring(archive.read("[Content_Types].xml"), forbid_dtd=True)
    content_types = [item.get("ContentType", "") for item in types]
    if (MAIN_TYPE not in content_types or any("macro" in t.lower() or "vbaproject" in t.lower() for t in content_types)
            or any(n.endswith("/vbaproject.bin") for n in names)):
        raise ValueError("Use a standard macro-free .xlsx workbook.")
    if archive.testzip() is not None:
        raise ValueError("The workbook archive is damaged.")


def sheet_layout(archive, sheet):
    """Read visibility and occupied bounds even when the producer omitted dimensions."""
    hidden_rows, hidden_cols = set(), set()
    last_row = last_col = 0
    with archive.open(sheet._worksheet_path) as stream:
        for _, elem in XML.iterparse(stream, events=("end",), forbid_dtd=True):
            tag = elem.tag.rsplit("}", 1)[-1]
            if tag == "col" and elem.get("hidden") in ("1", "true"):
                start, end = int(elem.get("min")), int(elem.get("max"))
                hidden_cols.update(range(max(1, start), min(end, COLS) + 1))
            elif tag == "c" and elem.get("r"):
                row, col = coordinate_to_tuple(elem.get("r"))
                last_row, last_col = max(last_row, row), max(last_col, col)
            elif tag == "row" and elem.get("hidden") in ("1", "true"):
                row = int(elem.get("r"))
                if row <= ROWS:
                    hidden_rows.add(row)
            elem.clear()
    return last_row, last_col, hidden_rows, hidden_cols


def sheet_preview(archive, sheet):
    height, width, hidden_rows, hidden_cols = sheet_layout(archive, sheet)
    columns = [i for i in range(1, min(COLS, width) + 1) if i not in hidden_cols]
    rows, remaining = [], SHEET_CHARS
    truncated = height > ROWS or width > COLS
    if columns and height:
        for index, row in enumerate(sheet.iter_rows(min_row=1, max_row=min(ROWS, height),
                min_col=1, max_col=min(COLS, width), values_only=True), 1):
            if index in hidden_rows:
                continue
            values = []
            for col in columns:
                value = row[col - 1]
                if isinstance(value, (date, time)):
                    value = value.isoformat()
                elif isinstance(value, timedelta):
                    value = str(value)
                if isinstance(value, str):
                    limit = min(CELL_CHARS, remaining)
                    if len(value) > limit:
                        truncated = True
                        value = value[:max(0, limit - 1)] + ("…" if limit else "")
                    remaining -= len(value)
                values.append(value)
            while values and values[-1] is None:
                values.pop()
            rows.append({"number": index, "values": values})
            if remaining == 0:
                truncated = True
                break
    return {"name": sheet.title, "columns": columns, "rows": rows, "truncated": truncated}


def inspect(source, target):
    with Path(source).open("rb") as stream, ZipFile(stream) as archive:
        check_package(archive)
        with Path(source).open("rb") as workbook_stream:
            workbook = load_workbook(workbook_stream, read_only=True, data_only=True, keep_links=False)
            try:
                sheets = [s for s in workbook.worksheets if s.sheet_state == "visible"]
                if not workbook.sheetnames:
                    raise ValueError("The file contains no workbook sheets.")
                preview = {"sheets": [sheet_preview(archive, s) for s in sheets[:SHEETS]],
                           "visibleSheetCount": len(sheets)}
            finally:
                workbook.close()
    with Path(target).open("w", encoding="utf-8") as out:
        json.dump(preview, out, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return {"type": "workbook", "format": "xlsx", "visibleSheetCount": len(sheets)}


if __name__ == "__main__":
    try:
        print(json.dumps({"technical": inspect(*sys.argv[1:])}))
    except Exception:
        print(json.dumps({"error": "Use a valid, unencrypted, macro-free .xlsx within the workbook processing limits."}))
