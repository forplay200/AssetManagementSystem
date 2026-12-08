// Generator defaults such as "untitled" say nothing about the document, so they are not shown.
export const meaningfulPdfMetadata = value => typeof value === 'string' && value.trim() && !/^(untitled|anonymous|unknown|none|null|n\/a)$/i.test(value.trim());

export const isPdfAsset = (info = {}) => (info.mimetype || '').toLowerCase() === 'application/pdf'
  || /\.pdf$/i.test(info.originalname || info.filename || '') || info.technical?.type === 'pdf';

// "1–3, 7, 9" for sorted 1-based page numbers.
export function pageRanges(pages = []) {
  const ranges = [];
  for (const page of pages) {
    const last = ranges[ranges.length - 1];
    if (last && page === last[1] + 1) last[1] = page; else ranges.push([page, page]);
  }
  return ranges.map(([start, end]) => (start === end ? String(start) : `${start}–${end}`)).join(', ');
}

export const pdfPageCount = asset => (isPdfAsset(asset) && Number.isInteger(asset?.metadata?.technical?.pageCount) ? asset.metadata.technical.pageCount : null);
export const pageCountLabel = count => `${count} ${count === 1 ? 'page' : 'pages'}`;

// Search hits only cover scanned pages; say so when part of the document was not searchable.
export function searchCoverage(asset) {
  const coverage = asset?.documentMatches;
  if (!coverage?.pageCount || !coverage.scannedPages) return '';
  if (coverage.limitReached === 'text_bytes') return `Searched text from pages 1–${coverage.scannedPages} of ${coverage.pageCount} (2 MiB limit)`;
  return coverage.scannedPages < coverage.pageCount ? `Searched pages 1–${coverage.scannedPages} of ${coverage.pageCount}` : '';
}

export const keywordMessages = {
  skipped_no_text: 'No keywords: no extractable text was found.',
  skipped_empty: 'No keywords: the extracted text had no usable words.',
  skipped_limit: 'No keywords: the extracted text exceeded the keyword analysis limits.',
  skipped_unsupported_language: 'Keyword suggestions are available for English text only. Extracted text can still be viewed and searched.',
  skipped_invalid_encoding: 'No keywords: the extracted text could not be read.',
  skipped_invalid_structure: 'No keywords: the extracted text could not be analysed.',
  failed: 'Keyword analysis failed. You can request suggestions again.',
};

// Plain-language coverage notes. They describe what was processed, never what the document "is".
export function textCoverage(info) {
  const text = info?.text;
  if (!text) return [];
  const pageCount = info.pageCount || 0;
  const scanned = text.scannedPages || [];
  const notes = [];
  if (text.status === 'failed') notes.push({ tone: 'warn', text: 'Text extraction failed. You can request suggestions again.' });
  else if (scanned.length) {
    notes.push({ text: `Text scanned on ${scanned.length === 1 ? 'page' : 'pages'} ${pageRanges(scanned)} of ${pageCount}.` });
    if (text.textPages?.length) notes.push({ text: `Text found on ${text.textPages.length} of ${scanned.length} scanned ${scanned.length === 1 ? 'page' : 'pages'}.` });
    else notes.push({ text: 'No extractable text was found on the scanned pages. Text in images is not read (OCR is not used).' });
  }
  if (text.limitReached === 'text_bytes') notes.push({ tone: 'warn', text: `Extraction stopped at the 2 MiB text limit${text.lastPagePartial ? ` partway through page ${text.textPages?.[text.textPages.length - 1]}` : ''}.` });
  const lastScanned = scanned[scanned.length - 1] || 0;
  if (pageCount > lastScanned && text.status !== 'failed') notes.push({ text: `Pages ${lastScanned + 1}–${pageCount} were not scanned, so their text is not searchable.` });
  if (text.failedPages?.length) notes.push({ tone: 'warn', text: `Text could not be read on ${text.failedPages.length === 1 ? 'page' : 'pages'} ${pageRanges(text.failedPages)}.` });
  if (info.textRefresh === 'failed') notes.push({ tone: 'warn', text: 'The latest extraction failed; the previous text for this file is still shown.' });
  return notes;
}
