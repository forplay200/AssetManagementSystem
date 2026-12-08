import api from './api';
export const recycleBinService = {
  async list(params) { return (await api.get('/teams/current/recycle-bin', { params })).data; },
  // An objection may carry an optional reason; the server records it with the restore event.
  async restore(assetId, cycleId, objection = false, reason) {
    return (await api.post(`/assets/${assetId}/${objection ? 'object-and-restore' : 'restore'}`, { cycleId, ...(objection && reason ? { reason } : {}) })).data;
  },
  async purge(assetId, cycleId) {
    return (await api.post(`/assets/${assetId}/recycle-bin/${cycleId}/purge`)).data;
  },
  async notifications(page = 1) { return (await api.get('/notifications', { params: { page } })).data; },
  async markRead(id) { return (await api.patch(`/notifications/${id}/read`)).data; },
  async markAllRead() { return (await api.post('/notifications/read-all')).data; },
};
