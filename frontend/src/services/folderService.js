import api from './api';

// Workspace folders. They organise assets and never delete them.
export const folderService = {
  async list() { return (await api.get('/teams/current/folders')).data; },
  async create(name, parentId = null) { return (await api.post('/teams/current/folders', { name, parentId })).data.folder; },
  async rename(id, name) { return (await api.patch(`/teams/current/folders/${id}`, { name })).data.folder; },
  async remove(id) { return (await api.delete(`/teams/current/folders/${id}`)).data; },
  // Moves a folder (with everything in it) under parentId, or to the top level when parentId is null.
  async move(id, parentId) { return (await api.patch(`/teams/current/folders/${id}/parent`, { parentId })).data; },
  // Finds or creates each path of folder names under parentId (null for the top level); results keep the order of paths.
  async ensurePaths(parentId, paths) { return (await api.post('/teams/current/folders/ensure-paths', { parentId, paths })).data; },
};
