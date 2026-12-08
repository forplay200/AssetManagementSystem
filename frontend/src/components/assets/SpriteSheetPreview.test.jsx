import { render, screen } from '@testing-library/react';
import SpriteSheetPreview from './SpriteSheetPreview';
import { assetService } from '../../services/assetService';
jest.mock('../../services/assetService', () => ({ assetService: { getPreview: jest.fn(), getVersionPreview: jest.fn() } }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { username: 'CaraQA' } }) }));
beforeEach(() => {
  jest.clearAllMocks(); URL.createObjectURL = jest.fn(() => 'blob:x'); URL.revokeObjectURL = jest.fn();
  Object.defineProperty(window.Image.prototype, 'naturalWidth', { configurable: true, get: () => 1280 });
  Object.defineProperty(window.Image.prototype, 'naturalHeight', { configurable: true, get: () => 128 });
  window.Image.prototype.decode = () => Promise.resolve();
});
afterEach(() => {
  jest.restoreAllMocks();
  delete window.Image.prototype.naturalWidth; delete window.Image.prototype.naturalHeight; delete window.Image.prototype.decode;
});
test('a uniformly reduced sheet still animates with the grid scaled to match', async () => {
  assetService.getPreview.mockResolvedValue(new Blob(['x']));
  render(<SpriteSheetPreview assetId="7" config={{ width: 2560, height: 256, frameWidth: 256, frameHeight: 256, frameCount: 10, startFrame: 0, fps: 10, loop: true }} />);
  expect(await screen.findByText('Reduced preview · download access shows the full size')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Animation' })).not.toBeDisabled();
  expect(screen.queryByText(/does not match this PNG/)).not.toBeInTheDocument();
});

test('a protected sprite sheet shows the viewer label over the animation', async () => {
  const blob = new Blob(['x']); blob.previewWatermark = 'overlay';
  assetService.getPreview.mockResolvedValue(blob);
  render(<SpriteSheetPreview assetId="7" config={{ width: 2560, height: 256, frameWidth: 256, frameHeight: 256, frameCount: 10, startFrame: 0, fps: 10, loop: true }} />);
  expect(await screen.findByText('Aether Preview · CaraQA')).toBeInTheDocument();
});
