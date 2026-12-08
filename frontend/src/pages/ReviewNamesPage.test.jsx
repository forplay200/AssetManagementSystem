import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ReviewNamesPage from './ReviewNamesPage';
import { assetService } from '../services/assetService';
import { renameWithSession } from '../services/renameWithSession';

jest.mock('../services/assetService', () => ({ assetService: { namingReview: jest.fn(), bulkLockStatus: jest.fn(), getThumbnail: jest.fn() } }));
jest.mock('../services/renameWithSession', () => ({ renameWithSession: jest.fn() }));
jest.mock('../services/folderService', () => ({ folderService: { list: jest.fn() } }));
jest.mock('../components/assets/AssetThumbnail', () => () => null);
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 3, isActive: true, teamRole: 'workspaceOwner', team: { id: 8 } } }) }));

const names = { icon: 'ICON_gem.png', ui: 'UI_gem.png' };
const base = { workspaceId: 8, userId: 3, governanceEnabled: true, mimetype: 'image/png' };
beforeEach(() => window.localStorage.clear());

test('suggestions for one upload are reviewed together and applied one at a time', async () => {
  const user = userEvent.setup();
  assetService.namingReview.mockResolvedValue({ assets: [
    { ...base, id: 1, originalname: 'gem.png', filename: 'a.png', namingSuggestion: { usage: 'icon', confidence: 0.97, source: 'image', names, alternatives: [], sourceFilename: 'a.png', createdAt: 't' } },
    { ...base, id: 2, originalname: 'scene.png', filename: 'b.png', aiProcessing: true, namingSuggestion: null },
    { ...base, id: 3, originalname: 'notes.txt', filename: 'c.txt', mimetype: 'text/plain', namingSuggestion: null },
  ], missing: [] });
  assetService.bulkLockStatus.mockResolvedValue([]);
  renameWithSession.mockResolvedValue({ asset: { id: 1, displayName: 'ICON_gem.png' } });
  render(<MemoryRouter initialEntries={['/assets/review-names?ids=1,2,3']}><Routes><Route path="/assets/review-names" element={<ReviewNamesPage />} /></Routes></MemoryRouter>);
  expect(await screen.findByText('ICON_gem.png')).toBeInTheDocument();
  expect(screen.getByText('Analysing…')).toBeInTheDocument();
  expect(screen.getByText('No naming suggestion for this file.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  expect(renameWithSession).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'ICON_gem.png');
  expect(await screen.findByText('Named')).toBeInTheDocument();
});

test('a row someone else is editing cannot be applied, and says who is editing', async () => {
  assetService.namingReview.mockResolvedValue({ assets: [
    { ...base, id: 1, originalname: 'gem.png', filename: 'a.png', namingSuggestion: { usage: 'icon', confidence: 0.97, source: 'image', names, alternatives: [], sourceFilename: 'a.png', createdAt: 't' } },
  ], missing: [] });
  assetService.bulkLockStatus.mockResolvedValue([{ id: 1, own: false, holderName: 'Bryan' }]);
  render(<MemoryRouter initialEntries={['/assets/review-names?ids=1']}><Routes><Route path="/assets/review-names" element={<ReviewNamesPage />} /></Routes></MemoryRouter>);
  expect(await screen.findByText('Bryan is editing this asset.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
});
