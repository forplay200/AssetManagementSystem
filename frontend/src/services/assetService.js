import api from './api';

const recyclePreviewPath = (assetId, cycleId) => `/assets/${assetId}/recycle-bin/${encodeURIComponent(cycleId)}`;

function appendModelPackage(formData, options = {}) {
  const paths = [];
  const indexes = { materials: 0, textures: 0 };
  for (const resource of options.attachments || []) {
    const field = resource.kind === 'material' ? 'materials' : 'textures';
    paths.push({ id: resource.id, path: resource.path, field, index: indexes[field]++ });
    formData.append(field, resource.file, resource.file.name);
  }
  formData.append('resourcePaths', JSON.stringify(paths));
  formData.append('bindings', JSON.stringify(options.bindings || {}));
  formData.append('geometryOnly', String(Boolean(options.geometryOnly)));
  if (options.reuseSource) formData.append('reuseSource', 'true');
  if (options.expectedFilename) formData.append('expectedFilename', options.expectedFilename);
  if (options.audioContentMode) formData.append('audioContentMode', options.audioContentMode);
  if (options.textureUsage) formData.append('textureUsage', options.textureUsage);
}
function downloadResponse(response, fallback) {
  const disposition = response.headers['content-disposition'] || '';
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const plain = disposition.match(/filename="?([^";]+)"?/i);
  let filename = fallback;
  try { filename = encoded ? decodeURIComponent(encoded[1]) : plain?.[1] || fallback; } catch { /* Keep fallback. */ }
  return { blob: response.data, filename };
}
export function saveDownload({ blob, filename }) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename || 'asset'; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A protected image preview says how its viewer mark is shown: "embedded" (printed in the image) or "overlay" (the page
// labels it). The value rides on the returned Blob so existing callers keep receiving a Blob.
function withPreviewWatermark(response) {
  const blob = response.data;
  if (blob && typeof blob === 'object') {
    try { blob.previewWatermark = response.headers?.['x-preview-watermark'] || null; } catch { /* an unusual Blob: no mark information */ }
  }
  return blob;
}

export const assetService = {
  async editStatus(assetId) { return (await api.get(`/assets/${assetId}/edit-session`)).data; },
  // takeover moves the member's own session here when it is open in another tab or was lost by a reload.
  async startEditing(assetId, { takeover = false } = {}) { return (await api.post(`/assets/${assetId}/edit-session`, takeover ? { takeover: true } : undefined)).data; },
  async renewEditing(assetId, session) { return (await api.post(`/assets/${assetId}/edit-session/heartbeat`, {}, { headers: { 'X-Asset-Edit-Token': session.token, 'X-Asset-Revision': String(session.revision) } })).data; },
  async endEditing(assetId, session) { return (await api.delete(`/assets/${assetId}/edit-session`, { headers: { 'X-Asset-Edit-Token': session.token } })).data; },
  async getVideoJob(assetId, signal) {
    const { data } = await api.get(`/assets/${assetId}/ai-jobs/current`, { signal }); return data;
  },
  async reviewVideo(assetId, jobId, decisions) {
    const { data } = await api.post(`/assets/${assetId}/ai-jobs/${jobId}/review`, { decisions }); return data;
  },
  async getVideoFrame(assetId, jobId, frameId, signal) {
    const { data } = await api.get(`/assets/${assetId}/ai-jobs/${jobId}/frames/${frameId}`, { responseType: 'blob', signal }); return data;
  },
  async getThumbnail(assetId, signal) {
    const { data } = await api.get(`/assets/${assetId}/thumbnail`, { responseType: 'blob', signal });
    return data;
  },
  async rename(assetId, displayName) {
    const { data } = await api.patch(`/assets/${assetId}/name`, { displayName });
    return data;
  },
  async search(params = {}) {
    const { data } = await api.get('/assets/search', { params });
    return data;
  },
  async creators() {
    const { data } = await api.get('/assets/creators');
    return data;
  },
  // Search-page suggestions: field is 'name' or 'tag'; exclude lists tags already typed.
  async suggest({ field, q, exclude = [] }) {
    const params = { field, q, ...(exclude.length ? { exclude: exclude.join(',') } : {}) };
    const { data } = await api.get('/assets/suggest', { params });
    return data;
  },
  async getInfo(assetId) {
    const { data } = await api.get(`/assets/${assetId}/details`);
    return data;
  },
  async getMetadata(assetId) {
    const { data } = await api.get(`/assets/${assetId}/metadata`);
    return data;
  },
  async updateMetadata(assetId, metadata, options = {}) {
    const { data } = await api.put(`/assets/${assetId}/metadata`, { metadata, ...(options.keepEditing && { keepEditing: true }) });
    return data;
  },
  async getTags(assetId) {
    const { data } = await api.get(`/assets/${assetId}/tags`);
    return data;
  },
  async getVocabulary(assetId) {
    const { data } = await api.get(`/assets/${assetId}/vocabulary`);
    return data;
  },
  async approveVocabularyEntry(assetId, entry) {
    const { data } = await api.post(`/assets/${assetId}/vocabulary`, { ...entry, confirmed: true });
    return data;
  },
  async removeVocabularyEntry(assetId, entryId) {
    const { data } = await api.delete(`/assets/${assetId}/vocabulary/${entryId}`);
    return data;
  },
  async generateAiTags(assetId, regenerate = false, audioContentMode) {
    const { data } = await api.post('/assets/ai/job', { assetId: Number(assetId), jobType: 'auto_tag', regenerate, audioContentMode });
    return data;
  },
  // options.suggestion: the AI suggestion being accepted under edited text; options.asTyped: keep the member's own wording.
  async addTag(assetId, tag, suggestionCreatedAt, options = {}) {
    const { data } = await api.post(`/assets/${assetId}/tags`, { tag, suggestionCreatedAt, keepEditing: true, ...options });
    return data;
  },
  async removeTag(assetId, tag) {
    const { data } = await api.delete(`/assets/${assetId}/tags`, { data: { tag, keepEditing: true } });
    return data;
  },
  async updateAiSuggestion(assetId, tag, suggestionCreatedAt, replacement) {
    const { data } = await api.patch(`/assets/${assetId}/ai-suggestions`, { tag, suggestionCreatedAt, replacement });
    return data;
  },
  async getDocumentPages(assetId, { versionId, page, find, signal } = {}) {
    const path = versionId ? `/assets/${assetId}/versions/${versionId}/document-pages` : `/assets/${assetId}/document-pages`;
    const params = find !== undefined ? { find } : page ? { page } : undefined;
    const { data } = await api.get(path, { params, signal });
    return data;
  },
  async getPsdLayers(assetId, { versionId, recycleCycleId, contentVersionId, signal } = {}) {
    const prefix = recycleCycleId ? recyclePreviewPath(assetId, recycleCycleId)
      : versionId ? `/assets/${assetId}/versions/${versionId}` : `/assets/${assetId}`;
    const { data } = await api.get(`${prefix}/psd-layers`, { params: { contentVersionId }, signal });
    return data;
  },
  async saveSpriteSheet(assetId, spriteSheet) {
    const { data } = await api.put(`/assets/${assetId}/sprite-sheet`, { spriteSheet });
    return data;
  },
  async getPreview(assetId, signal, options = {}) {
    const path = options.recycleCycleId ? `${recyclePreviewPath(assetId, options.recycleCycleId)}/preview` : `/assets/preview/${assetId}`;
    return withPreviewWatermark(await api.get(path, { responseType: 'blob', timeout: options.video ? 300000 : 120000, signal, onDownloadProgress: options.onDownloadProgress,
      ...(options.contentVersionId && { params: { contentVersionId: options.contentVersionId } }) }));
  },
  async getVersionPreview(assetId, versionId, signal, options = {}) {
    return withPreviewWatermark(await api.get(`/assets/${assetId}/versions/${versionId}/preview`, { responseType: 'blob', timeout: options.video ? 300000 : 120000, signal, onDownloadProgress: options.onDownloadProgress,
      ...(options.contentVersionId && { params: { contentVersionId: options.contentVersionId } }) }));
  },
  async getPackage(assetId, versionId, recycleCycleId) {
    const prefix = recycleCycleId ? recyclePreviewPath(assetId, recycleCycleId) : versionId ? `/assets/${assetId}/versions/${versionId}` : `/assets/${assetId}`;
    const { data } = await api.get(`${prefix}/package`);
    return data.package;
  },
  async getResource(assetId, resourceId, { versionId, recycleCycleId, preview = false, packageId } = {}) {
    const prefix = recycleCycleId ? recyclePreviewPath(assetId, recycleCycleId) : versionId ? `/assets/${assetId}/versions/${versionId}` : `/assets/${assetId}`;
    const { data } = await api.get(`${prefix}/resources/${encodeURIComponent(resourceId)}`, { responseType: 'blob', timeout: 120000, params: { preview, packageId } });
    return data;
  },
  async bulkDownload(ids) {
    try {
      return downloadResponse(await api.post('/assets/bulk/download', { ids }, { responseType: 'blob', timeout: 600000 }), `aether-assets-${ids.length}.zip`);
    } catch (error) {
      // Error replies arrive as a Blob because of responseType; read the server's message out of it.
      if (error.response?.data instanceof Blob) {
        try { error.response.data = JSON.parse(await error.response.data.text()); } catch { /* keep the general message */ }
      }
      throw error;
    }
  },
  // A folder and all of its subfolders as one ZIP named after the folder.
  async folderDownload(folderId) {
    try {
      return downloadResponse(await api.get(`/assets/folders/${folderId}/download`, { responseType: 'blob', timeout: 600000 }), 'folder.zip');
    } catch (error) {
      if (error.response?.data instanceof Blob) {
        try { error.response.data = JSON.parse(await error.response.data.text()); } catch { /* keep the general message */ }
      }
      throw error;
    }
  },
  // Names already used in each folder (null for unfiled), to warn before an upload adds a duplicate name.
  async folderNames(folderIds) { return (await api.post('/assets/names/in-folders', { folderIds })).data; },
  // The assets of one upload with their naming suggestions, for the Review suggested names page.
  async namingReview(ids) { return (await api.post('/assets/naming-review', { ids })).data; },
  async bulkTrash(ids, reason) {
    const { data } = await api.post('/assets/bulk/trash', { ids, ...(reason ? { reason } : {}) });
    return data;
  },
  async bulkLockStatus(ids) {
    const { data } = await api.post('/assets/bulk/lock-status', { ids });
    return data.locks;
  },
  // Moving changes only where an asset is filed, so it needs no edit session. folderId null means unfiled.
  async moveToFolder(assetId, folderId) {
    const { data } = await api.patch(`/assets/${assetId}/folder`, { folderId });
    return data;
  },
  async bulkMove(ids, folderId) {
    const { data } = await api.post('/assets/bulk/move', { ids, folderId });
    return data;
  },
  async download(assetId, { main = false, filename = 'asset' } = {}) {
    return downloadResponse(await api.get(`/assets/download/${assetId}`, { responseType: 'blob', timeout: 120000, params: { main } }), filename);
  },
  async upload(file, onUploadProgress, options = {}) {
    const formData = new FormData();
    formData.append('asset', file);
    formData.append('sourceName', file.name);
    if (Object.hasOwn(options, 'spriteSheet')) formData.append('spriteSheet', JSON.stringify(options.spriteSheet));
    if (options.metadata) formData.append('metadata', JSON.stringify(options.metadata));
    if (options.folderId) formData.append('folderId', String(options.folderId));
    if (options.displayName) formData.append('displayName', options.displayName);
    if (options.namePrefix) formData.append('namePrefix', options.namePrefix);
    if (options.nameSuffix) formData.append('nameSuffix', options.nameSuffix);
    appendModelPackage(formData, options);
    const { data } = await api.post('/assets/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress,
      timeout: /\.(mp4|webm|mov)$/i.test(file.name) ? 300000 : 120000,
    });
    return data;
  },
  async remove(assetId, reason, { recycleBinOnly = false } = {}) {
    const body = reason === undefined && !recycleBinOnly ? undefined : { data: { reason, ...(recycleBinOnly && { recycleBinOnly }) } };
    const { data } = await api.delete(`/assets/${assetId}`, body);
    return data;
  },
  async getVersions(assetId) {
    const { data } = await api.get(`/assets/${assetId}/versions`);
    return data;
  },
  async updateVersionNote(assetId, versionId, { note, milestone }) {
    const { data } = await api.patch(`/assets/${assetId}/versions/${versionId}/note`, { note, milestone });
    return data;
  },
  async restoreVersion(assetId, versionId, note) {
    const { data } = await api.post(`/assets/${assetId}/versions/${versionId}/restore`, note ? { note } : {});
    return data;
  },
  async createVersion(assetId, changeLog) {
    const { data } = await api.post(`/assets/${assetId}/versions`, { changeLog });
    return data;
  },
  async uploadVersion(assetId, file, changeLog, onUploadProgress, options = {}) {
    const formData = new FormData();
    if (file && !options.reuseSource) formData.append('asset', file);
    if (file && !options.reuseSource) formData.append('sourceName', file.name);
    if (Object.hasOwn(options, 'spriteSheet')) formData.append('spriteSheet', JSON.stringify(options.spriteSheet));
    if (changeLog) formData.append('changeLog', changeLog);
    appendModelPackage(formData, options);
    const { data } = await api.post(`/assets/${assetId}/versions/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress,
      timeout: /\.(mp4|webm|mov)$/i.test(file?.name || '') ? 300000 : 120000,
    });
    return data;
  },
  async downloadVersion(assetId, versionId, { main = false, filename = 'asset' } = {}) {
    return downloadResponse(await api.get(`/assets/${assetId}/versions/${versionId}/download`, { responseType: 'blob', timeout: 120000, params: { main } }), filename);
  },
  async getComments(assetId, params = {}) {
    const { data } = await api.get(`/assets/${assetId}/comments`, { params });
    return data;
  },
  async createComment(assetId, content, parentId = null) {
    const { data } = await api.post(`/assets/${assetId}/comments`, { content, parentId });
    return data;
  },
  async updateComment(commentId, content) {
    const { data } = await api.put(`/comments/${commentId}`, { content });
    return data;
  },
  async deleteComment(commentId) {
    const { data } = await api.delete(`/comments/${commentId}`);
    return data;
  },
  async getDashboardStats() {
    const { data } = await api.get('/assets/dashboard/stats');
    return data;
  },
};
