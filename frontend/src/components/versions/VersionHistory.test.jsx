import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VersionHistory from './VersionHistory';
import { assetService } from '../../services/assetService';

jest.mock('../assets/ThreeModelPreview', () => () => <div>Historical model preview</div>);
jest.mock('../assets/VideoPreview', () => props => <div>Historical video {props.versionId}</div>);

jest.mock('../../services/assetService', () => ({ assetService: { getVersions: jest.fn(), getVersionPreview: jest.fn(), uploadVersion: jest.fn(), downloadVersion: jest.fn(), updateVersionNote: jest.fn(), restoreVersion: jest.fn() } }));

beforeEach(() => {
  jest.clearAllMocks();
  assetService.getVersions.mockResolvedValue([]);
  assetService.uploadVersion.mockResolvedValue({ version: { id: 1, versionNumber: 1 }, asset: { id: 8 } });
});

test('replacement review preserves selection on cancel and sends only after confirmation', async () => {
  const user = userEvent.setup();
  const changed = jest.fn();
  render(<VersionHistory assetId="8" assetName="original.txt" assetInfo={{ filename: 'stored.txt' }} canCreate onCurrentVersionChanged={changed} />);
  await user.click(screen.getByRole('button', { name: 'Upload new version' }));
  const file = new File(['Replacement contents'], 'replacement.txt', { type: 'text/plain' });
  await user.upload(screen.getByLabelText('Replacement file'), file);
  await user.type(screen.getByLabelText('Version note (optional)'), 'Updated dialogue');
  await user.click(screen.getByRole('button', { name: 'Save version' }));
  expect(screen.getByRole('dialog', { name: 'Replace the current asset file?' })).toBeInTheDocument();
  expect(assetService.uploadVersion).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByLabelText('Replacement file').files[0]).toBe(file);
  expect(screen.getByLabelText('Version note (optional)')).toHaveValue('Updated dialogue');
  await user.click(screen.getByRole('button', { name: 'Save version' }));
  await user.click(screen.getByRole('button', { name: 'Save new version' }));
  expect(assetService.uploadVersion).toHaveBeenCalledTimes(1);
  expect(assetService.uploadVersion).toHaveBeenCalledWith('8', file, 'Updated dialogue', expect.any(Function), expect.objectContaining({ reuseSource: false, expectedFilename: 'stored.txt' }));
  expect(changed).toHaveBeenCalledWith({ id: 8 });
});

test('uploads a new version under governance without a source selection or note', async () => {
  const user = userEvent.setup();
  assetService.uploadVersion.mockResolvedValue({ version: { id: 1, versionNumber: 1 }, asset: { id: 8 },
    processing: { status: 'not-queued', message: 'AI analysis is unavailable. You can still add tags manually.' } });
  render(<VersionHistory assetId="8" assetName="original.txt" assetInfo={{ governanceEnabled: true, filename: 'stored.txt' }} canCreate />);
  await user.click(screen.getByRole('button', { name: 'Upload new version' }));
  expect(screen.queryByText('This file was edited from')).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  const file = new File(['New content'], 'replacement.txt', { type: 'text/plain' });
  await user.upload(screen.getByLabelText('Replacement file'), file);
  await user.click(screen.getByRole('button', { name: 'Save version' }));
  const confirmation = screen.getByRole('dialog', { name: 'Replace the current asset file?' });
  expect(within(confirmation).queryByText(/Version note/)).not.toBeInTheDocument();
  await user.click(within(confirmation).getByRole('button', { name: 'Save new version' }));
  expect(await screen.findByText(/The new version was saved/)).toHaveTextContent('AI analysis is unavailable. You can still add tags manually.');
  expect(assetService.uploadVersion).toHaveBeenCalledWith('8', file, '', expect.any(Function), expect.objectContaining({ expectedFilename: 'stored.txt' }));
  expect(screen.queryByText('No change note provided.')).not.toBeInTheDocument();
});

