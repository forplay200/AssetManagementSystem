"""Bounded, read-only preparation for the existing English KeyBERT model."""
import csv
import io
import json
import logging
import re
import signal
import time
import unicodedata
from contextlib import contextmanager

import yaml
from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException
from markdown_it import MarkdownIt
from py3langid.langid import LanguageIdentifier, MODEL_FILE
from xml.etree.ElementTree import ParseError

TEXT_FORMATS = frozenset(("txt", "md", "csv", "tsv", "json", "yaml", "yml", "xml", "cs", "js", "gd"))
MAX_BYTES = 2 * 1024 * 1024
MAX_WORKBOOK_PREVIEW_BYTES = 16 * 1024 * 1024
MAX_CORPUS_CHARS = 100_000
MAX_DEPTH = 32
MAX_NODES = 100_000
MAX_CHUNKS = 12
TIME_LIMIT_SECONDS = 40
MODEL = "sentence-transformers/all-MiniLM-L6-v2"
MIN_SCORE = 0.20

CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")
PATH = re.compile(r"(?:\w+://|[\w.~-]+[/\\])[^\s<>\"']+", re.I)
GUID = re.compile(r"\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b", re.I)
IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z_0-9]*")
JSON_BOUNDARIES = re.compile(r'"(?:[^"\\]|\\.)*"|[\[\]{}]', re.S)
NUMBER = re.compile(r"[-+]?\d[\d_.,%+eE-]*")
PREFERRED = re.compile(r"name|dialogue|description|subtitle|title|message|summary|caption|content|text|story|label", re.I)
IDENTITY_FIELD = re.compile(r"id|uuid|guid|key|path|file|uri|url|index|resource", re.I)
NOISE = set("""
abstract async await bool break byte case catch class const constructor continue debugger default def
delegate do double elif else enum event export extends false final finally float for foreach from func
function get if implements import in int interface internal is let long match namespace new nil none null
number object override package pass private protected public readonly ref return self set short signal
static string struct super switch this throw true try type typeof undefined using var void volatile while
yield as and not or on off yes no print console log todo http https com www value values data config
script function args object string boolean number guid uuid id file path index code description dialogue
name summary text content label title version resource
""".split())
SCRIPT_TOKENS = re.compile(
    r'//[^\r\n]*|/\*[\s\S]*?\*/|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|[A-Za-z_][A-Za-z_0-9]*'
)
GDSCRIPT_TOKENS = re.compile(
    r'#[^\r\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|[A-Za-z_][A-Za-z_0-9]*'
)
IMPORT_LINE = re.compile(r"^\s*(?:using\s+[\w.]+\s*;|(?:import|export)\s+[^\r\n]*?from\s+['\"][^\r\n]+|import\s+['\"][^\r\n]+)", re.M)
_language_identifier = None


class StructureError(ValueError):
    pass


class BudgetError(ValueError):
    pass


@contextmanager
def time_budget():
    def expired(_sig, _frame):
        raise TimeoutError("Text analysis timed out")

    # The worker runs on the main thread of a Linux process. Other callers
    # still get the cooperative deadline between inference calls.
    deadline = time.monotonic() + TIME_LIMIT_SECONDS
    alarm = hasattr(signal, "setitimer") and not any(signal.getitimer(signal.ITIMER_REAL))
    if alarm:
        try:
            previous = signal.signal(signal.SIGALRM, expired)
        except ValueError:
            alarm = False
    if alarm:
        signal.setitimer(signal.ITIMER_REAL, TIME_LIMIT_SECONDS)
    try:
        yield deadline
    finally:
        if alarm:
            signal.setitimer(signal.ITIMER_REAL, 0)
            signal.signal(signal.SIGALRM, previous)


def clean(value):
    value = str(value).strip()
    if not value or NUMBER.fullmatch(value) or value.lower() in NOISE:
        return ""
    value = GUID.sub(" ", PATH.sub(" ", value))
    if re.fullmatch(r"[a-fA-F0-9]{12,}|[A-Z]{1,8}[-_]?\d{2,}", value):
        return ""
    value = " ".join(value.split())
    return value if any(char.isalpha() for char in value) else ""


def split_identifier(value):
    value = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", value)
    return " ".join(word for word in value.replace("_", " ").split()
                    if len(word) > 1 and word.lower() not in NOISE and not word.isnumeric())


