const express = require('express');
const router = express.Router();
router.use(require('../middleware/assetAuditFailures'));
const { renameAsset, uploadAsset, downloadAsset, deleteAsset, previewAsset, getAssetMetadata, updateAssetMetadata, addTagToAsset, removeTagFromAsset, getAssetTags, createVersion, uploadNewVersion, getVersionHistory, getVersion, downloadVersion, previewVersion, searchAssets, createAiJob, storeAiResult, getDashboardStats, getAssetInfo, getAssetDetails } = require("../controllers/assetsController");
const { createComment, getCommentHistory } = require('../controllers/commentsController');
const { getAssetVocabulary, approveVocabularyEntry, removeVocabularyEntry } = require('../controllers/vocabularyController');
const auth = require('../middleware/auth');
const { authorizePermission, denySystemAdministrator } = require("../middleware/rbac");
const requireWorkspace = require('../middleware/requireWorkspace');
const workspaceAssetAccess = require('../middleware/workspaceAssetAccess');
const internalAiAuth = require('../middleware/internalAiAuth');
const modelUpload = require('../middleware/modelUpload');
const trialUploadLimit = require('../middleware/trialUploadLimit');
const assetWriteAccess = require('../middleware/assetWriteAccess');
const { assetThumbnail, getAssetPackage, getPackageResource } = require('../controllers/assetsController');

const validateName = require('../middleware/validateName');
const workspaceAuth = [auth, denySystemAdministrator, requireWorkspace];
const videoJobs = require('../controllers/videoJobsController');
const edits = require('../controllers/assetEditController');
const recycleBin = require('../controllers/recycleBinController');
// Bulk routes come before the per-asset routes, so "bulk" is never read as an asset ID (for example by /:assetId/tags).
router.post('/bulk/download', workspaceAuth, authorizePermission('downloadAsset'), require('../controllers/assetsController').bulkDownload);
router.post('/names/in-folders', workspaceAuth, authorizePermission('uploadAsset'), require('../controllers/assetsController').folderNames);
router.post('/naming-review', workspaceAuth, authorizePermission('viewAsset'), require('../controllers/assetsController').namingReview);
router.get('/folders/:folderId/download', workspaceAuth, authorizePermission('downloadAsset'), require('../controllers/assetsController').folderDownload);
router.post('/bulk/trash', workspaceAuth, authorizePermission('deleteAsset'), require('../controllers/assetsController').bulkTrash);
router.post('/bulk/lock-status', workspaceAuth, authorizePermission('viewAsset'), require('../controllers/assetsController').bulkLockStatus);
router.post('/bulk/move', workspaceAuth, authorizePermission('manageMetadata'), require('../controllers/assetsController').bulkMove);
// These handlers validate membership and deletion-cycle permissions independently of active-only asset access.
router.post('/:id/restore', workspaceAuth, authorizePermission('viewAsset'), recycleBin.restore);
router.post('/:id/object-and-restore', workspaceAuth, authorizePermission('viewAsset'), recycleBin.objectAndRestore);
router.post('/:id/recycle-bin/:cycleId/purge', workspaceAuth, authorizePermission('viewAsset'), recycleBin.purge);
const recyclePreviewAuth = [workspaceAuth, authorizePermission('viewAsset'), recycleBin.authorizePreview];
router.get('/:id/recycle-bin/:cycleId/preview', recyclePreviewAuth, previewAsset);
router.get('/:id/recycle-bin/:cycleId/psd-layers', recyclePreviewAuth, require('../controllers/assetsController').psdLayers);
router.get('/:id/recycle-bin/:cycleId/package', recyclePreviewAuth, getAssetPackage);
router.get('/:id/recycle-bin/:cycleId/resources/:resourceId', recyclePreviewAuth, getPackageResource);
router.get('/:id/edit-session', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, edits.status);
router.get('/:id/audit-events', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, require('../controllers/auditController').asset);
router.post('/:id/edit-session', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, edits.acquire);
router.post('/:id/edit-session/heartbeat', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, edits.heartbeat);
router.delete('/:id/edit-session', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, edits.release);
router.post('/:id/ai-suggestions/apply', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, require('../controllers/assetsController').applyAiSuggestions);
router.patch('/:assetId/ai-suggestions', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, require('../controllers/assetsController').updateAiSuggestion);
router.get('/:id/ai-jobs/current', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, videoJobs.current);
router.get('/:id/ai-jobs/:jobId/frames/:frameId', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, videoJobs.frame);
router.post('/:id/ai-jobs/:jobId/review', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, assetWriteAccess, videoJobs.review);
router.post('/:id/ai-jobs/:jobId/claim', internalAiAuth, videoJobs.claim);
router.post('/:id/ai-jobs/:jobId/heartbeat', internalAiAuth, videoJobs.heartbeat);
router.post('/:id/ai-jobs/:jobId/result', internalAiAuth, videoJobs.result);
router.patch('/:id/name', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, validateName('displayName', 1, 200), renameAsset);
router.patch('/:id/folder', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, require('../controllers/assetsController').moveToFolder);
router.put('/:id/sprite-sheet', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, assetWriteAccess, require('../controllers/assetsController').updateSpriteSheet);

