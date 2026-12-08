import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VideoSuggestions from './VideoSuggestions';
import { assetService } from '../../services/assetService';
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { team: { id: 8 } } }) }));
jest.mock('../../services/assetService', () => ({ assetService: { getVideoJob: jest.fn(), reviewVideo: jest.fn(), generateAiTags: jest.fn(), getVideoFrame: jest.fn() } }));
const fixture = () => ({ id: 'job', status: 'succeeded', frames: [{ id: 'f0', timeSeconds: 1.2 }], candidates: [{ id: 'c0', name: 'bird', maxScore: 0.3, hitFrameCount: 1, sampleCount: 2, frameIds: ['f0'], decision: 'pending' }] });
beforeEach(() => { jest.clearAllMocks(); assetService.getVideoJob.mockResolvedValue({ job: fixture() }); assetService.getVideoFrame.mockResolvedValue(new Blob(['image'])); URL.createObjectURL = jest.fn(() => 'blob:frame'); URL.revokeObjectURL = jest.fn(); });
test('viewers can read candidates and their evidence without review or regenerate controls', async () => {
  render(<VideoSuggestions assetId="7" sourceFilename="a.mp4" canEdit={false} />);
  expect(await screen.findByText('bird')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Regenerate/ })).not.toBeInTheDocument();
  expect(await screen.findByAltText('Evidence at 1.20 seconds')).toBeInTheDocument();
});
test('accept uses the dedicated review endpoint and updates confirmed tags', async () => {
  const onMetadataChange = jest.fn(), onTagsChange = jest.fn();
  const job = fixture(); job.candidates[0].decision = 'accepted';
  assetService.reviewVideo.mockResolvedValue({ job, metadata: { ai: { videoTags: ['bird'] } }, tags: [{ id: 4, name: 'bird' }] });
  render(<VideoSuggestions assetId="7" sourceFilename="a.mp4" canEdit onMetadataChange={onMetadataChange} onTagsChange={onTagsChange} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Accept bird' }));
  await waitFor(() => expect(assetService.reviewVideo).toHaveBeenCalledWith('7', 'job', [{ candidateId: 'c0', decision: 'accepted' }]));
  expect(onTagsChange).toHaveBeenCalledWith([{ id: 4, name: 'bird' }]);
  expect(onMetadataChange).toHaveBeenCalledWith({ ai: { videoTags: ['bird'] } });
});

test('only suggestions still to review are listed; accepted and rejected ones disappear', async () => {
  const job = fixture();
  job.candidates.push({ id: 'c1', name: 'forest', maxScore: 0.28, hitFrameCount: 2, sampleCount: 2, frameIds: ['f0'], decision: 'accepted', finalText: 'forest', tagLinked: true }, { id: 'c2', name: 'car', maxScore: 0.22, hitFrameCount: 1, sampleCount: 2, frameIds: ['f0'], decision: 'rejected' });
  assetService.getVideoJob.mockResolvedValue({ job });
  render(<VideoSuggestions assetId="7" sourceFilename="a.mp4" canEdit onMetadataChange={jest.fn()} onTagsChange={jest.fn()} />);
  expect(await screen.findByText('1 to review')).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Suggestions to review' })).toHaveTextContent('bird');
  expect(screen.queryByText('forest')).not.toBeInTheDocument();
  expect(screen.queryByText('car')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Undo/ })).not.toBeInTheDocument();
  expect(screen.getByText('Seen in 1 of 2 sampled frames')).toBeInTheDocument();
});

test('accept all sends every pending suggestion in one review', async () => {
  const job = fixture();
  job.candidates.push({ id: 'c1', name: 'forest', maxScore: 0.28, hitFrameCount: 2, sampleCount: 2, frameIds: ['f0'], decision: 'pending' });
  assetService.getVideoJob.mockResolvedValue({ job });
  const done = fixture(); done.candidates = job.candidates.map(c => ({ ...c, decision: 'accepted', finalText: c.name, tagLinked: true }));
  assetService.reviewVideo.mockResolvedValue({ job: done, metadata: { ai: { videoTags: ['bird', 'forest'] } }, tags: [{ id: 1, name: 'bird' }, { id: 2, name: 'forest' }] });
  const onTagsChange = jest.fn();
  render(<VideoSuggestions assetId="7" sourceFilename="a.mp4" canEdit onMetadataChange={jest.fn()} onTagsChange={onTagsChange} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Accept all (2)' }));
  await waitFor(() => expect(assetService.reviewVideo).toHaveBeenCalledWith('7', 'job', [{ candidateId: 'c0', decision: 'accepted' }, { candidateId: 'c1', decision: 'accepted' }]));
  expect(onTagsChange).toHaveBeenCalledWith([{ id: 1, name: 'bird' }, { id: 2, name: 'forest' }]);
  expect(await screen.findByText('All suggestions reviewed. Accepted ones are listed under Repository tags.')).toBeInTheDocument();
});

test('without an editing session the panel says how to start reviewing', async () => {
  render(<VideoSuggestions assetId="7" sourceFilename="a.mp4" canEdit={false} editHint="Start editing above to review these suggestions." />);
  expect(await screen.findByText('Start editing above to review these suggestions.')).toBeInTheDocument();
});
