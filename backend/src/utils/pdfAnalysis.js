// Same normalisation as clipVocabulary.normalizeTagName; kept local so validating a result does not load database models.
const normalizeTagName = value => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() : '';

// Processing budgets for PDF assets. These are project choices, not PDF limits.
const PROCESSOR_VERSION = 'pdf-v1';
const TEXT_PAGE_LIMIT = 20;
const TEXT_BYTE_LIMIT = 2 * 1024 * 1024;
const PAGE_SEPARATOR_BYTES = 2;
const MAX_VISUAL_CANDIDATES = 10;
const MAX_KEYWORDS = 5;
const MAX_PAGE_RESPONSE_CHARS = 200000;
const VISUAL_STATUSES = new Set(['completed', 'partial', 'failed']);
const TEXT_STATUSES = new Set(['completed', 'partial', 'empty', 'failed']);
const KEYWORD_STATUSES = new Set(['completed', 'skipped_empty', 'skipped_limit', 'skipped_unsupported_language',
  'skipped_invalid_encoding', 'skipped_invalid_structure', 'skipped_no_text', 'failed']);

function invalid(message) { return Object.assign(new Error(message), { status: 400, code: 'INVALID_AI_RESULT' }); }

function visualPageNumbers(pageCount) {
  if (!Number.isInteger(pageCount) || pageCount < 1) return [];
  return [...new Set([1, Math.floor((pageCount - 1) / 2) + 1, pageCount])].sort((a, b) => a - b);
}

function pageList(value, allowed, label) {
  if (!Array.isArray(value) || value.length > TEXT_PAGE_LIMIT + 3) throw invalid(`Invalid ${label}.`);
  const pages = value.map(Number);
  if (pages.some((page, i) => !Number.isInteger(page) || !allowed.has(page) || (i > 0 && page <= pages[i - 1]))) throw invalid(`Invalid ${label}.`);
  return pages;
}

// PostgreSQL TEXT cannot store NUL; other control characters are removed by the worker as well.
const cleanPageText = value => String(value).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f￾￿]/g, '');

function normalizeVisual(visual, pageCount) {
  const expected = new Set(visualPageNumbers(pageCount));
  if (!visual || typeof visual !== 'object' || !VISUAL_STATUSES.has(visual.status)) throw invalid('Invalid PDF visual analysis status.');
  const pages = pageList(visual.pages || [], expected, 'visual pages');
  const failedPages = pageList(visual.failedPages || [], expected, 'failed visual pages');
  if (failedPages.some(page => pages.includes(page))) throw invalid('Invalid failed visual pages.');
  const analysed = new Set(pages);
  if (!Array.isArray(visual.candidates) || visual.candidates.length > MAX_VISUAL_CANDIDATES) throw invalid('Invalid PDF visual suggestions.');
  const seen = new Set();
  const candidates = visual.status === 'failed' ? [] : visual.candidates.map(candidate => {
    const name = normalizeTagName(String(candidate?.name || ''));
    const candidatePages = pageList(candidate?.pages || [], analysed, 'suggestion pages');
    const score = Number(candidate?.maxScore);
    if (!name || name.length > 80 || seen.has(name) || !candidatePages.length || !Number.isFinite(score) || score < -1 || score > 1) {
      throw invalid('Invalid PDF visual suggestion.');
    }
    seen.add(name);
    return { name, facet: String(candidate.facet || 'content').slice(0, 40), pages: candidatePages, maxScore: Number(score.toFixed(6)) };
  });
  const provenance = visual.provenance && typeof visual.provenance === 'object' ? {
    model: String(visual.provenance.model || '').slice(0, 120) || null,
    vocabularyRevision: String(visual.provenance.vocabularyRevision || '').slice(0, 120) || null,
    promptVersion: String(visual.provenance.promptVersion || '').slice(0, 60) || null,
    aggregation: 'max-across-sampled-pages-v1',
  } : { aggregation: 'max-across-sampled-pages-v1' };
  return { status: visual.status, pages, failedPages, candidates, provenance };
}

function normalizeText(text, content, pageCount) {
  if (!text || typeof text !== 'object' || !TEXT_STATUSES.has(text.status)) throw invalid('Invalid PDF text status.');
  const scanLimit = Math.min(pageCount, TEXT_PAGE_LIMIT);
  const scannedPages = (text.scannedPages || []).map(Number);
  // Scanning is sequential from page 1, so the scanned pages must be a prefix of the document.
  if (!Array.isArray(text.scannedPages) || scannedPages.length > scanLimit || scannedPages.some((page, i) => page !== i + 1)) throw invalid('Invalid scanned PDF pages.');
  const scanned = new Set(scannedPages);
  const textPages = pageList(text.textPages || [], scanned, 'text pages');
  const failedPages = pageList(text.failedPages || [], scanned, 'failed text pages');
  if (failedPages.some(page => textPages.includes(page))) throw invalid('Invalid failed text pages.');
  if (![null, undefined, 'text_bytes', 'page_limit'].includes(text.limitReached)) throw invalid('Invalid PDF text limit.');
  const limitReached = text.limitReached || null;
  if (limitReached !== 'text_bytes' && text.status !== 'failed' && scannedPages.length !== scanLimit) throw invalid('Scanned PDF pages do not match the text page budget.');
  if (!Array.isArray(content?.pages) || content.pages.length !== (text.status === 'failed' ? 0 : textPages.length)) throw invalid('PDF text pages do not match the extraction summary.');
  let bytes = 0;
  const pages = content.pages.map((page, i) => {
    const pageNumber = Number(page?.pageNumber);
    if (pageNumber !== textPages[i] || typeof page.text !== 'string') throw invalid('Invalid extracted PDF page.');
    const value = cleanPageText(page.text);
    if (!value.trim()) throw invalid('Extracted PDF pages must contain text.');
    const byteLength = Buffer.byteLength(value, 'utf8');
    bytes += byteLength + (i ? PAGE_SEPARATOR_BYTES : 0);
    return { pageNumber, text: value, byteLength };
  });
  if (bytes > TEXT_BYTE_LIMIT) throw invalid('Extracted PDF text exceeds the 2 MiB budget.');
  const lastPagePartial = limitReached === 'text_bytes' && text.lastPagePartial === true && pages.length > 0;
  const status = text.status === 'failed' ? 'failed'
    : failedPages.length || limitReached === 'text_bytes' ? 'partial' : pages.length ? 'completed' : 'empty';
  return { info: { status, pageLimit: TEXT_PAGE_LIMIT, byteLimit: TEXT_BYTE_LIMIT, scannedPages, textPages, failedPages,
    limitReached, lastPagePartial, extractedBytes: bytes }, pages };
}

