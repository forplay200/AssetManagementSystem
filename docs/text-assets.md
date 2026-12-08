# Text assets

| Library and search category | Extensions | Protected preview |
| --- | --- | --- |
| Documents | `.txt`, `.md` | Source; Markdown also has Read |
| Data & Configuration | `.json`, `.xml`, `.csv`, `.tsv`, `.yaml`, `.yml` | Source; CSV and TSV also have Table |
| Scripts | `.cs`, `.js`, `.gd` | Read-only source with line numbers and syntax highlighting |

Upload and version replacement accept UTF-8 with or without a BOM, up to 50 MiB. The original extension determines the format regardless of filename case or browser MIME. Download returns the original bytes. Historical files are not rewritten. Structure errors do not stop upload; invalid CSV quoting switches the preview to Source, and unsafe or invalid structures are skipped during AI analysis.

Current, historical and recycle-bin previews follow the existing access rules. Collaborators can preview and comment; their download permissions do not change. Source and Read have a 100,000-character limit; Source shows at most 5,000 lines and turns off syntax highlighting above 50,000 characters. All previews have a 2 MiB input limit. Table shows up to 200 data records, 50 columns and 2,000 characters per cell. Its header switch changes only the display. Markdown opens only absolute HTTP(S) links, renders images as placeholders and ignores raw HTML. Scripts and spreadsheet formulas are never executed.

The worker prepares content by format, then uses the existing KeyBERT embedding model (`all-MiniLM-L6-v2`). Keyword suggestions currently target English; Unicode files can still be uploaded and previewed. Analysis reads up to 2 MiB, builds a corpus of at most 100,000 characters and samples up to 12 chunks within the model's tokenizer limit. A text job has a 40-second analysis budget. YAML analysis does not expand aliases or construct custom tags; XML disables DTDs, entities and external resolution. Completed jobs can return zero candidates. Metadata distinguishes no usable content, unsupported language, invalid encoding or structure, limits and failures.

Each result is bound to the source file and current job. Suggestions are stored outside searchable metadata until reviewed; accepting one adds a repository tag. Regeneration does not remove repository tags. Historical files adopt the new analysis when reprocessed explicitly; there is no bulk reanalysis or schema migration.

The search `type` values are `documents`, `data`, and `scripts`; existing links with `type=text` still match all three. Authorized inline text previews use `text/plain` and return HTTP 413 above the preview budget.

Rebuild and start the application services after updating the code. The frontend lockfile includes the preview parsers and highlighter. The AI Dockerfile installs `ai-service/requirements-text.txt`, including the language detector version compatible with the existing TensorFlow/NumPy stack.

```sh
docker compose build backend frontend ai-service ai-worker
docker compose up -d --no-deps backend frontend ai-service ai-worker
```

The isolated Docker check used uppercase extensions with generic upload MIME, a dialogue CSV with BOM and quoted line breaks, a TSV with a quoted tab, a Markdown field guide, YAML configuration, and a GDScript fragment. It verified category counts, original bytes on download, all six version replacements, collaborator preview without download, recycle-bin restore, and rejection of a late callback after replacement. Numeric CSV, malformed CSV, Chinese, English mixed with Chinese, Malay, and an over-limit document exercised the distinct AI statuses. Desktop and phone-width browser checks covered the reading and table views and search labels.
