import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FontPreview from './FontPreview';
import { assetService } from '../../services/assetService';

jest.mock('../../services/assetService', () => ({ assetService: { getPreview: jest.fn(), getVersionPreview: jest.fn() } }));

let fonts, load, originalFonts, originalFontFace;
const blob = { size: 4, arrayBuffer: async () => new ArrayBuffer(4) };
beforeEach(() => {
  fonts = { add: jest.fn(), delete: jest.fn() };
  load = jest.fn(async () => {});
  originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  originalFontFace = global.FontFace;
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  global.FontFace = jest.fn((family) => ({ family, load }));
  assetService.getPreview.mockReset().mockResolvedValue(blob);
  assetService.getVersionPreview.mockReset().mockResolvedValue(blob);
});
afterEach(() => {
  if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
  else delete document.fonts;
  global.FontFace = originalFontFace;
});

test('preview uses a version-specific family, checks glyph coverage, and releases both FontFaces', async () => {
  const user = userEvent.setup();
  const technical = { unicodeRanges: [[65, 66], [233, 233]] };
  const { rerender, unmount } = render(<FontPreview key="current" assetId="4" technical={technical} />);
  await screen.findByLabelText('Rendered font sample');
  await user.clear(screen.getByRole('textbox', { name: 'Sample text' }));
  await user.type(screen.getByRole('textbox', { name: 'Sample text' }), 'ABé 中中');
  expect(screen.getByText(/1 character is missing.*U\+4E2D/)).toBeInTheDocument();
  const first = fonts.add.mock.calls[0][0];
  rerender(<FontPreview key="history" assetId="4" versionId={7} technical={technical} />);
  await screen.findByLabelText('Rendered font sample');
  const second = fonts.add.mock.calls[1][0];
  expect(second.family).not.toBe(first.family);
  expect(fonts.delete).toHaveBeenCalledWith(first);
  expect(assetService.getVersionPreview).toHaveBeenCalledWith('4', 7, expect.any(AbortSignal));
  unmount();
  expect(fonts.delete).toHaveBeenCalledWith(second);
});

test('a browser font load failure does not render the sample in a fallback font', async () => {
  load.mockRejectedValue(new Error('bad font'));
  render(<FontPreview assetId="4" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('could not load the uploaded font');
  expect(screen.queryByLabelText('Rendered font sample')).not.toBeInTheDocument();
  expect(fonts.add).not.toHaveBeenCalled();
});

test('a font that finishes loading after unmount is never added', async () => {
  let complete;
  load.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  const { unmount } = render(<FontPreview assetId="4" />);
  await waitFor(() => expect(load).toHaveBeenCalled());
  unmount();
  complete();
  await Promise.resolve();
  expect(fonts.add).not.toHaveBeenCalled();
  expect(assetService.getPreview.mock.calls[0][1].aborted).toBe(true);
});
