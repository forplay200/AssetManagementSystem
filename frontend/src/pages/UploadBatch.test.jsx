import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import UploadPage from './UploadPage';
import { assetService } from '../services/assetService';
import { readImagePixels } from '../utils/spriteGrid';
jest.mock('../services/folderService', () => ({ folderService: { list: jest.fn(), create: jest.fn(), rename: jest.fn(), remove: jest.fn() } }));
jest.mock('../context/UnsavedChangesContext', () => ({ useUnsavedChanges: () => jest.fn() }));
jest.mock('../services/assetService', () => ({ assetService: { folderNames: jest.fn().mockResolvedValue({ folders: [] }), upload: jest.fn(), getMetadata: jest.fn(), updateMetadata: jest.fn(), startEditing: jest.fn(), endEditing: jest.fn() } }));
jest.mock('../utils/spriteGrid', () => ({ ...jest.requireActual('../utils/spriteGrid'), readImagePixels: jest.fn() }));
const mount = () => render(<MemoryRouter initialEntries={['/upload']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/upload" element={<UploadPage />} /><Route path="/assets/:id" element={<p>Asset page</p>} /><Route path="/assets" element={<Library />} /></Routes></MemoryRouter>);
function Library() {
  const { state } = useLocation();
  return <p>Library page · {state?.uploadedCount} uploaded</p>;
}
const file = (name) => new File(['x'], name);
const list = () => screen.getByRole('list', { name: 'Files to upload' });
const rows = () => within(list()).getAllByRole('listitem');
const row = (name) => rows().find(item => item.textContent.includes(name));
const fileEntry = (path) => ({ isFile: true, isDirectory: false, fullPath: `/${path}`, file: done => done(new File(['x'], path.split('/').pop())) });
const folderEntry = (path, children) => {
  let read = false;
  return { isFile: false, isDirectory: true, fullPath: `/${path}`, createReader: () => ({ readEntries: done => { done(read ? [] : children); read = true; } }) };
};
let nextId;
beforeEach(() => {
  jest.clearAllMocks();
  nextId = 0;
  assetService.upload.mockImplementation(async () => { nextId += 1; return { asset: { id: nextId }, processing: false }; });
  assetService.getMetadata.mockResolvedValue({ metadata: {} });
  assetService.updateMetadata.mockResolvedValue({});
  readImagePixels.mockRejectedValue(new Error('No canvas in tests'));
});

test('several files become a list; each uploads in order as its own asset with the shared metadata', async () => {
  const user = userEvent.setup();
  mount();
  const sound = file('step.wav');
  await user.upload(screen.getByLabelText('Asset file'), [file('hero.png'), sound, file('crate.obj')]);
  expect(rows()).toHaveLength(3);
  expect(rows()[2]).toHaveTextContent('Needs setup: model package');
  expect(screen.getByLabelText('Audio content')).toBeInTheDocument();
  expect(screen.getByText('Applied to every file in this list.')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText(/Category/), 'Prop');
  await user.click(screen.getByRole('button', { name: /Upload 2 assets/ }));
  await waitFor(() => expect(screen.getAllByRole('link', { name: 'Open asset' })).toHaveLength(2));
  expect(assetService.upload.mock.calls.map(([sent]) => sent.name)).toEqual(['hero.png', 'step.wav']);
  expect(assetService.upload).toHaveBeenNthCalledWith(1, expect.objectContaining({ name: 'hero.png' }), expect.any(Function), expect.objectContaining({ metadata: { category: 'Prop' }, spriteSheet: null }));
  expect(assetService.upload).toHaveBeenNthCalledWith(2, sound, expect.any(Function), expect.objectContaining({ audioContentMode: 'auto', metadata: { category: 'Prop' } }));
  expect(assetService.updateMetadata).not.toHaveBeenCalled();
  // The action bar and the guide both explain why the OBJ is still waiting.
  expect(screen.getAllByText('Finish the settings for 1 file to upload it.')).toHaveLength(2);
  expect(screen.queryByText('Asset page')).not.toBeInTheDocument();
});

test('a failed file does not stop the others, and Retry failed sends it again', async () => {
  const user = userEvent.setup();
  assetService.upload.mockRejectedValueOnce({ response: { status: 400, data: { message: 'This PNG is damaged.' } } });
  mount();
  await user.upload(screen.getByLabelText('Asset file'), [file('broken.png'), file('ok.png')]);
  await user.click(screen.getByRole('button', { name: /Upload 2 assets/ }));
  expect(await screen.findByText('This PNG is damaged.')).toBeInTheDocument();
  await waitFor(() => expect(screen.getAllByRole('link', { name: 'Open asset' })).toHaveLength(1));
  expect(screen.queryByText(/Library page/)).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Retry failed \(1\)/ }));
  // Once nothing is left, the list opens the library with the total uploaded.
  expect(await screen.findByText('Library page · 2 uploaded')).toBeInTheDocument();
  expect(assetService.upload.mock.calls.map(([sent]) => sent.name)).toEqual(['broken.png', 'ok.png', 'broken.png']);
});

test('when uploads are refused for every file, the list stops and the rest stay ready to try later', async () => {
  const user = userEvent.setup();
  assetService.upload.mockRejectedValueOnce({ response: { status: 429, data: { message: 'Upload allowance reached. Please wait up to 15 minutes before trying again.' } } });
  mount();
  await user.upload(screen.getByLabelText('Asset file'), [file('a.png'), file('b.png'), file('c.png')]);
  await user.click(screen.getByRole('button', { name: /Upload 3 assets/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Upload stopped: Upload allowance reached.');
  expect(assetService.upload).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /Upload 2 assets/ })).toBeEnabled();
});

