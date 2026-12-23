import { render, screen } from '@testing-library/react';
import AssetMatch from './AssetMatch';

test('document hits show the page and highlight the matched text as plain text', () => {
  render(<AssetMatch asset={{ matchCount: 3, matches: [{ kind: 'document', pageNumber: 4, value: '…the <b>crystal</b> sword…', highlight: [5, 14] }] }} />);
  expect(screen.getByText(/Document p\. 4/)).toBeInTheDocument();
  expect(screen.getByText('<b>crystal</b>', { selector: 'mark' })).toBeInTheDocument();
  expect(screen.queryByText(/.*/, { selector: 'b' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('2 more matches')).toBeInTheDocument();
});

test('cards say when only part of a PDF was searchable', () => {
  const { searchCoverage, pdfPageCount } = require('../../utils/pdfAssets');
  expect(searchCoverage({ documentMatches: { pageCount: 85, scannedPages: 20 } })).toBe('Searched pages 1–20 of 85');
  expect(searchCoverage({ documentMatches: { pageCount: 30, scannedPages: 14, limitReached: 'text_bytes' } })).toBe('Searched text from pages 1–14 of 30 (2 MiB limit)');
  expect(searchCoverage({ documentMatches: { pageCount: 3, scannedPages: 3 } })).toBe('');
  expect(pdfPageCount({ mimetype: 'application/pdf', metadata: { technical: { pageCount: 25 } } })).toBe(25);
  expect(pdfPageCount({ mimetype: 'image/png', metadata: { technical: { pageCount: 25 } } })).toBeNull();
});