function normalizeKeywords(keywords, analysis, textStatus) {
  const status = textStatus === 'failed' ? 'failed' : ['empty'].includes(textStatus) ? 'skipped_no_text' : analysis?.status;
  if (!KEYWORD_STATUSES.has(status)) throw invalid('Invalid PDF keyword status.');
  const values = status === 'completed' && Array.isArray(keywords)
    ? [...new Set(keywords.filter(tag => typeof tag === 'string' && tag.trim() && tag.trim().length <= 80).map(tag => tag.trim()))].slice(0, MAX_KEYWORDS) : [];
  return { info: { status, sampled: analysis?.sampled === true, ...(typeof analysis?.language === 'string' && { language: analysis.language.slice(0, 12) }),
    model: typeof analysis?.model === 'string' ? analysis.model.slice(0, 120) : null }, keywords: values };
}

// Validates a worker result against the asset's validated page count before anything is stored.
function normalizePdfResult(ai, content, { pageCount, contentVersionId, sourceFilename }) {
  if (!ai || ai.type !== 'pdf' || !ai.pdf || typeof ai.pdf !== 'object') throw invalid('A PDF analysis result is required.');
  if (!Number.isInteger(pageCount) || ai.pdf.pageCount !== pageCount) throw invalid('The PDF page count changed.');
  if (ai.pdf.processorVersion !== PROCESSOR_VERSION) throw invalid('Unsupported PDF processor version.');
  const visual = normalizeVisual(ai.pdf.visual, pageCount);
  const text = normalizeText(ai.pdf.text, content, pageCount);
  const keywords = normalizeKeywords(ai.keywords, ai.pdf.keywords, text.info.status);
  const info = { processorVersion: PROCESSOR_VERSION, contentVersionId, sourceFilename, pageCount,
    visual: { status: visual.status, pages: visual.pages, failedPages: visual.failedPages, provenance: visual.provenance },
    text: text.info, keywords: keywords.info, processedAt: new Date().toISOString() };
  const pendingAi = { type: 'pdf', imageTags: visual.candidates.map(candidate => candidate.name), keywords: keywords.keywords,
    pdf: { visualCandidates: visual.candidates, keywordStatus: keywords.info.status } };
  return { info, pages: text.pages, pendingAi };
}

// Source labels for suggestions that are still pending. Scores from different models are kept apart.
function pdfSuggestionSources(ai) {
  if (ai?.type !== 'pdf') return undefined;
  const imageTags = new Set(Array.isArray(ai.imageTags) ? ai.imageTags : []);
  const keywords = new Set(Array.isArray(ai.keywords) ? ai.keywords : []);
  const sources = {};
  for (const candidate of ai.pdf?.visualCandidates || []) {
    if (imageTags.has(candidate.name)) sources[candidate.name] = { visual: { pages: candidate.pages, maxScore: candidate.maxScore } };
  }
  for (const keyword of keywords) sources[keyword] = { ...sources[keyword], text: true };
  return { sources, keywordStatus: ai.pdf?.keywordStatus || null };
}

function renamePdfSuggestion(ai, tag, replacement) {
  if (ai?.type !== 'pdf' || !ai.pdf) return ai;
  const candidates = (ai.pdf.visualCandidates || []).flatMap(candidate => candidate.name !== tag ? [candidate]
    : replacement === null ? [] : [{ ...candidate, name: replacement }]);
  return { ...ai, pdf: { ...ai.pdf, visualCandidates: candidates } };
}

function pdfTagProvenance(ai, tag) {
  const source = pdfSuggestionSources(ai)?.sources?.[tag];
  if (!source) return null;
  return { ...(source.visual && { visualPages: source.visual.pages }), ...(source.text && { textKeyword: true }) };
}

module.exports = { PROCESSOR_VERSION, TEXT_PAGE_LIMIT, TEXT_BYTE_LIMIT, MAX_PAGE_RESPONSE_CHARS, visualPageNumbers,
  normalizePdfResult, pdfSuggestionSources, renamePdfSuggestion, pdfTagProvenance, cleanPageText };
