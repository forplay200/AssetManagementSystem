import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SuggestInput, { Highlight } from './SuggestInput';

const items = [{ id: 1, name: 'UAT_door.png' }, { id: 2, name: 'UAT_gate.png' }];

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function Harness({ fetchSuggestions, onSelect = jest.fn(), footer, onSubmit = jest.fn(event => event.preventDefault()) }) {
  const [value, setValue] = useState('');
  return <form onSubmit={onSubmit}>
    <label htmlFor="field">Name</label>
    <SuggestInput id="field" value={value} onChange={setValue} fetchSuggestions={fetchSuggestions} getKey={item => item.id} getLabel={item => item.name}
      renderItem={(item, query) => <Highlight text={item.name} query={query} />} onSelect={onSelect} footer={footer}
      heading="Suggestions from this workspace" emptyText="No matching assets" />
  </form>;
}

test('typing shows suggestions with a heading and the footer action', async () => {
  const fetchSuggestions = jest.fn().mockResolvedValue({ items, hasMore: false });
  const user = userEvent.setup();
  render(<Harness fetchSuggestions={fetchSuggestions} footer={{ label: 'Search with current filters', onActivate: jest.fn() }} />);
  await user.type(screen.getByRole('combobox', { name: 'Name' }), 'u');
  const list = await screen.findByRole('listbox', { name: 'Suggestions from this workspace' });
  expect(list).toBeInTheDocument();
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['UAT_door.png', 'UAT_gate.png', 'Search with current filters']);
  expect(fetchSuggestions).toHaveBeenCalledTimes(1);
  expect(fetchSuggestions).toHaveBeenCalledWith('u', 'u');
  expect(screen.getByRole('status')).toHaveTextContent('2 suggestions');
});

test('arrow keys highlight, Enter chooses and Escape closes', async () => {
  const onSelect = jest.fn();
  const user = userEvent.setup();
  render(<Harness fetchSuggestions={jest.fn().mockResolvedValue({ items, hasMore: false })} onSelect={onSelect} />);
  const input = screen.getByRole('combobox', { name: 'Name' });
  await user.type(input, 'u');
  await screen.findByRole('listbox');
  await user.keyboard('{ArrowDown}{ArrowDown}');
  const second = screen.getByRole('option', { name: 'UAT_gate.png' });
  expect(second).toHaveAttribute('aria-selected', 'true');
  expect(input).toHaveAttribute('aria-activedescendant', second.id);
  await user.keyboard('{Enter}');
  expect(onSelect).toHaveBeenCalledWith(items[1]);
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

  await user.type(input, 'a');
  await screen.findByRole('listbox');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
});

test('Enter without a highlighted suggestion submits the form', async () => {
  const onSelect = jest.fn();
  const onSubmit = jest.fn(event => event.preventDefault());
  const user = userEvent.setup();
  render(<Harness fetchSuggestions={jest.fn().mockResolvedValue({ items, hasMore: false })} onSelect={onSelect} onSubmit={onSubmit} />);
  await user.type(screen.getByRole('combobox', { name: 'Name' }), 'u');
  await screen.findByRole('listbox');
  await user.keyboard('{Enter}');
  expect(onSubmit).toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
});

test('only the latest answer is shown when answers arrive out of order', async () => {
  const first = deferred();
  const second = deferred();
  const fetchSuggestions = jest.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const user = userEvent.setup();
  render(<Harness fetchSuggestions={fetchSuggestions} />);
  const input = screen.getByRole('combobox', { name: 'Name' });
  await user.type(input, 'u');
  await waitFor(() => expect(fetchSuggestions).toHaveBeenCalledTimes(1));
  await user.type(input, 'a');
  await waitFor(() => expect(fetchSuggestions).toHaveBeenCalledTimes(2));
  second.resolve({ items: [{ id: 3, name: 'UAT_new.png' }], hasMore: false });
  expect(await screen.findByRole('option', { name: 'UAT_new.png' })).toBeInTheDocument();
  first.resolve({ items: [{ id: 4, name: 'UAT_old.png' }], hasMore: false });
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(screen.queryByRole('option', { name: 'UAT_old.png' })).not.toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'UAT_new.png' })).toBeInTheDocument();
});

test('a late answer after clearing the field or removing it does not open the list', async () => {
  const pending = deferred();
  const user = userEvent.setup();
  const { unmount } = render(<Harness fetchSuggestions={jest.fn().mockReturnValue(pending.promise)} />);
  const input = screen.getByRole('combobox', { name: 'Name' });
  await user.type(input, 'u');
  await new Promise(resolve => setTimeout(resolve, 260));
  await user.clear(input);
  pending.resolve({ items, hasMore: false });
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  unmount();
});

test('no matches show the empty text without the footer, and a failed lookup shows nothing', async () => {
  const fetchSuggestions = jest.fn().mockResolvedValueOnce({ items: [], hasMore: false }).mockRejectedValueOnce(new Error('offline'));
  const user = userEvent.setup();
  render(<Harness fetchSuggestions={fetchSuggestions} footer={{ label: 'Search with current filters', onActivate: jest.fn() }} />);
  const input = screen.getByRole('combobox', { name: 'Name' });
  await user.type(input, 'z');
  expect(await screen.findByText('No matching assets', { selector: 'li' })).toBeInTheDocument();
  expect(screen.queryByText('Search with current filters')).not.toBeInTheDocument();
  await user.type(input, 'z');
  await waitFor(() => expect(fetchSuggestions).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
});
