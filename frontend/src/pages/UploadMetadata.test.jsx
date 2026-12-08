import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import UploadPage from './UploadPage';
import { assetService } from '../services/assetService';
jest.mock('../services/folderService', () => ({ folderService: { list: jest.fn(), create: jest.fn(), rename: jest.fn(), remove: jest.fn() } }));
jest.mock('../context/UnsavedChangesContext', () => ({ useUnsavedChanges: () => jest.fn() }));
jest.mock('../services/assetService', () => ({ assetService: { folderNames: jest.fn().mockResolvedValue({ folders: [] }), upload: jest.fn(), getMetadata: jest.fn(), updateMetadata: jest.fn(), startEditing: jest.fn(), endEditing: jest.fn() } }));
const mount = () => render(<MemoryRouter initialEntries={['/upload']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/upload" element={<UploadPage />} /><Route path="/assets/:id" element={<p>Asset page</p>} /></Routes></MemoryRouter>);
beforeEach(() => {
  jest.clearAllMocks();
  assetService.upload.mockResolvedValue({ asset: { id: 41 }, processing: false });
  assetService.getMetadata.mockResolvedValue({ metadata: { technical: { encoding: 'utf-8' } } });
  assetService.updateMetadata.mockResolvedValue({});
});

test('upload offers the standard fields with a fixed category list, plus optional custom fields', async () => {
  const user = userEvent.setup();
  mount();
  await user.upload(screen.getByLabelText('Asset file'), new File(['hello'], 'notes.txt', { type: 'text/plain' }));
  const category = screen.getByLabelText(/Category/);
  expect(category.tagName).toBe('SELECT');
  expect(screen.getByRole('option', { name: 'Environment' })).toBeInTheDocument();
  await user.selectOptions(category, 'Environment');
  await user.type(screen.getByLabelText(/Project/), 'Project Aether');
  await user.click(screen.getByRole('button', { name: 'Add custom field' }));
  await user.type(screen.getByLabelText('Custom field name'), 'License');
  await user.type(screen.getByLabelText('Custom field value'), 'CC0');
  await user.click(screen.getByRole('button', { name: /Upload asset/ }));
  await waitFor(() => expect(assetService.upload).toHaveBeenCalledWith(expect.objectContaining({ name: 'notes.txt' }), expect.any(Function), expect.objectContaining({ metadata: { category: 'Environment', project: 'Project Aether', License: 'CC0' } })));
  expect(await screen.findByText('Asset page')).toBeInTheDocument();
  expect(assetService.updateMetadata).not.toHaveBeenCalled();
});

test('every field can stay empty, and a custom field problem stops the upload before the file is sent', async () => {
  const user = userEvent.setup();
  mount();
  await user.upload(screen.getByLabelText('Asset file'), new File(['hello'], 'notes.txt', { type: 'text/plain' }));
  await user.click(screen.getByRole('button', { name: 'Add custom field' }));
  await user.type(screen.getByLabelText('Custom field name'), 'description');
  await user.click(screen.getByRole('button', { name: /Upload asset/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('“description” is a standard field');
  expect(assetService.upload).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Remove custom field description' }));
  await user.click(screen.getByRole('button', { name: /Upload asset/ }));
  await waitFor(() => expect(assetService.upload).toHaveBeenCalledTimes(1));
  expect(assetService.updateMetadata).not.toHaveBeenCalled();
});

test('with governance on, the metadata travels with the upload, so no editing session or second save is needed', async () => {
  const user = userEvent.setup();
  assetService.upload.mockResolvedValue({ asset: { id: 41, governanceEnabled: true }, processing: false });
  mount();
  await user.upload(screen.getByLabelText('Asset file'), new File(['hello'], 'notes.txt', { type: 'text/plain' }));
  await user.selectOptions(screen.getByLabelText(/Category/), 'Prop');
  await user.click(screen.getByRole('button', { name: /Upload asset/ }));
  expect(await screen.findByText('Asset page')).toBeInTheDocument();
  expect(assetService.upload).toHaveBeenCalledWith(expect.any(File), expect.any(Function), expect.objectContaining({ metadata: { category: 'Prop' } }));
  expect(assetService.startEditing).not.toHaveBeenCalled();
  expect(assetService.updateMetadata).not.toHaveBeenCalled();
});
