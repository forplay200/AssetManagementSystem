import api from './api';

export const systemHealthService = {
  async get() {
    const { data } = await api.get('/admin/system-health');
    return data;
  },
};
