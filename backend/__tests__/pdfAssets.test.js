const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { copyFile, mkdtemp, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { inspect } = require('node:util');
process.env.MINIO_ENDPOINT ||= 'localhost';
const { inspectPdf, renderPdfFirstPage, isPdfAsset } = require('../src/utils/pdfAsset');
const pdf = require('../src/utils/pdfAnalysis');
const { buildAssetSearchWhere, documentContentReplacements, findDocumentMatches } = require('../src/utils/searchQuery');

const fixture = name => path.join(__dirname, 'fixtures', 'pdf-assets', name);
const python = process.env.PDF_PYTHON || 'python3';
const hasPdfium = spawnSync(python, ['-c', 'import pypdfium2'], { stdio: 'ignore' }).status === 0;

test('PDF validation opens the file with PDFium and rejects renamed, damaged, empty and encrypted input', { skip: !hasPdfium }, async () => {
  const guide = await inspectPdf(fixture('guide-25.pdf'), (await stat(fixture('guide-25.pdf'))).size);
  assert.deepEqual([guide.type, guide.format, guide.pageCount, guide.pdfVersion], ['pdf', 'pdf', 25, '1.3']);
  assert.ok(guide.firstPageWidth > 500 && guide.firstPageHeight > 800);
  for (const [name, code] of [['not-a-pdf.pdf', 'PDF_INVALID'], ['corrupt.pdf', 'PDF_INVALID'], ['zero-pages.pdf', 'PDF_INVALID'],
    ['encrypted-user.pdf', 'PDF_ENCRYPTED'], ['encrypted-owner.pdf', 'PDF_ENCRYPTED']]) {
    await assert.rejects(inspectPdf(fixture(name), (await stat(fixture(name))).size), error => error.status === 400 && error.code === code, name);
  }
  await assert.rejects(inspectPdf(fixture('concept.pdf'), 0), { code: 'PDF_EMPTY' });
});

test('PDF upload stores the original as application/pdf with page technical data', { skip: !hasPdfium }, async () => {
  const { prepareUpload } = require('../src/utils/modelPackage');
  const folder = await mkdtemp(path.join(tmpdir(), 'aether-pdf-upload-'));
  try {
    const file = path.join(folder, 'upload');
    await copyFile(fixture('concept.pdf'), file);
    const size = (await stat(file)).size;
    const prepared = await prepareUpload({ body: {}, files: {}, file: { originalname: 'Concept.PDF', mimetype: 'application/octet-stream', path: file, size } });
    assert.equal(prepared.format, 'pdf');
    assert.equal(prepared.main.mimetype, 'application/pdf');
    assert.deepEqual([prepared.technical.type, prepared.technical.pageCount], ['pdf', 1]);
    await copyFile(fixture('not-a-pdf.pdf'), file);
    await assert.rejects(prepareUpload({ body: {}, files: {}, file: { originalname: 'notes.pdf', mimetype: 'application/pdf', path: file, size: 35 } }), /not a PDF/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('first-page thumbnails are bounded PNG renders that honour page rotation', { skip: !hasPdfium }, async () => {
  const { readFile } = require('node:fs/promises');
  const png = await sharp(await renderPdfFirstPage(await readFile(fixture('concept.pdf')))).metadata();
  assert.equal(png.format, 'png');
  assert.equal(Math.max(png.width, png.height), 640);
  assert.ok(png.width > png.height, 'landscape page stays landscape');
  await assert.rejects(renderPdfFirstPage(Buffer.from('not a pdf')), { status: 422 });
});

test('PDF detection is based on MIME type or suffix', () => {
  assert.equal(isPdfAsset({ mimetype: 'application/pdf', originalname: 'x' }), true);
  assert.equal(isPdfAsset({ mimetype: 'application/octet-stream', originalName: 'Guide.PDF' }), true);
  assert.equal(isPdfAsset({ mimetype: 'text/plain', originalname: 'guide.txt' }), false);
});

const validResult = (overrides = {}) => ({
  ai: { type: 'pdf', keywords: ['crystal sword', 'rim light'], pdf: {
    processorVersion: 'pdf-v1', pageCount: 25,
    visual: { status: 'completed', pages: [1, 13, 25], failedPages: [], provenance: { model: 'openai/clip-vit-base-patch32' },
      candidates: [{ name: 'Sword', facet: 'content', pages: [13, 25], maxScore: 0.31 }, { name: 'crystal sword', facet: 'content', pages: [1], maxScore: 0.27 }] },
    text: { status: 'completed', scannedPages: Array.from({ length: 20 }, (_, i) => i + 1), textPages: [1, 3], failedPages: [], limitReached: 'page_limit', lastPagePartial: false },
    keywords: { status: 'completed', sampled: false, language: 'en', model: 'sentence-transformers/all-MiniLM-L6-v2' },
    ...overrides } },
  content: { pages: [{ pageNumber: 1, text: 'Aether Style Guide' }, { pageNumber: 3, text: 'The crystal sword\r\nglows.\u0000' }] },
});

test('PDF results are validated against the page budget and stored text is normalised', () => {
  assert.deepEqual([1, 2, 3, 25].map(pdf.visualPageNumbers), [[1], [1, 2], [1, 2, 3], [1, 13, 25]]);
  const { ai, content } = validResult();
  const result = pdf.normalizePdfResult(ai, content, { pageCount: 25, contentVersionId: 'cv-1', sourceFilename: 'a.pdf' });
  assert.deepEqual(result.pages.map(page => [page.pageNumber, page.text]), [[1, 'Aether Style Guide'], [3, 'The crystal sword\nglows.']]);
  assert.equal(result.info.text.extractedBytes, 18 + 2 + 24);
  assert.deepEqual([result.info.text.status, result.info.text.limitReached], ['completed', 'page_limit']);
  assert.deepEqual(result.pendingAi.imageTags, ['sword', 'crystal sword']);
  assert.deepEqual(result.pendingAi.keywords, ['crystal sword', 'rim light']);
  assert.equal(result.info.visual.provenance.aggregation, 'max-across-sampled-pages-v1');

  const sources = pdf.pdfSuggestionSources(result.pendingAi).sources;
  assert.deepEqual(sources['crystal sword'], { visual: { pages: [1], maxScore: 0.27 }, text: true });
  assert.deepEqual(sources.sword, { visual: { pages: [13, 25], maxScore: 0.31 } });
  assert.deepEqual(pdf.pdfTagProvenance(result.pendingAi, 'crystal sword'), { visualPages: [1], textKeyword: true });
  const renamed = pdf.renamePdfSuggestion({ ...result.pendingAi, imageTags: ['blade', 'crystal sword'] }, 'sword', 'blade');
  assert.deepEqual(pdf.pdfSuggestionSources(renamed).sources.blade.visual.pages, [13, 25]);

  const reject = (change, contentChange, message) => {
    const sample = validResult(change);
    assert.throws(() => pdf.normalizePdfResult(sample.ai, contentChange ? contentChange(sample.content) : sample.content,
      { pageCount: 25, contentVersionId: 'cv', sourceFilename: 'a.pdf' }), { code: 'INVALID_AI_RESULT' }, message);
  };
  reject({ pageCount: 24 }, null, 'page count changed');
  reject({ visual: { status: 'completed', pages: [2], failedPages: [], candidates: [] } }, null, 'unplanned visual page');
  reject({ visual: { status: 'completed', pages: [1], failedPages: [], candidates: [{ name: 'tree', pages: [13], maxScore: 0.3 }] } }, null, 'candidate from unanalysed page');
  reject({ text: { status: 'completed', scannedPages: [1, 3], textPages: [1, 3], failedPages: [], limitReached: null } }, null, 'non-prefix scan');
  reject({ text: { status: 'completed', scannedPages: [1, 2], textPages: [1], failedPages: [], limitReached: null } }, null, 'scan stopped early without a byte limit');
  reject({}, c => ({ pages: c.pages.slice(0, 1) }), 'text page missing');
  reject({}, c => ({ pages: [c.pages[0], { pageNumber: 3, text: 'x'.repeat(2 * 1024 * 1024) }] }), 'byte budget');
  reject({ processorVersion: 'pdf-v0' }, null, 'processor version');
});

test('failed, empty and partial PDF branches keep honest statuses', () => {
  const failed = pdf.normalizePdfResult({ type: 'pdf', keywords: ['ignored'], pdf: { processorVersion: 'pdf-v1', pageCount: 3,
    visual: { status: 'failed', pages: [], failedPages: [], candidates: [] },
    text: { status: 'failed', scannedPages: [], textPages: [], failedPages: [] }, keywords: { status: 'failed' } } },
  { pages: [] }, { pageCount: 3, contentVersionId: 'cv', sourceFilename: 'a.pdf' });
  assert.deepEqual([failed.info.text.status, failed.info.keywords.status, failed.pendingAi.keywords], ['failed', 'failed', []]);
  const empty = pdf.normalizePdfResult({ type: 'pdf', keywords: [], pdf: { processorVersion: 'pdf-v1', pageCount: 2,
    visual: { status: 'partial', pages: [1], failedPages: [2], candidates: [] },
    text: { status: 'empty', scannedPages: [1, 2], textPages: [], failedPages: [] }, keywords: { status: 'skipped_no_text' } } },
  { pages: [] }, { pageCount: 2, contentVersionId: 'cv', sourceFilename: 'a.pdf' });
  assert.deepEqual([empty.info.text.status, empty.info.keywords.status, empty.info.visual.status], ['empty', 'skipped_no_text', 'partial']);
  const partial = pdf.normalizePdfResult({ type: 'pdf', keywords: [], pdf: { processorVersion: 'pdf-v1', pageCount: 30,
    visual: { status: 'completed', pages: [1, 15, 30], failedPages: [], candidates: [] },
    text: { status: 'partial', scannedPages: [1, 2, 3], textPages: [1, 3], failedPages: [2], limitReached: 'text_bytes', lastPagePartial: true },
    keywords: { status: 'skipped_unsupported_language', language: 'zh' } } },
  { pages: [{ pageNumber: 1, text: '龙的概念设计' }, { pageNumber: 3, text: '水晶剑' }] }, { pageCount: 30, contentVersionId: 'cv', sourceFilename: 'a.pdf' });
  assert.deepEqual([partial.info.text.status, partial.info.text.lastPagePartial, partial.info.keywords.status], ['partial', true, 'skipped_unsupported_language']);
  assert.equal(partial.info.text.extractedBytes, 18 + 2 + 9);
});

test('document content search is scoped to the current file version and uses replacements', async () => {
  const where = buildAssetSearchWhere({ documentContent: '  50%_off ' });
  const sql = inspect(where, { depth: 12 });
  assert.match(sql, /AssetDocumentPages/);
  assert.match(sql, /document_page\."contentVersionId" = "Asset"\."contentVersionId"/);
  assert.doesNotMatch(sql, /50%_off/);
  assert.deepEqual(documentContentReplacements(' 50%_off '), { documentContentPattern: '%50\\%\\_off%' });
  assert.deepEqual(documentContentReplacements('  '), {});
  assert.match(inspect(buildAssetSearchWhere({ type: 'documents' }), { depth: 12 }), /application\/pdf/);

  let captured;
  const fakeSequelize = { QueryTypes: { SELECT: 'SELECT' }, async query(sqlText, options) { captured = { sqlText, options }; return [
    { assetId: 7, pageNumber: 3, snippet: 'the crystal\n  sword glows', snippetStart: 40, textLength: 300, matchedPages: '2' },
    { assetId: 7, pageNumber: 9, snippet: 'crystal sword', snippetStart: 1, textLength: 13, matchedPages: '2' }] } };
  const matches = await findDocumentMatches(fakeSequelize, [7, 8], 'Crystal Sword');
  assert.match(captured.sqlText, /asset\."contentVersionId" = page\."contentVersionId"/);
  assert.deepEqual(captured.options.replacements, { needle: 'Crystal Sword', pattern: '%Crystal Sword%', assetIds: [7, 8] });
  assert.deepEqual(matches.get(7), { matchedPages: 2, pages: [{ pageNumber: 3, snippet: '…the crystal sword glows…', highlight: [5, 13] }, { pageNumber: 9, snippet: 'crystal sword', highlight: [0, 13] }] });
  assert.equal((await findDocumentMatches(fakeSequelize, [], 'x')).size, 0);
});

test('a burst of PDF thumbnails is queued instead of failing as busy', { skip: !hasPdfium }, async () => {
  const { readFile } = require('node:fs/promises');
  const bytes = await readFile(fixture('concept.pdf'));
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => renderPdfFirstPage(bytes)));
  assert.deepEqual(results.map(result => result.status), Array(6).fill('fulfilled'));
});

test('the PDF pages migration is a no-op before the Assets table exists', async () => {
  const migration = require('../migrations/20261112000000-add-pdf-document-pages');
  const calls = [];
  await migration.up({ showAllTables: async () => [], createTable: async () => calls.push('create'), addIndex: async () => calls.push('index') }, {});
  assert.deepEqual(calls, []);
});
