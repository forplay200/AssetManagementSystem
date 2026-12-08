import { assetService } from './assetService';
import { clearEditContext, getEditContext, setEditContext } from './assetEditContext';

// Renames an asset the way the asset page's rename dialog does: with editing turned on, it takes an edit session only for
// the save and releases it afterwards, so nobody else is locked out longer than needed. Resolves to the rename response.
export async function renameWithSession(asset, name) {
  if (!asset.governanceEnabled) return assetService.rename(asset.id, name);
  const session = await assetService.startEditing(asset.id);
  setEditContext(asset.id, session);
  try {
    return await assetService.rename(asset.id, name);
  } finally {
    const current = getEditContext(asset.id);
    if (current?.token === session.token) {
      try { await assetService.endEditing(asset.id, current); } catch { /* the save may already have ended the session */ }
      clearEditContext(asset.id, session.token);
    }
  }
}
