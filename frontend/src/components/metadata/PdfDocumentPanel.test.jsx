import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PdfDocumentPanel from './PdfDocumentPanel';
import { assetService } from '../../services/assetService';
import { pageRanges, textCoverage } from '../../utils/pdfAssets';

jest.mock('../../services/assetService', () => ({ assetService: { getDocumentPages: jest.fn() } }));

const pdf = { pageCount: 85, contentVersionId: 'cv',
  visual: { status: 'completed', pages: [1, 43, 85], failedPages: [] },
  text: { status: 'partial', scannedPages: [1, 2, 3, 4, 5], textPages: [2, 3, 5], failedPages: [4], limitReached: 'text_bytes', lastPagePartial: true },
  keywords: { status: 'skipped_unsupported_language' } };

test('coverage notes describe scanned, empty, limited and unscanned pages honestly', () => {
  expect(pageRanges([1, 2, 3, 7, 9, 10])).toBe('1–3, 7, 9–10');
  const notes = textCoverage(pdf).map(note => note.text);
  expect(notes).toEqual(expect.arrayContaining(['Text scanned on pages 1–5 of 85.', 'Text found on 3 of 5 scanned pages.',
    'Extraction stopped at the 2 MiB text limit partway through page 5.', 'Pages 6–85 were not scanned, so their text is not searchable.',
    'Text could not be read on page 4.']));
  expect(textCoverage({ pageCount: 2, text: { status: 'empty', scannedPages: [1, 2], textPages: [] } }).map(note => note.text))
    .toContain('No extractable text was found on the scanned pages. Text in images is not read (OCR is not used).');
});

test('shows sampled pages, keyword status and loads extracted text one page at a time', async () => {
  assetService.getDocumentPages.mockResolvedValue({ available: true, page: { pageNumber: 2, text: 'Crystal sword <b>notes</b>', truncated: false, partial: false } });
  const onSelectPage = jest.fn();
  render(<PdfDocumentPanel assetId="7" technical={{ type: 'pdf', pageCount: 85, title: 'Style guide' }} pdf={pdf} onSelectPage={onSelectPage} />);
  expect(screen.getByText('Style guide')).toBeInTheDocument();
  expect(screen.getByText(/English text only/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Show page 43 in the preview' }));
  expect(onSelectPage).toHaveBeenCalledWith(43);
  expect(assetService.getDocumentPages).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: /Extracted text/ }));
  expect(await screen.findByLabelText('Extracted text from page 2')).toHaveTextContent('Crystal sword <b>notes</b>');
  expect(assetService.getDocumentPages).toHaveBeenLastCalledWith('7', expect.objectContaining({ page: 2, versionId: undefined }));
  await userEvent.selectOptions(screen.getByLabelText('Page'), '5');
  await waitFor(() => expect(assetService.getDocumentPages).toHaveBeenLastCalledWith('7', expect.objectContaining({ page: 5 })));
});

test('an unanalysed PDF explains how to start analysis', () => {
  render(<PdfDocumentPanel assetId="7" technical={{ type: 'pdf', pageCount: 2 }} />);
  expect(screen.getByText(/has not been analysed yet/)).toBeInTheDocument();
});

test('find in extracted text lists matching pages and opens the chosen page', async () => {
  assetService.getDocumentPages.mockImplementation(async (_id, options) => options.find
    ? { matches: [{ pageNumber: 5, snippet: '…the crystal sword…', highlight: [5, 13] }], matchedPages: 1 }
    : { page: { pageNumber: options.page, text: `text of page ${options.page}` } });
  const onSelectPage = jest.fn();
  render(<PdfDocumentPanel assetId="7" technical={{ type: 'pdf', pageCount: 85 }} pdf={pdf} onSelectPage={onSelectPage} />);
  await userEvent.type(screen.getByLabelText('Find in extracted text'), 'crystal sword{Enter}');
  expect(await screen.findByText(/found on 1 page/)).toHaveTextContent('Only pages 1–5 were scanned.');
  expect(assetService.getDocumentPages).toHaveBeenCalledWith('7', expect.objectContaining({ find: 'crystal sword' }));
  await userEvent.click(screen.getByRole('button', { name: 'Open page 5' }));
  expect(onSelectPage).toHaveBeenCalledWith(5);
  expect(await screen.findByLabelText('Extracted text from page 5')).toHaveTextContent('text of page 5');
});

test('the PDF document panel can be folded away and remembers it', async () => {
  window.localStorage.clear();
  const user = userEvent.setup();
  const { unmount } = render(<PdfDocumentPanel assetId="5" technical={{ pageCount: 85 }} pdf={pdf} />);
  expect(screen.getByText('Pages')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Collapse PDF document' }));
  expect(screen.getByText('Pages')).not.toBeVisible();
  unmount();
  render(<PdfDocumentPanel assetId="5" technical={{ pageCount: 85 }} pdf={pdf} />);
  expect(screen.getByRole('button', { name: 'Expand PDF document' })).toHaveAttribute('aria-expanded', 'false');
  window.localStorage.clear();
});

