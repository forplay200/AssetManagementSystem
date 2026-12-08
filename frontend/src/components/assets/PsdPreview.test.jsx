import { fireEvent, render, screen } from '@testing-library/react';
import PsdPreview from './PsdPreview';
import { assetService } from '../../services/assetService';

jest.mock('../../services/assetService', () => ({ assetService: { getPreview: jest.fn(), getVersionPreview: jest.fn(), getPsdLayers: jest.fn() } }));

test('a historical PSD without a composite does not request original bytes and loads layers only after expansion', async () => {
  const technical = { preview: { status: 'unavailable' }, layerCount: 1, groupCount: 0 };
  assetService.getPsdLayers.mockResolvedValue({ layers: [{ id: '0', name: '<script>Layer</script>', kind: 'pixel', depth: 0, visible: false }] });
  render(<PsdPreview assetId={1} versionId={2} contentVersionId="v2" technical={technical} />);
  expect(screen.getByText(/has no saved composite preview/)).toBeInTheDocument();
  expect(assetService.getVersionPreview).not.toHaveBeenCalled();
  expect(assetService.getPsdLayers).not.toHaveBeenCalled();
  const details = screen.getByText(/Layers ·/).closest('details');
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(await screen.findByText('<script>Layer</script>')).toBeInTheDocument();
  expect(screen.getByText('Hidden')).toBeInTheDocument();
  expect(assetService.getPsdLayers).toHaveBeenCalledWith(1, expect.objectContaining({ versionId: 2, contentVersionId: 'v2' }));
});