// POST /api/assets/upload
router.post('/upload', workspaceAuth, authorizePermission('uploadAsset'), trialUploadLimit, modelUpload, uploadAsset);

// GET /api/assets/download/:id
router.get('/download/:id', workspaceAuth, authorizePermission('downloadAsset'), workspaceAssetAccess, downloadAsset);

// GET /api/assets/preview/:id
router.get('/preview/:id', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, previewAsset);
router.get('/:id/psd-layers', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, require('../controllers/assetsController').psdLayers);
router.get('/:id/thumbnail', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, assetThumbnail);
router.get('/:id/package', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getAssetPackage);
router.get('/:id/resources/:resourceId', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getPackageResource);

// GET /api/assets/:id/metadata
router.get('/:id/metadata', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getAssetMetadata);

// PUT /api/assets/:id/metadata
router.put('/:id/metadata', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, updateAssetMetadata);

// Canonical tag mutation routes. Legacy /:tagId routes remain supported below.
router.post('/:assetId/tags', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, addTagToAsset);
router.delete('/:assetId/tags', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, removeTagFromAsset);

// POST /api/assets/:assetId/tags/:tagId
router.post('/:assetId/tags/:tagId', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, addTagToAsset);

// DELETE /api/assets/:assetId/tags/:tagId
router.delete('/:assetId/tags/:tagId', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, removeTagFromAsset);

// GET /api/assets/:assetId/tags
router.get('/:assetId/tags', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getAssetTags);

router.get('/:assetId/vocabulary', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getAssetVocabulary);
router.post('/:assetId/vocabulary', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, approveVocabularyEntry);
router.delete('/:assetId/vocabulary/:entryId', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, removeVocabularyEntry);

// Version control routes
// POST /api/assets/:id/versions
router.post('/:id/versions', workspaceAuth, authorizePermission('manageVersions'), workspaceAssetAccess, createVersion);
// POST /api/assets/:id/versions/upload
router.post('/:id/versions/upload', workspaceAuth, authorizePermission('manageVersions'), workspaceAssetAccess, assetWriteAccess, trialUploadLimit, modelUpload, uploadNewVersion);
router.patch('/:id/versions/:versionId/note', workspaceAuth, authorizePermission('manageVersions'), workspaceAssetAccess, require('../controllers/assetsController').updateVersionNote);
router.post('/:id/versions/:versionId/restore', workspaceAuth, authorizePermission('manageVersions'), workspaceAssetAccess, assetWriteAccess, require('../controllers/assetsController').restoreVersion);
router.get('/:id/versions/:versionId/package', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getAssetPackage);
router.get('/:id/versions/:versionId/resources/:resourceId', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getPackageResource);
// GET /api/assets/:id/versions
router.get('/:id/versions', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getVersionHistory);
// GET /api/assets/:id/versions/:versionId
router.get('/:id/versions/:versionId', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getVersion);
router.get('/:id/document-pages', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, require('../controllers/assetsController').getDocumentPages);
router.get('/:id/versions/:versionId/document-pages', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, require('../controllers/assetsController').getDocumentPages);
router.get('/:id/versions/:versionId/preview', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, previewVersion);
router.get('/:id/versions/:versionId/psd-layers', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, require('../controllers/assetsController').psdLayers);
// GET /api/assets/:id/versions/:versionId/download
router.get('/:id/versions/:versionId/download', workspaceAuth, authorizePermission('downloadAsset'), workspaceAssetAccess, downloadVersion);

// DELETE /api/assets/:id
router.delete('/:id', workspaceAuth, authorizePermission('deleteAsset'), workspaceAssetAccess, deleteAsset);

router.get('/search', workspaceAuth, authorizePermission('viewAsset'), searchAssets);
router.get('/suggest', workspaceAuth, authorizePermission('viewAsset'), require('../controllers/assetsController').suggestAssets);
router.get('/creators', workspaceAuth, authorizePermission('viewAsset'), require('../controllers/assetsController').listCreators);




router.post('/ai/job', workspaceAuth, authorizePermission('manageMetadata'), workspaceAssetAccess, createAiJob);

router.post('/:id/ai-result', internalAiAuth, storeAiResult);

// Internal AI worker compatibility endpoint. The worker uses this before it can
// post generated metadata, so its existing service-to-service contract remains unchanged.
router.get('/:id/info', internalAiAuth, getAssetInfo);
router.get('/:id/ai-image', internalAiAuth, require('../controllers/assetsController').getAiRasterImage);
router.get('/:id/ai-psd-image', internalAiAuth, require('../controllers/assetsController').getAiPsdImage);
router.get('/:id/details', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getAssetDetails);


router.post('/:assetId/comments', workspaceAuth, authorizePermission('comment'), workspaceAssetAccess, createComment);
router.get('/:assetId/comments', workspaceAuth, authorizePermission('viewAsset'), workspaceAssetAccess, getCommentHistory);

router.get('/dashboard/stats', workspaceAuth, authorizePermission('viewAsset'), getDashboardStats);

module.exports = router;