test('a dropped folder is flattened into the list and system files are left out', async () => {
  mount();
  const folder = folderEntry('sprites', [fileEntry('sprites/run_01.png'), fileEntry('sprites/.DS_Store'), folderEntry('sprites/ui', [fileEntry('sprites/ui/button.png')])]);
  const event = createEvent.drop(document.body, { dataTransfer: { files: [], types: ['Files'], items: [{ webkitGetAsEntry: () => folder }] } });
  fireEvent(document.body, event);
  expect(event.defaultPrevented).toBe(true);
  expect(await screen.findByText('sprites/ui/button.png')).toBeInTheDocument();
  expect(screen.getByText('sprites/run_01.png')).toBeInTheDocument();
  expect(screen.queryByText(/DS_Store/)).not.toBeInTheDocument();
  expect(rows()).toHaveLength(2);
});

test('there is no folder picker; folders are added by dragging', () => {
  mount();
  expect(screen.queryByLabelText('Asset folder')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /choose a folder|add folder/i })).not.toBeInTheDocument();
  expect(screen.getByText(/drag a whole folder here/)).toBeInTheDocument();
});

test('a selected file can be joined by more files and keeps the settings chosen for it', async () => {
  const user = userEvent.setup();
  mount();
  await user.upload(screen.getByLabelText('Asset file'), file('hero.png'));
  await user.click(screen.getByLabelText('Use as spritesheet'));
  await user.click(screen.getByRole('button', { name: /Add files/ }));
  await user.upload(screen.getByLabelText('Asset file'), [file('step.wav')]);
  expect(rows()).toHaveLength(2);
  expect(row('hero.png')).toHaveTextContent('Needs setup: sprite sheet grid');
  expect(screen.getByRole('button', { name: /Upload 1 asset/ })).toBeInTheDocument();
  expect(screen.getByText('Finish the settings for 1 file to upload it.')).toBeInTheDocument();
});

test('a PNG that looks like a sprite sheet offers a one-click setup, and that grid is sent with it', async () => {
  const user = userEvent.setup();
  readImagePixels.mockResolvedValue({ width: 256, height: 32, alpha: null });
  mount();
  await user.upload(screen.getByLabelText('Asset file'), [file('run_32x32.png'), file('banner.png')]);
  await user.click(await screen.findByRole('button', { name: /Looks like a sprite sheet/ }));
  expect(row('run_32x32.png')).toHaveTextContent('Sprite sheet · 32 × 32 px · 8 frames');
  expect(screen.queryAllByRole('button', { name: /Looks like a sprite sheet/ })).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: /Upload 2 assets/ }));
  await waitFor(() => expect(assetService.upload).toHaveBeenCalledTimes(2));
  expect(assetService.upload).toHaveBeenNthCalledWith(1, expect.objectContaining({ name: 'run_32x32.png' }), expect.any(Function),
    expect.objectContaining({ spriteSheet: { frameWidth: 32, frameHeight: 32, startFrame: 0, frameCount: 8, fps: 12, loop: true } }));
  expect(assetService.upload).toHaveBeenNthCalledWith(2, expect.objectContaining({ name: 'banner.png' }), expect.any(Function), expect.objectContaining({ spriteSheet: null }));
});

test('one audio file can use different audio settings from the list default', async () => {
  const user = userEvent.setup();
  mount();
  await user.upload(screen.getByLabelText('Asset file'), [file('voice.wav'), file('theme.wav')]);
  await user.click(screen.getByRole('button', { name: 'Settings for theme.wav' }));
  await user.selectOptions(within(row('theme.wav')).getByLabelText('Audio content'), 'music');
  expect(row('theme.wav')).toHaveTextContent('Audio: Music / Sound effects');
  await user.click(screen.getByRole('button', { name: /Upload 2 assets/ }));
  await waitFor(() => expect(assetService.upload).toHaveBeenCalledTimes(2));
  expect(assetService.upload).toHaveBeenNthCalledWith(1, expect.objectContaining({ name: 'voice.wav' }), expect.any(Function), expect.objectContaining({ audioContentMode: 'auto' }));
  expect(assetService.upload).toHaveBeenNthCalledWith(2, expect.objectContaining({ name: 'theme.wav' }), expect.any(Function), expect.objectContaining({ audioContentMode: 'music' }));
  expect(await screen.findByText('Library page · 2 uploaded')).toBeInTheDocument();
});

test('an OBJ chosen with its MTL and textures becomes one model row that waits for its settings', async () => {
  const user = userEvent.setup({ applyAccept: false });
  mount();
  const material = new File(['newmtl wood\nmap_Kd crate_diffuse.png'], 'crate.mtl');
  await user.upload(screen.getByLabelText('Asset file'), [file('crate.obj'), material, file('crate_diffuse.png'), file('step.wav')]);
  await waitFor(() => expect(rows()).toHaveLength(2));
  expect(row('crate.obj')).toHaveTextContent('Needs setup: model package · 2 companion files');
  expect(screen.queryByText('crate_diffuse.png')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Upload 1 asset/ })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Settings for crate.obj' }));
  expect(within(row('crate.obj')).getByRole('region', { name: 'Model materials and textures' })).toBeInTheDocument();
});
