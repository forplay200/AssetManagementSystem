import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PdfPreview from './PdfPreview';
import { openPdf } from '../../utils/pdfjs';

jest.mock('../../utils/pdfjs', () => ({ openPdf: jest.fn(), AnnotationMode: { DISABLE: 0 } }));

function fakeDocument(numPages = 3) {
  const render = jest.fn(() => ({ promise: Promise.resolve(), cancel: jest.fn() }));
  const getPage = jest.fn(async () => ({ getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }), render, cleanup: jest.fn() }));
  return { numPages, getPage, render, destroy: jest.fn() };
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 632 });
});

test('renders one page at a time with annotations disabled and keeps navigation in range', async () => {
  const pdf = fakeDocument(3);
  const destroy = jest.fn();
  openPdf.mockReturnValue({ promise: Promise.resolve(pdf), destroy });
  const onPageChange = jest.fn();
  const blob = new Blob(['%PDF-1.4']);
  blob.arrayBuffer = async () => new ArrayBuffer(8);
  const view = render(<PdfPreview blob={blob} name="Guide" page={2} onPageChange={onPageChange} />);
  expect(await screen.findByText('of 3')).toBeInTheDocument();
  await waitFor(() => expect(pdf.getPage).toHaveBeenLastCalledWith(2));
  expect(pdf.render).toHaveBeenLastCalledWith(expect.objectContaining({ annotationMode: 0, canvas: expect.any(HTMLCanvasElement) }));
  await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await waitFor(() => expect(pdf.getPage).toHaveBeenLastCalledWith(3));
  expect(onPageChange).toHaveBeenLastCalledWith(3);
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await userEvent.clear(screen.getByLabelText('Page number'));
  await userEvent.type(screen.getByLabelText('Page number'), '99{Enter}');
  expect(screen.getByLabelText('Page number')).toHaveValue('3');
  await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  expect(screen.getByText('125%')).toBeInTheDocument();
  view.unmount();
  expect(destroy).toHaveBeenCalled();
});

test('shows a clear error for unreadable PDFs', async () => {
  openPdf.mockReturnValue({ promise: Promise.reject(Object.assign(new Error('bad'), { name: 'InvalidPDFException' })), destroy: jest.fn() });
  const blob = new Blob(['x']);
  blob.arrayBuffer = async () => new ArrayBuffer(1);
  render(<PdfPreview blob={blob} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('This PDF could not be displayed.');
});

test('switches between whole-page and page-width fitting and supports arrow keys', async () => {
  const pdf = fakeDocument(4);
  openPdf.mockReturnValue({ promise: Promise.resolve(pdf), destroy: jest.fn() });
  const blob = new Blob(['%PDF-1.4']);
  blob.arrayBuffer = async () => new ArrayBuffer(8);
  render(<PdfPreview blob={blob} compact />);
  expect(await screen.findByText('of 4')).toBeInTheDocument();
  await waitFor(() => expect(pdf.render).toHaveBeenCalled());
  const pageScale = pdf.render.mock.calls.at(-1)[0].viewport.width;
  await userEvent.click(screen.getByRole('button', { name: 'Fit page width' }));
  await waitFor(() => expect(pdf.render.mock.calls.at(-1)[0].viewport.width).toBeGreaterThan(pageScale));
  expect(screen.getByRole('button', { name: 'Show whole page' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Use larger viewer' }));
  expect(screen.getByRole('button', { name: 'Use smaller viewer' })).toHaveAttribute('aria-pressed', 'true');
  const frame = screen.getByLabelText(/Use the arrow keys/);
  frame.focus();
  await userEvent.keyboard('{ArrowRight}');
  await waitFor(() => expect(pdf.getPage).toHaveBeenLastCalledWith(2));
  await userEvent.keyboard('{End}');
  await waitFor(() => expect(pdf.getPage).toHaveBeenLastCalledWith(4));
});
