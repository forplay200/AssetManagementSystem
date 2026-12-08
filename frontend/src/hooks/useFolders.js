import { useCallback, useEffect, useMemo, useState } from 'react';
import { folderService } from '../services/folderService';
import { folderIndex } from '../utils/folders';

// Loads the workspace folders for a page and keeps a tree index of them.
export default function useFolders() {
  const [state, setState] = useState({ loading: true, folders: [], unfiledCount: 0, totalCount: 0, error: '' });
  const refresh = useCallback(async () => {
    try {
      const data = (await folderService.list()) || {};
      setState({ loading: false, folders: data.folders || [], unfiledCount: data.unfiledCount || 0, totalCount: data.totalCount || 0, error: '' });
    } catch {
      setState(current => ({ ...current, loading: false, error: 'Folders could not be loaded.' }));
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const index = useMemo(() => folderIndex(state.folders), [state.folders]);
  return { ...state, ...index, refresh };
}
