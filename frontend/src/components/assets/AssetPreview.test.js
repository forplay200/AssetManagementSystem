import { fireEvent, render, screen } from '@testing-library/react';
import { assetService } from '../../services/assetService';
import AssetPreview, { previewKind } from './AssetPreview';

test('recognizes new media formats even when the supplied MIME is generic', () => {
  expect(previewKind({ originalname: 'Character.GLB', mimetype: 'application/octet-stream' })).toBe('model');
  expect(previewKind({ originalname: 'Texture.TGA', mimetype: 'application/octet-stream' })).toBe('image');
  expect(previewKind({ originalname: 'Ambience.ogg', mimetype: 'application/ogg' })).toBe('audio');
});

test('classifies every browser-previewable asset group', () => {
  expect(previewKind({ mimetype: 'image/png', originalname: 'hero.png' })).toBe('image');
  expect(previewKind({ mimetype: 'video/webm', originalname: 'scene.webm' })).toBe('video');
  expect(previewKind({ mimetype: 'video/mp4', originalname: 'scene.mp4' })).toBe('video');
  expect(previewKind({ mimetype: 'audio/wav', originalname: 'theme.wav' })).toBe('audio');
  expect(previewKind({ mimetype: 'application/json', originalname: 'config.json' })).toBe('text');
  expect(previewKind({ mimetype: 'application/octet-stream', originalname: 'model.obj' })).toBe('model');
  expect(previewKind({ mimetype: 'text/plain', originalname: 'legacy-model.obj' })).toBe('model');
  expect(previewKind({ mimetype: 'application/octet-stream', originalname: 'model.fbx' })).toBe('model');
});

jest.mock('../../services/assetService', () => ({ assetService: { getPreview: jest.fn() } }));

test('workbook preview switches between visible sheets and preserves cell coordinates', async () => {
  const sheets = [
    { name: 'Skills', columns: [1, 3], rows: [{ number: 4, values: ['Fireball', 30] }] },
    { name: 'Drops', columns: [1], rows: [{ number: 1, values: ['Iron sword'] }], truncated: true },
  ];
  assetService.getPreview.mockResolvedValue({ text: async () => JSON.stringify({ sheets, visibleSheetCount: 2 }) });
  render(<AssetPreview assetId="8" info={{ originalname: 'balance.XLSX' }} />);
  expect(await screen.findByText('Fireball')).toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'C' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Worksheet'), { target: { value: '1' } });
  expect(screen.getByText('Iron sword')).toBeInTheDocument();
  expect(screen.getByText(/Partial preview/)).toBeInTheDocument();
  expect(screen.queryByText('Fireball')).not.toBeInTheDocument();
});

test.each([false, true])('audio playback remains available with download capability=%s', async canDownload => {
  URL.createObjectURL = jest.fn(() => 'blob:audio-preview'); URL.revokeObjectURL = jest.fn();
  assetService.getPreview.mockResolvedValue(new Blob(['audio'], { type: 'audio/wav' }));
  render(<AssetPreview assetId="8" info={{ originalname: 'audio.wav', mimetype: 'audio/wav' }} canDownload={canDownload} />);
  const audio = await screen.findByLabelText('Audio preview');
  expect(audio).toHaveAttribute('controls'); expect(audio).toHaveAttribute('src', 'blob:audio-preview');
  expect(audio.getAttribute('controlslist')).toBe(canDownload ? null : 'nodownload');
});
test('audited audio saving uses the application download action while playback remains available', async () => {
  URL.createObjectURL = jest.fn(() => 'blob:audio-preview'); URL.revokeObjectURL = jest.fn();
  assetService.getPreview.mockResolvedValue(new Blob(['audio'], { type: 'audio/wav' }));
  render(<AssetPreview assetId="8" info={{ originalname: 'audio.wav', mimetype: 'audio/wav' }} canDownload auditDownloads />);
  const audio = await screen.findByLabelText('Audio preview'); expect(audio).toHaveAttribute('controls'); expect(audio).toHaveAttribute('controlslist', 'nodownload');
});

test('routes PDFs to the PDF viewer, never to text decoding', () => {
  expect(previewKind({ originalname: 'Guide.PDF', mimetype: 'application/octet-stream' })).toBe('pdf');
  expect(previewKind({ originalname: 'notes', mimetype: 'application/pdf' })).toBe('pdf');
  expect(previewKind({ originalname: 'notes.txt', mimetype: 'text/plain' })).toBe('text');
});

test('routes WebP, TIFF, M4A and MOV assets to the matching preview', () => {
  expect(previewKind({ originalname: 'Concept.webp', mimetype: 'application/octet-stream' })).toBe('image');
  expect(previewKind({ originalname: 'Height.TIF', mimetype: 'image/tiff' })).toBe('image');
  expect(previewKind({ originalname: 'Voice.m4a', mimetype: 'application/octet-stream' })).toBe('audio');
  expect(previewKind({ originalname: 'Cutscene.mov', mimetype: 'video/quicktime' })).toBe('video');
});