test('closing the version form asks before discarding its note, and there is no snapshot button', async () => {
  const user = userEvent.setup();
  render(<VersionHistory assetId="8" assetName="original.txt" canCreate />);
  expect(screen.queryByRole('button', { name: 'Preserve snapshot' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Upload new version' }));
  await user.type(screen.getByLabelText(/Version note/), 'Keep this note');
  await user.click(screen.getByRole('button', { name: 'Upload new version' }));
  await user.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByLabelText(/Version note/)).toHaveValue('Keep this note');
});

test.each([false, true])('history download is independent from version creation (%s)', async canDownload => {
  assetService.getVersions.mockResolvedValue([{ id: 4, versionNumber: 1, originalName: 'legacy.obj', createdBy: 9 }, { id: 5, versionNumber: 2, originalName: 'note.txt', createdBy: 9 }]);
  render(<VersionHistory assetId="8" assetName="model.obj" canCreate={false} canDownload={canDownload} />);
  await screen.findByText('legacy.obj');
  expect(screen.queryAllByRole('button', { name: 'Download', exact: true })).toHaveLength(canDownload ? 2 : 0);
  expect(screen.queryByRole('button', { name: 'Upload new version' })).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Preview', exact: true })).toHaveLength(2);
  await userEvent.setup().click(within(screen.getAllByRole('article').find(article => article.textContent.includes('legacy.obj'))).getByRole('button', { name: 'Preview', exact: true }));
  expect(await screen.findByText('Historical model preview')).toBeInTheDocument();
  expect(assetService.downloadVersion).not.toHaveBeenCalled();
});
test('collaborator can preview a WebM history entry without a download action', async () => {
  assetService.getVersions.mockResolvedValue([{ id: 17, versionNumber: 1, originalName: 'scene.webm', mimeType: 'video/webm', fileName: 'immutable.webm', metadata: { media: { type: 'video', container: 'webm', durationSeconds: 180 } } }]);
  render(<VersionHistory assetId="8" assetInfo={{}} canCreate={false} canDownload={false} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Preview', exact: true }));
  expect(await screen.findByText('Historical video 17')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Download', exact: true })).not.toBeInTheDocument();
});
test('a viewing-only member can open and close the protected image for a historical snapshot', async () => {
  const user = userEvent.setup();
  const image = new Blob(['snapshot'], { type: 'image/png' });
  const createUrl = jest.fn(() => 'blob:historical-preview');
  const revokeUrl = jest.fn();
  const originalCreateUrl = URL.createObjectURL;
  const originalRevokeUrl = URL.revokeObjectURL;
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = revokeUrl;
  assetService.getVersionPreview.mockResolvedValue(image);
  assetService.getVersions.mockResolvedValue([{ id: 17, versionNumber: 1, originalName: 'past.png', mimeType: 'image/png' }]);
  try {
    render(<VersionHistory assetId="8" assetName="current.png" assetInfo={{}} />);
    await user.click(await screen.findByRole('button', { name: 'Preview', exact: true }));
    expect(await screen.findByRole('img', { name: 'Preview of past.png' })).toHaveAttribute('src', 'blob:historical-preview');
    expect(assetService.getVersionPreview).toHaveBeenCalledWith('8', 17, expect.any(AbortSignal));
    expect(createUrl).toHaveBeenCalledWith(image);
    expect(screen.queryByRole('button', { name: 'Download', exact: true })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide preview' }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(revokeUrl).toHaveBeenCalledWith('blob:historical-preview');
  } finally {
    URL.createObjectURL = originalCreateUrl;
    URL.revokeObjectURL = originalRevokeUrl;
  }
});
test('numbers the file in use after its history and shows who replaced each earlier version', async () => {
  const submittedAt = new Date(2026, 10, 9, 10, 30, 45).toISOString();
  const createdAt = new Date(2026, 10, 9, 10, 30, 46).toISOString();
  assetService.getVersions.mockResolvedValue([
    { id: 16, versionNumber: 1, originalName: 'older.png' },
    { id: 17, versionNumber: 2, originalName: 'past.png', submittedByName: 'maya', createdByName: 'alex', submittedAt, createdAt, milestone: 'Build 1.0' }
  ]);
  render(<VersionHistory assetId="8" assetName="current.png" assetInfo={{ fileSubmittedByName: 'jo', versionMilestone: 'Build 1.2' }} />);
  expect(screen.getByRole('heading', { name: /Current file In use/ })).toBeInTheDocument();
  expect(screen.getByText('jo')).toBeInTheDocument();
  const [latest, older] = await screen.findAllByRole('article');
  expect(screen.getByText('v3')).toBeInTheDocument();
  expect(screen.getByText('Build 1.2')).toBeInTheDocument();
  expect(within(latest).getByText('v2')).toBeInTheDocument();
  expect(within(latest).getByText('Build 1.0')).toBeInTheDocument();
  expect(within(older).getByText('v1')).toBeInTheDocument();
  expect(screen.queryByText('Most recent snapshot')).not.toBeInTheDocument();
  expect(within(latest).getByText('File submitted by', { exact: false })).toHaveTextContent('File submitted by maya');
  expect(within(latest).getByText('Replaced by', { exact: false })).toHaveTextContent('Replaced by alex');
  expect(within(latest).getByText(/10:30:45 AM/)).toHaveAttribute('datetime', submittedAt);
  expect(within(latest).getByText(/10:30:46 AM/)).toHaveAttribute('datetime', createdAt);
});

test('a note and milestone are added to the current file without copying it', async () => {
  const user = userEvent.setup();
  assetService.updateVersionNote.mockResolvedValue({ versionNote: 'Final colours', versionMilestone: 'Approved', version: null });
  render(<VersionHistory assetId="8" assetName="coin.png" assetInfo={{ filename: 'stored.png' }} canCreate />);
  await user.click(await screen.findByRole('button', { name: /Add note or milestone/ }));
  await user.type(screen.getByLabelText('Milestone (optional)'), 'Approved');
  await user.type(screen.getByLabelText('Version note (optional)'), 'Final colours');
  await user.click(screen.getByRole('button', { name: 'Save note' }));
  expect(assetService.updateVersionNote).toHaveBeenCalledWith('8', 'current', { note: 'Final colours', milestone: 'Approved' });
  expect(await screen.findByText('Approved')).toBeInTheDocument();
  expect(screen.getByText('Final colours')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Edit note/ })).toBeInTheDocument();
});

test('restoring an earlier version asks first, keeps the current file, and refreshes the asset', async () => {
  const user = userEvent.setup();
  const changed = jest.fn();
  assetService.getVersions.mockResolvedValue([{ id: 4, versionNumber: 1, originalName: 'old.png', milestone: 'Build 1.0' }]);
  assetService.restoreVersion.mockResolvedValue({ version: { id: 5, versionNumber: 2, originalName: 'current.png' }, asset: { id: 8 } });
  render(<VersionHistory assetId="8" assetName="current.png" assetInfo={{ filename: 'stored.png' }} canCreate onCurrentVersionChanged={changed} />);
  expect(await screen.findByText('Build 1.0')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Restore/ }));
  expect(screen.getByText('Restore v1 as the current file?')).toBeInTheDocument();
  expect(assetService.restoreVersion).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Restore v1' }));
  expect(assetService.restoreVersion).toHaveBeenCalledWith('8', 4);
  expect(await screen.findByText(/v1 is now the current file/)).toHaveTextContent('The previous file was kept as v2.');
  expect(changed).toHaveBeenCalledWith({ id: 8 });
});
test('version replacement accepts a 100 MiB WebM and rejects a larger file before submission', async () => {
  render(<VersionHistory assetId="8" assetName="scene.mp4" canCreate />);
  const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Upload new version' }));
  const input = screen.getByLabelText('Replacement file'); expect(input.accept).toContain('.webm');
  const edge = new File(['virtual-size fixture'], 'edge.webm'); Object.defineProperty(edge, 'size', { value: 100 * 1048576 });
  await user.upload(input, edge); expect(input.files[0]).toBe(edge);
  expect(screen.getByRole('button', { name: 'Save version' })).toBeEnabled();
  const over = new File(['virtual-size fixture'], 'over.webm'); Object.defineProperty(over, 'size', { value: 100 * 1048576 + 1 });
  await user.upload(input, over); expect(screen.getByText(/Video files allow up to 100 MiB/)).toBeInTheDocument();
  expect(assetService.uploadVersion).not.toHaveBeenCalled();
});
