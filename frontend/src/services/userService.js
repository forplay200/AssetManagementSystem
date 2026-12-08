import api from './api';

export const userService = {
  async list(params = {}) {
    const { data } = await api.get('/users', { params });
    return data;
  },
  async get(userId) {
    const { data } = await api.get(`/users/${userId}`);
    return data;
  },
  async setStatus(userId, status, reason) {
    const { data } = await api.patch(`/users/${userId}/status`, reason ? { status, reason } : { status });
    return data;
  },
  async deactivationImpact(userId) {
    const { data } = await api.get(`/users/${userId}/deactivation-impact`);
    return data;
  },
  async history(userId) {
    const { data } = await api.get(`/users/${userId}/audit-events`);
    return data;
  },
  async workspacesWithoutActiveOwner() {
    const { data } = await api.get('/admin/workspaces/without-active-owner');
    return data;
  },
};
