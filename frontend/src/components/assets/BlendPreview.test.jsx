import { render, screen } from '@testing-library/react';
import AssetPreview, { previewKind } from './AssetPreview';
import { assetService } from '../../services/assetService';
jest.mock('../../services/assetService', () => ({ assetService: { getPreview: jest.fn(), getVersionPreview: jest.fn() } }));

const info = { originalname: 'castle.blend', mimetype: 'application/x-blender', size: 1024, filename: 'a.blend' };

test('a .blend file previews as its saved thumbnail and explains there is no 3D preview', async () => {
  global.URL.createObjectURL = jest.fn(() => 'blob:thumbnail');
  global.URL.revokeObjectURL = jest.fn();
  assetService.getPreview.mockResolvedValue(new Blob(['png']));
  render(<AssetPreview assetId={5} info={{ ...info, technical: { type: 'blend', blenderVersion: '4.2', preview: { status: 'ready' } } }} />);
  expect(await screen.findByRole('img', { name: 'Thumbnail saved in castle.blend' })).toHaveAttribute('src', 'blob:thumbnail');
  expect(screen.getByText('Blender source file · saved in Blender 4.2')).toBeInTheDocument();
  expect(screen.getByText(/A 3D preview isn’t available/)).toBeInTheDocument();
  expect(previewKind(info)).toBe('blend');
});

test('a .blend file without a saved thumbnail is not requested and explains how to get one', () => {
  render(<AssetPreview assetId={5} info={{ ...info, technical: { type: 'blend', preview: { status: 'missing' } } }} />);
  expect(screen.getByText(/This file has no saved thumbnail/)).toBeInTheDocument();
  expect(assetService.getPreview).not.toHaveBeenCalled();
});
