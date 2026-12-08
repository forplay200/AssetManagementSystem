import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MetadataPanel from './MetadataPanel';
import { assetService } from '../../services/assetService';

jest.mock('../../services/assetService', () => ({ assetService: { updateMetadata: jest.fn(), getMetadata: jest.fn(), addTag: jest.fn(), updateAiSuggestion: jest.fn() } }));
beforeEach(() => jest.clearAllMocks());

test('a denied save preserves the draft when refreshed permissions remove editing access', async () => {
  const user = userEvent.setup();
  const props = { assetId: '8', metadata: { description: 'Original' }, repositoryTags: [], onMetadataChange: jest.fn(), onTagsChange: jest.fn() };
  assetService.updateMetadata.mockRejectedValue({ response: { status: 403, data: { message: 'Only the uploader or a workspace owner can modify this asset.' } } });
  const view = render(<MetadataPanel {...props} canEdit />);
  await user.click(screen.getByRole('button', { name: 'Edit metadata' }));
  await user.clear(screen.getByLabelText(/Description/));
  await user.type(screen.getByLabelText(/Description/), 'Kept draft');
  await user.click(screen.getByRole('button', { name: 'Save metadata' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Only the uploader');
  view.rerender(<MetadataPanel {...props} canEdit={false} />);
  expect(screen.getByLabelText(/Description/)).toHaveValue('Kept draft');
  expect(screen.getByRole('button', { name: 'Save metadata' })).toBeDisabled();
  expect(props.onMetadataChange).not.toHaveBeenCalled();
});

test('displays generated YAMNet audio tags without changing existing AI fields', () => {
  render(
    <MetadataPanel
      assetId="8"
      metadata={{ ai: { type: 'audio', transcript: 'Hello team', keywords: ['interface'], summary: 'A spoken update', audioTags: ['speech', 'music'] } }}
      repositoryTags={[]}
      canEdit
      onMetadataChange={() => {}}
      onTagsChange={() => {}}
    />,
  );

  expect(screen.getByText('Generated audio tags')).toBeInTheDocument();
  expect(screen.getByText('speech')).toBeInTheDocument();
  expect(screen.getByText('music')).toBeInTheDocument();
  expect(screen.getByText('Hello team')).toBeInTheDocument();
});

test('a viewer sees the pending audio text but not its tag suggestions, and falls back to saved text when it becomes stale', async () => {
  const user = userEvent.setup();
  const props = { assetId: '8', governanceEnabled: true, repositoryTags: [], canEdit: false, canDownload: false,
    metadata: { ai: { transcript: 'Previously saved text' } } };
  const pending = { stale: false, tags: ['speech'], transcript: 'New pending transcript', summary: 'A short summary' };
  const view = render(<MetadataPanel {...props} pendingAiResult={pending} />);
  expect(screen.getByText('A short summary')).toBeInTheDocument();
  expect(screen.queryByText('speech')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('AI tag suggestions')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Read full text' }));
  const reader = screen.getByRole('dialog', { name: 'Audio transcript' });
  expect(within(reader).getByText('New pending transcript')).toBeInTheDocument();
  expect(within(reader).queryByRole('button', { name: 'Download TXT' })).not.toBeInTheDocument();
  await user.click(within(reader).getByRole('button', { name: 'Done' }));
  view.rerender(<MetadataPanel {...props} pendingAiResult={{ ...pending, stale: true }} />);
  expect(screen.getByText('Previously saved text')).toBeInTheDocument();
  expect(screen.queryByText('New pending transcript')).not.toBeInTheDocument();
});

test('a fresh no-speech analysis hides previous text immediately', () => {
  render(<MetadataPanel assetId="8" assetFilename="tone.ogg" repositoryTags={[]}
    metadata={{ ai: { type: 'audio', transcript: 'Previous transcript', summary: 'Previous summary' } }}
    pendingAiResult={{ stale: false, tags: [], audio: { transcriptionStatus: 'skipped_no_speech', keywords: [] } }} />);
  expect(screen.getByText('No reliable speech detected.')).toBeInTheDocument();
  expect(screen.queryByText('Previous transcript')).not.toBeInTheDocument();
  expect(screen.queryByText('Previous summary')).not.toBeInTheDocument();
});

test('removing existing custom fields requires confirmation and preserves other metadata', async () => {
  const user = userEvent.setup();
  const metadata = { description: 'Original', count: 3, enabled: true, nested: { keep: true }, ai: { type: 'audio', transcript: 'Keep original transcript' } };
  const changed = jest.fn();
  assetService.updateMetadata.mockImplementation(async (id, next) => ({ metadata: next }));
  render(<MetadataPanel assetId="8" metadata={metadata} repositoryTags={[]} canEdit onMetadataChange={changed} onTagsChange={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Edit metadata' }));
  expect(screen.getByRole('button', { name: 'Refresh results' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Remove custom field count' }));
  await user.click(screen.getByRole('button', { name: 'Save metadata' }));
  expect(assetService.updateMetadata).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  expect(screen.getAllByRole('textbox', { name: 'Custom field name' })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Save metadata' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save changes' }));
  expect(assetService.updateMetadata).toHaveBeenCalledWith('8', { description: 'Original', enabled: true, nested: { keep: true }, ai: metadata.ai });
  expect(changed).toHaveBeenCalledTimes(1);
});

test('displays extracted 3D geometry and model tags', () => {
  render(
    <MetadataPanel
      assetId="9"
      metadata={{ ai: { type: '3d', vertexCount: 1250, faceCount: 800, modelTags: ['3d model', 'low-poly'], semanticTags: ['car', 'vehicle'] } }}
      repositoryTags={[]}
      canEdit
      onMetadataChange={() => {}}
      onTagsChange={() => {}}
    />,
  );

  expect(screen.getByText('Generated Model Tags')).toBeInTheDocument();
  expect(screen.getByText('low-poly')).toBeInTheDocument();
  expect(screen.getByText('3D Metadata')).toBeInTheDocument();
  expect(screen.getByText('Vertex Count')).toBeInTheDocument();
  expect(screen.getByText('Face Count')).toBeInTheDocument();
  expect(screen.getByText('1,250')).toBeInTheDocument();
  expect(screen.getByText('800')).toBeInTheDocument();
  expect(screen.getByText('CLIP Semantic Tags')).toBeInTheDocument();
  expect(screen.getByText('car')).toBeInTheDocument();
  expect(screen.getByText('vehicle')).toBeInTheDocument();
});

test.each([false, true])('transcript export receives independent download capability (%s)', async canDownload => {
  render(<MetadataPanel assetId="8" metadata={{ ai: { type: 'audio', transcript: 'An accessible transcript.' } }} repositoryTags={[]} canEdit={false} canDownload={canDownload} />);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Read full text' }));
  expect(Boolean(screen.queryByRole('button', { name: 'Download TXT' }))).toBe(canDownload);
  expect(screen.getByRole('button', { name: 'Copy full text' })).toBeEnabled();
});

test('standard fields always show with labels, custom fields are listed separately, and an old category value is kept', async () => {
  const user = userEvent.setup();
  assetService.updateMetadata.mockImplementation(async (id, next) => ({ metadata: next }));
  render(<MetadataPanel assetId="8" metadata={{ category: 'env', License: 'CC0', videoJobId: 'job-1' }} repositoryTags={[]} canEdit onMetadataChange={() => {}} onTagsChange={() => {}} />);
  const panel = screen.getByRole('region', { name: 'Metadata and AI results' });
  expect(within(panel).getByText('Description')).toBeInTheDocument();
  expect(within(panel).getAllByText('Not set')).toHaveLength(2);
  expect(within(panel).getByText('License')).toBeInTheDocument();
  expect(within(panel).queryByText('videoJobId')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit metadata' }));
  const category = screen.getByLabelText(/Category/);
  expect(category).toHaveValue('env');
  expect(within(category).getByRole('option', { name: 'env (previous value)' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Add custom field' }));
  await user.type(screen.getAllByRole('textbox', { name: 'Custom field name' })[1], 'Category');
  await user.type(screen.getAllByRole('textbox', { name: 'Custom field value' })[1], 'Prop');
  await user.click(screen.getByRole('button', { name: 'Save metadata' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('“Category” is a standard field');
  expect(assetService.updateMetadata).not.toHaveBeenCalled();
});

test('metadata and AI enrichment can be folded away, and the choice is remembered', async () => {
  window.localStorage.clear();
  const user = userEvent.setup();
  const { unmount } = render(<MetadataPanel assetId="8" metadata={{ category: 'env' }} repositoryTags={[]} canEdit onMetadataChange={() => {}} onTagsChange={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Collapse metadata' }));
  // eslint-disable-next-line testing-library/no-node-access -- the collapsed body has no accessible role to query
  expect(document.getElementById('asset-metadata-body')).not.toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Collapse AI enrichment' }));
  // eslint-disable-next-line testing-library/no-node-access -- the collapsed body has no accessible role to query
  expect(document.getElementById('asset-ai-body')).not.toBeVisible();
  unmount();
  render(<MetadataPanel assetId="8" metadata={{ category: 'env' }} repositoryTags={[]} canEdit onMetadataChange={() => {}} onTagsChange={() => {}} />);
  expect(screen.getByRole('button', { name: 'Expand metadata' })).toHaveAttribute('aria-expanded', 'false');
  await user.click(screen.getByRole('button', { name: 'Edit metadata' }));
  // eslint-disable-next-line testing-library/no-node-access -- the collapsed body has no accessible role to query
  expect(document.getElementById('asset-metadata-body')).toBeVisible();
  window.localStorage.clear();
});

test('PDF suggestions can all be accepted at once, like video suggestions', async () => {
  const user = userEvent.setup();
  const onTagsChange = jest.fn(); const onRefreshAsset = jest.fn().mockResolvedValue();
  assetService.addTag.mockImplementation(async (_id, tag) => ({ tag: { id: tag.length, name: tag } }));
  const pending = { stale: false, createdAt: 'c1', tags: ['castle', 'map'], pdf: { sources: { castle: { text: true }, map: { visual: { pages: [1] } } } } };
  render(<MetadataPanel assetId="8" assetFilename="guide.pdf" governanceEnabled canEdit repositoryTags={[]} metadata={{}} pendingAiResult={pending} onMetadataChange={() => {}} onTagsChange={onTagsChange} onRefreshAsset={onRefreshAsset} />);
  expect(screen.getByText('2 to review')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Accept all (2)' }));
  expect(assetService.addTag).toHaveBeenCalledWith('8', 'castle', 'c1');
  expect(assetService.addTag).toHaveBeenCalledWith('8', 'map', 'c1');
  expect(onTagsChange).toHaveBeenCalledWith([{ id: 6, name: 'castle' }, { id: 3, name: 'map' }]);
  expect(await screen.findByText('Accepted 2 suggestions as repository tags.')).toBeInTheDocument();
});

test('reject all removes every suggestion without a confirmation', async () => {
  const user = userEvent.setup();
  assetService.updateAiSuggestion.mockResolvedValue({});
  const pending = { stale: false, createdAt: 'c1', tags: ['castle', 'map'] };
  render(<MetadataPanel assetId="8" assetFilename="guide.pdf" governanceEnabled canEdit repositoryTags={[]} metadata={{}} pendingAiResult={pending} onMetadataChange={() => {}} onTagsChange={() => {}} onRefreshAsset={jest.fn().mockResolvedValue()} />);
  await user.click(screen.getByRole('button', { name: 'Reject all' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(assetService.updateAiSuggestion).toHaveBeenCalledWith('8', 'castle', 'c1', null);
  expect(assetService.updateAiSuggestion).toHaveBeenCalledWith('8', 'map', 'c1', null);
  expect(await screen.findByText('Removed 2 suggestions.')).toBeInTheDocument();
});

test('an editor can correct the audio transcript without leaving editing', async () => {
  const user = userEvent.setup();
  const metadata = { ai: { type: 'audio', transcript: 'The dragan wakes up.', keywords: ['dragon'], transcriptionStatus: 'completed' } };
  assetService.updateMetadata.mockResolvedValue({ metadata: { ai: { ...metadata.ai, transcript: 'The dragon wakes up.' } } });
  const onMetadataChange = jest.fn();
  render(<MetadataPanel assetId="8" assetFilename="intro.wav" governanceEnabled canEdit repositoryTags={[]} metadata={metadata} onMetadataChange={onMetadataChange} onTagsChange={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  const box = screen.getByLabelText('Edit audio transcript');
  await user.clear(box);
  await user.type(box, 'The dragon wakes up.');
  await user.click(screen.getByRole('button', { name: 'Save transcript' }));
  expect(assetService.updateMetadata).toHaveBeenCalledWith('8', { ai: { ...metadata.ai, transcript: 'The dragon wakes up.' } }, { keepEditing: true });
  expect(onMetadataChange).toHaveBeenCalledWith({ ai: { ...metadata.ai, transcript: 'The dragon wakes up.' } });
  expect(await screen.findByText('Transcript saved.')).toBeInTheDocument();
});

test('transcript keywords are reviewed as tag suggestions next to detected sounds', () => {
  const pending = { stale: false, createdAt: 'c1', tags: ['speech', 'dragon'], transcript: 'A dragon wakes up.', audio: { transcriptionStatus: 'completed', keywords: ['dragon'] } };
  render(<MetadataPanel assetId="8" assetFilename="intro.wav" governanceEnabled canEdit repositoryTags={[]} metadata={{}} pendingAiResult={pending} onMetadataChange={() => {}} onTagsChange={() => {}} />);
  const suggestions = within(screen.getByLabelText('AI tag suggestions'));
  expect(suggestions.getByText('2 to review')).toBeInTheDocument();
  expect(suggestions.getByText('Transcript keyword')).toBeInTheDocument();
  expect(suggestions.getByText('Sound')).toBeInTheDocument();
  expect(suggestions.getByRole('button', { name: 'Accept dragon as repository tag' })).toBeInTheDocument();
  expect(screen.queryByText(/Transcript keywords ·/)).not.toBeInTheDocument();
});

test('Blender files get the same plain Tagging section as fonts, with no AI controls', () => {
  render(<MetadataPanel assetId="8" assetFilename="drone.blend" metadata={{ technical: { type: 'blend', preview: { status: 'ready' } } }} repositoryTags={[]} onMetadataChange={jest.fn()} onTagsChange={jest.fn()} canEdit />);
  expect(screen.getByRole('heading', { name: 'Tagging' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'AI enrichment' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Refresh results/ })).not.toBeInTheDocument();
  expect(screen.queryByText(/No AI results are available yet/)).not.toBeInTheDocument();
  expect(screen.getByText(/AI suggestions are not available for Blender files/)).toBeInTheDocument();
});

test('someone who cannot change the asset sees why instead of a refresh button and an empty section', () => {
  render(<MetadataPanel assetId="8" assetFilename="hero.png" governanceEnabled repositoryTags={[]} canEdit={false} canRequestEditing={false}
    readOnlyReason="Collaborators can view and comment. Only the uploader or a workspace owner can change assets." metadata={{ ai: { type: 'image', imageTags: ['knight'] } }} />);
  expect(screen.queryByRole('button', { name: /Refresh results/ })).not.toBeInTheDocument();
  expect(screen.getByText(/AI tag suggestions are reviewed by the uploader or a workspace owner/)).toBeInTheDocument();
  expect(screen.getByText('Collaborators can view and comment. Only the uploader or a workspace owner can change assets.')).toBeInTheDocument();
});

test('editing an AI suggestion and pressing Enter accepts the edited text as typed', async () => {
  const user = userEvent.setup();
  assetService.addTag.mockImplementation(async (_id, tag) => ({ tag: { id: 99, name: tag } }));
  const pending = { stale: false, createdAt: 'c2', tags: ['frost', 'beacon'], savedAs: { beacon: 'signal beacon' } };
  render(<MetadataPanel assetId="8" assetFilename="guide.pdf" governanceEnabled canEdit repositoryTags={[]} metadata={{}} pendingAiResult={pending} onMetadataChange={() => {}} onTagsChange={jest.fn()} onRefreshAsset={jest.fn().mockResolvedValue()} />);
  expect(screen.getByText('Saved as “signal beacon”')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit frost' }));
  const field = screen.getByRole('textbox', { name: 'Edit frost' });
  await user.clear(field);
  await user.type(field, 'frostline{Enter}');
  expect(assetService.addTag).toHaveBeenCalledWith('8', 'frostline', 'c2', { suggestion: 'frost', asTyped: true });
});