def evenly_spaced(length, count):
    if length <= count:
        return range(length)
    if count < 2:
        return [length // 2] if count else []
    return [(index * (length - 1)) // (count - 1) for index in range(count)]


def csv_parts(text, delimiter):
    previous_limit = csv.field_size_limit(MAX_BYTES)
    try:
        reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
        first = next(reader, [])
        second = next(reader, [])
        # Recognize conventional labels or a clear first-row label / second-row
        # numeric contrast. Otherwise include the first record as content.
        heading_shape = len(first) == len(second) and 1 < len(first) <= 256 and all(
            0 < len(cell) <= 40 and re.fullmatch(r"[\w -]+", cell) and any(c.isalpha() for c in cell) for cell in first
        )
        header = heading_shape and (
            any(PREFERRED.fullmatch(cell.strip()) or IDENTITY_FIELD.fullmatch(cell.strip()) for cell in first)
            or any(NUMBER.fullmatch(cell.strip()) for cell in second)
        )
        parts = []
        useful_columns = {i for i, field in enumerate(first) if PREFERRED.fullmatch(field.strip())} if header else set()
        skip_columns = {i for i, field in enumerate(first) if IDENTITY_FIELD.fullmatch(field.strip())} if header else set()
        def add(row):
            if len(row) > 4096 or len(parts) >= MAX_NODES:
                raise BudgetError()
            preferred, other = [], []
            for i, cell in enumerate(row):
                if i in skip_columns:
                    continue
                value = clean(cell)
                if value:
                    (preferred if i in useful_columns else other).append(value)
            # Preserve record boundaries for corpus sampling.
            parts.append(" ".join(preferred + other))
        if not header:
            add(first)
        add(second)
        for row in reader:
            add(row)
        if header and any(parts):
            parts.insert(0, " ".join(split_identifier(field) for field in first if not IDENTITY_FIELD.fullmatch(field.strip())))
        return parts, "table_header" if header else "table_records"
    except csv.Error as error:
        raise StructureError() from error
    finally:
        csv.field_size_limit(previous_limit)


def json_parts(text):
    depth = 0
    for token in JSON_BOUNDARIES.finditer(text):
        char = token[0][0]
        depth += (char in "[{") - (char in "]}")
        if depth > MAX_DEPTH:
            raise BudgetError()
    def reject_constant(_):
        raise StructureError()
    try:
        root = json.loads(text, parse_constant=reject_constant)
    except ValueError as error:
        raise StructureError() from error
    parts = []
    nodes = 0
    def visit(value, key=""):
        nonlocal nodes
        nodes += 1
        if nodes > MAX_NODES:
            raise BudgetError()
        if isinstance(value, dict):
            for name, child in value.items():
                visit(child, name)
        elif isinstance(value, list):
            for child in value:
                visit(child, key)
        elif isinstance(value, str) and not IDENTITY_FIELD.fullmatch(key):
            if cleaned := clean(value):
                parts.append(" ".join(filter(None, (split_identifier(key), cleaned))))
    visit(root)
    return parts


def yaml_parts(text):
    allowed_tags = {"tag:yaml.org,2002:" + tag for tag in ("str", "map", "seq", "int", "float", "bool", "null", "timestamp")}
    parts = []
    depth = 0
    for i, event in enumerate(yaml.parse(text, Loader=yaml.SafeLoader)):
        if i >= MAX_NODES:
            raise BudgetError()
        if isinstance(event, yaml.AliasEvent) or (getattr(event, "tag", None) and event.tag not in allowed_tags):
            raise StructureError()
        depth += isinstance(event, yaml.CollectionStartEvent) - isinstance(event, yaml.CollectionEndEvent)
        if depth > MAX_DEPTH:
            raise BudgetError()
        if isinstance(event, yaml.ScalarEvent) and (value := clean(event.value)):
            parts.append(split_identifier(value) if IDENTIFIER.fullmatch(value) else value)
    return parts


def xml_parts(text):
    parts, stack = [], []
    for i, (event, node) in enumerate(ElementTree.iterparse(
        io.StringIO(text), events=("start", "end"), forbid_dtd=True, forbid_entities=True, forbid_external=True
    )):
        if i >= MAX_NODES * 2:
            raise BudgetError()
        if event == "start":
            stack.append(node)
            if len(stack) > MAX_DEPTH:
                raise BudgetError()
            continue
        label = node.tag.rsplit("}", 1)[-1]
        if not IDENTITY_FIELD.fullmatch(label) and (value := clean(node.text or "")):
            parts.append(" ".join(filter(None, (split_identifier(label), value))))
        for name, attr in node.attrib.items():
            if not IDENTITY_FIELD.fullmatch(name) and (value := clean(attr)):
                parts.append(" ".join(filter(None, (split_identifier(name), value))))
        if value := clean(node.tail or ""):
            parts.append(value)
        stack.pop()
        if stack:
            stack[-1].remove(node)
        node.clear()
    return parts


def script_parts(text, format):
    pattern = GDSCRIPT_TOKENS if format == "gd" else SCRIPT_TOKENS
    parts = []
    for i, match in enumerate(pattern.finditer(IMPORT_LINE.sub("", text) if format != "gd" else text)):
        if i >= MAX_NODES:
            raise BudgetError()
        value = match[0]
        if value.startswith(("//", "/*", "#")):
            parts.append(clean(value.strip("/*# ")))
        elif IDENTIFIER.fullmatch(value):
            parts.append(split_identifier(value))
    return parts


def workbook_parts(preview):
    """Use only the visible values sampled by the workbook previewer."""
    parts = []
    for sheet in preview["sheets"]:
        name = sheet["name"]
        if not re.fullmatch(r"Sheet\s*\d+", name, re.I):
            parts.append(clean(split_identifier(name)))
        rows = [r["values"] for r in sheet["rows"] if any(v is not None for v in r["values"])]
        if not rows:
            continue
        # Column IDs, numeric measurements and Excel errors do not describe the asset.
        excluded = {i for i, v in enumerate(rows[0]) if isinstance(v, str)
                    and re.search(r"(?:^|[ _-])(?:id|uuid|guid|url|path)$",
                                  re.sub(r"(?<=[a-z])(?=[A-Z])", " ", v.strip()), re.I)}
        for row in rows:
            words = [clean(split_identifier(v)) for i, v in enumerate(row)
                     if i not in excluded and isinstance(v, str) and not v.startswith("#") and clean(v)]
            parts.append(" ".join(filter(None, words)))
    return parts, "visible_worksheet_text"


def extract_parts(text, format):
    if format in ("csv", "tsv"):
        return csv_parts(text, "\t" if format == "tsv" else ",")
    if format == "md":
        markdown = MarkdownIt("commonmark", {"html": True, "maxNesting": 24}).enable("table")
        prose = (" ".join(clean(child.content) for child in token.children or [] if child.type == "text")
                 for token in markdown.parse(text) if token.type == "inline")
        return [part for line in prose for part in prose_segments(line)], "markdown_prose"
    if format == "json":
        return json_parts(text), "json_fields"
    if format in ("yaml", "yml"):
        return yaml_parts(text), "yaml_scalars"
    if format == "xml":
        return xml_parts(text), "xml_fields"
    if format in ("cs", "js", "gd"):
        return script_parts(text, format), "script_identifiers_comments"
    return [part for line in text.splitlines() for part in prose_segments(clean(line))], "plain_text"


def prose_segments(text):
    # A minified or generated document can be a single very long line.
    # Split prose at nearby spaces without splitting structured records.
    start = 0
    while start < len(text):
        end = min(start + 4000, len(text))
        if end < len(text):
            boundary = text.rfind(" ", start + 1, end)
            if boundary > start:
                end = boundary
        yield text[start:end].strip()
        start = end


def sample_corpus(parts):
    unique = list(dict.fromkeys(part for part in parts if part))
    if sum(len(part) + 1 for part in unique) <= MAX_CORPUS_CHARS:
        return "\n".join(unique), False
    # Choose evenly spaced complete records / nodes rather than cutting
    # serialized input or using only its first lines.
    eligible = [part for part in unique if len(part) < MAX_CORPUS_CHARS]
    if not eligible:
        return "", True
    typical = max(1, sum(map(len, eligible)) // len(eligible))
    count = min(len(eligible), max(2, MAX_CORPUS_CHARS // (typical + 1)))
    selected = [eligible[i] for i in evenly_spaced(len(eligible), count)]
    remaining = MAX_CORPUS_CHARS
    kept = {}
    # Give the tail an equal opportunity before filling the interior.
    for index in dict.fromkeys([0, len(selected) - 1, *range(len(selected))]):
        part = selected[index]
        if len(part) + 1 <= remaining:
            kept[index] = part
            remaining -= len(part) + 1
    return "\n".join(kept[i] for i in sorted(kept)), True


def language(parts, corpus):
    global _language_identifier
    # Reject mixed scripts before sampling could hide them.
    if any(char.isalpha() and not unicodedata.name(char, "").startswith("LATIN ")
           for part in parts for char in part):
        return "non_latin"
    if _language_identifier is None:
        _language_identifier = LanguageIdentifier.from_pickled_model(MODEL_FILE)
    nonempty = [part for part in parts if part]
    # Check a representative full record as well as the combined corpus;
    # English headers must not make Malay dialogue look English.
    probes = [corpus[:4000]]
    probes += [nonempty[i][:1000] for i in evenly_spaced(len(nonempty), 12) if len(nonempty[i]) >= 55]
    detected = [_language_identifier.classify(probe)[0] for probe in probes]
    if any(code in {"ms", "id"} for code in detected):
        return next(code for code in detected if code in {"ms", "id"})
    return detected[0] if len(corpus) >= 45 else "en"


def model_chunks(corpus, model):
    embedding = model.model.embedding_model
    tokenizer = embedding.tokenizer
    limit = min(embedding.max_seq_length, tokenizer.model_max_length) - tokenizer.num_special_tokens_to_add(pair=False)
    if limit <= 0:
        raise ValueError("Invalid KeyBERT context limit")
    offsets = tokenizer(corpus, add_special_tokens=False, return_offsets_mapping=True, truncation=False, verbose=False)["offset_mapping"]
    blocks = (len(offsets) + limit - 1) // limit
    chunks = []
    for i in evenly_spaced(blocks, MAX_CHUNKS):
        start = offsets[i * limit][0]
        end = offsets[min((i + 1) * limit, len(offsets)) - 1][1]
        while start < end and start and corpus[start - 1].isalnum() and corpus[start].isalnum():
            start += 1
        while end > start and end < len(corpus) and corpus[end - 1].isalnum() and corpus[end].isalnum():
            end -= 1
        if text := corpus[start:end].strip():
            if len(tokenizer.encode(text, add_special_tokens=False, truncation=False, verbose=False)) <= limit:
                chunks.append(text)
    return chunks, blocks > MAX_CHUNKS, limit


def analyze_text(data, format, keybert, source):
    analysis = {"status": "completed", "format": "yaml" if format == "yml" else format, "model": MODEL,
                "sourceFilename": source, "sampled": False, "maxBytes": MAX_BYTES,
                "maxCorpusCharacters": MAX_CORPUS_CHARS, "maxChunks": MAX_CHUNKS}
    result = {"type": "text", "analysis": analysis, "keywords": []}
    def finish(status):
        analysis["status"] = status
        return result
    analysis["maxBytes"] = MAX_WORKBOOK_PREVIEW_BYTES if format == "xlsx" else MAX_BYTES
    if data is None or len(data) > analysis["maxBytes"]:
        return finish("skipped_limit")
    try:
        with time_budget() as deadline:
            try:
                text = data.decode("utf-8-sig", errors="strict")
            except UnicodeDecodeError:
                return finish("skipped_invalid_encoding")
            if CONTROL.search(text):
                return finish("skipped_invalid_encoding")
            if not text.strip():
                return finish("skipped_empty")
            if format == "xlsx":
                preview = json.loads(text)
                parts, extraction = workbook_parts(preview)
                analysis["sampled"] = (preview["visibleSheetCount"] > len(preview["sheets"])
                                       or any(sheet["truncated"] for sheet in preview["sheets"]))
            else:
                parts, extraction = extract_parts(text, format)
            analysis["extraction"] = extraction
            corpus, sampled = sample_corpus(parts)
            analysis["sampled"] = analysis["sampled"] or sampled
            if not corpus:
                return finish("skipped_limit" if sampled else "skipped_empty")
            analysis["language"] = language(parts, corpus)
            if analysis["language"] != "en":
                return finish("skipped_unsupported_language")
            chunks, chunk_sampled, token_limit = model_chunks(corpus, keybert)
            analysis.update(sampled=analysis["sampled"] or chunk_sampled, chunkCount=len(chunks), tokensPerChunk=token_limit)
            scores = {}
            for chunk in chunks:
                if time.monotonic() >= deadline:
                    raise TimeoutError()
                for keyword, score in keybert.extract_keywords(chunk, top_n=5, keyphrase_ngram_range=(1, 2), stop_words="english"):
                    if score >= MIN_SCORE and len(keyword) <= 80 and any(word not in NOISE and word.isalpha() for word in keyword.split()):
                        scores[keyword] = max(scores.get(keyword, 0), score)
            result["keywords"] = sorted(scores, key=lambda key: (-scores[key], key))[:5]
            return result
    except BudgetError:
        return finish("skipped_limit")
    except (StructureError, json.JSONDecodeError, yaml.YAMLError, ParseError, DefusedXmlException, RecursionError):
        return finish("skipped_invalid_structure")
    except Exception:
        logging.getLogger(__name__).exception("Text analysis failed for %s", source)
        return finish("failed")
