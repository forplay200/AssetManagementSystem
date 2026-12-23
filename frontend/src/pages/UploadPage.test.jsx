import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import UploadPage from './UploadPage';
jest.mock('../services/folderService', () => ({ folderService: { list: jest.fn(), create: jest.fn(), rename: jest.fn(), remove: jest.fn() } }));
jest.mock('../context/UnsavedChangesContext', () => ({ useUnsavedChanges: () => jest.fn() }));
jest.mock('../services/assetService', () => ({ assetService: { folderNames: jest.fn().mockResolvedValue({ folders: [] }), } }));
test('new upload accepts exactly 100 MiB WebM while preserving the non-video 50 MiB bound', async () => {
  render(<MemoryRouter><UploadPage /></MemoryRouter>);
  const input = screen.getByLabelText('Asset file');
  expect(input.accept).toContain('.webm');
  const user = userEvent.setup();
  const edge = new File(['virtual-size fixture'], 'edge.webm'); Object.defineProperty(edge, 'size', { value: 100 * 1048576 });
  await user.upload(input, edge); expect(screen.getByText('edge.webm')).toBeInTheDocument();
  for (const [name, size] of [['over.webm', 100 * 1048576 + 1], ['large.txt', 50 * 1048576 + 1]]) {
    const file = new File(['virtual-size fixture'], name); Object.defineProperty(file, 'size', { value: size });
    await user.upload(input, file);
    expect(screen.getByText(/Video files allow up to 100 MiB/)).toBeInTheDocument();
  }
  expect(screen.getByText('edge.webm')).toBeInTheDocument();
});

test('unsupported files explain the supported types next to the drop zone', async () => {
  render(<MemoryRouter><UploadPage /></MemoryRouter>);
  const user = userEvent.setup({ applyAccept: false });
  await user.upload(screen.getByLabelText('Asset file'), new File(['x'], 'tool.exe'));
  expect(screen.getByRole('alert')).toHaveTextContent('.exe files are not supported. Supported types: Images');
  expect(screen.queryByText('tool.exe')).not.toBeInTheDocument();
});

test('files dropped anywhere on the page are picked up instead of opening in the browser', () => {
  render(<MemoryRouter><UploadPage /></MemoryRouter>);
  const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
  const event = createEvent.drop(document.body, { dataTransfer: { files: [file], types: ['Files'] } });
  fireEvent(document.body, event);
  expect(event.defaultPrevented).toBe(true);
  expect(screen.getByText('notes.txt')).toBeInTheDocument();
});

test('the upload button explains why it is unavailable and the guide opens the matching format', async () => {
  render(<MemoryRouter><UploadPage /></MemoryRouter>);
  expect(screen.getByRole('button', { name: /Upload asset/ })).toBeDisabled();
  expect(screen.getByText('Choose a file to upload.')).toBeInTheDocument();
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText('Asset file'), new File(['v'], 'clip.mp4'));
  expect(screen.queryByText('Choose a file to upload.')).not.toBeInTheDocument();
  expect(screen.getByText('Ready to upload.')).toBeInTheDocument();
  const details = screen.getAllByRole('group').find(group => within(group).queryByText('Your file'));
  expect(details).toHaveAttribute('open');
  expect(details).toHaveTextContent('Video');
});
