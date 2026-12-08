import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NamingSuggestion from './NamingSuggestion';

const names = { normal: '3D_NORMAL_crate.png', mask: '3D_MASK_crate.png', roughness: '3D_ROUGH_crate.png', ui: 'UI_crate.png' };
beforeEach(() => window.localStorage.clear());

test('a clear suggestion can be applied or edited, and says where it came from', async () => {
  const user = userEvent.setup();
  const onApply = jest.fn();
  const onEdit = jest.fn();
  render(<NamingSuggestion assetId={7} suggestion={{ usage: 'normal', confidence: 0.9, source: 'image', names, alternatives: [], sourceFilename: 'a.png' }} onApply={onApply} onEdit={onEdit} />);
  expect(screen.getByText('3D_NORMAL_crate.png')).toBeInTheDocument();
  expect(screen.getByText(/from the image, 90% sure/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  expect(onApply).toHaveBeenCalledWith('3D_NORMAL_crate.png');
  await user.click(screen.getByRole('button', { name: 'Edit…' }));
  expect(onEdit).toHaveBeenCalledWith('3D_NORMAL_crate.png');
});

test('when the use is unclear the member chooses it first, with the likely uses listed first', async () => {
  const user = userEvent.setup();
  const onApply = jest.fn();
  render(<NamingSuggestion assetId={7} suggestion={{ usage: null, confidence: 0.4, source: 'image', reason: 'A grayscale map.', names, alternatives: ['mask', 'roughness'], sourceFilename: 'a.png' }} onApply={onApply} onEdit={jest.fn()} />);
  expect(screen.getByText('AI couldn’t tell what this image is used for.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
  expect(screen.getByRole('group', { name: 'Most likely' })).toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox'), 'mask');
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  expect(onApply).toHaveBeenCalledWith('3D_MASK_crate.png');
});

test('a dismissed suggestion stays hidden for that file in this browser', async () => {
  const user = userEvent.setup();
  const suggestion = { usage: 'ui', confidence: 0.9, source: 'filename', names, alternatives: [], sourceFilename: 'a.png' };
  const { unmount } = render(<NamingSuggestion assetId={7} suggestion={suggestion} onApply={jest.fn()} onEdit={jest.fn()} />);
  await user.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('region', { name: 'AI-assisted naming' })).not.toBeInTheDocument();
  unmount();
  render(<NamingSuggestion assetId={7} suggestion={suggestion} onApply={jest.fn()} onEdit={jest.fn()} />);
  expect(screen.queryByRole('region', { name: 'AI-assisted naming' })).not.toBeInTheDocument();
});
