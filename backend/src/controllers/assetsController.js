const path = require('path');
const { Op } = require('sequelize');
const { sequelize, Tag, User, Asset, Version, Comment, TeamMember, AssetAiJob, AssetDocumentPage, Folder } = require("../models");
const { canManageAsset, canDeleteAsset, positiveId, ASSET_WRITE_DENIED } = require('../utils/assetPermissions');
const yazl = require('yazl');

const redisClient = require("../redisClient");
const logger = require('../utils/logger');
const { minioClient, BUCKET_NAME } = require('../utils/minioClient');
const { aiRelevanceOrder, assetSearchOrder, buildAssetSearchWhere, findAssetMatches, substringPattern, documentContentReplacements, findDocumentMatches, findDocumentPages } = require('../utils/searchQuery');
const { workspaceAssetWhere } = require('../utils/workspaceScope');
const { canonicalizeTagName, getVisualAssetType, getVocabularySnapshot, normalizeTagName } = require('../utils/clipVocabulary');

const crypto = require('crypto');
const sharp = require('sharp');
const packages = require('../utils/modelPackage');
const videoJobs = require('../services/assetAiJobs');
const edits = require('../services/assetEditSessions');
const quotas = require('../services/resourceQuota');
const quotaDb = () => require('../models');
const { beginDownload } = require('../services/downloadAudit');
const { isThumbnailImage, renderThumbnail } = require('../utils/assetThumbnail');
const { TGA_MIME, tgaImage } = require('../utils/tga');
const { rasterPreview } = require('../utils/rasterImage');
const { audioMode } = require('../utils/audioAsset');
const { textExtension, textFormat, MAX_TEXT_PREVIEW, previewTooLarge, readTextPreview } = require('../utils/textAssets');
const { fontFormat } = require('../utils/fontAsset');
const sprites = require('../utils/spriteSheet');
const { isPdfAsset, renderPdfFirstPage } = require('../utils/pdfAsset');
const pdfAnalysis = require('../utils/pdfAnalysis');
const psd = require('../utils/psdAsset');
const blend = require('../utils/blendAsset');
const workbook = require('../utils/workbook');
const { normalizeNamingSuggestion } = require('../utils/namingSuggestion');
const { withOriginalExtension, downloadName } = require('../utils/assetFileName');
const { needsProtectedPreview, isProtectableImage, protectedImage } = require('../utils/protectedPreview');

// Sends a re-encoded copy of an image preview to a member who may not download it (never the original bytes). Ordinary
// still images carry the viewer's account name; X-Preview-Watermark tells the page whether to label the rest itself.
async function sendProtectedPreview(req, res, key, name, mime, options) {
  const viewer = (await User.findByPk(req.user.id, { attributes: ['username'] }))?.username || '';
  const { data, type, watermark } = await protectedImage(await packages.readObject(key), name, mime, { ...options, viewer });
  res.set({ 'Content-Type': type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Preview-Protected': '1', 'X-Preview-Watermark': watermark }).send(data);
}
const keywordFormat = asset => workbook.isWorkbook(asset) ? 'xlsx' : textExtension(asset.originalname);

const AI_TAG_FIELDS = ['imageTags', 'modelTags', 'semanticTags', 'audioTags', 'tags', 'keywords'];
// Audio suggests detected sounds plus transcript keywords; keep the list short enough to review.
const MAX_AUDIO_SUGGESTIONS = 8;
const isAudio = asset => asset.mimetype?.startsWith('audio/') || /\.(mp3|wav|ogg|m4a)$/i.test(asset.originalname || '');
const isExpandedRaster = asset => /\.(webp|tiff?)$/i.test(asset.originalname || '');
const usesAiReview = asset => Boolean(sprites.currentSpriteSheet(asset) || keywordFormat(asset) || isAudio(asset) ||
  isExpandedRaster(asset) || isPdfAsset(asset) || psd.isPsdAsset(asset) || /\.(tga|glb)$/i.test(asset.originalname || ''));
const PDF_FAILED_AI = { type: 'pdf', imageTags: [], keywords: [], pdf: { visualCandidates: [], keywordStatus: 'failed', status: 'failed' } };
const TEXT_ANALYSIS_STATUSES = new Set(['completed', 'skipped_empty', 'skipped_limit', 'skipped_unsupported_language',
  'skipped_invalid_encoding', 'skipped_invalid_structure', 'failed']);

async function recordAnalysisQueueFailure(asset, requestId) {
  if (!requestId || (!keywordFormat(asset) && !sprites.currentSpriteSheet(asset) && !isExpandedRaster(asset) &&
      !isPdfAsset(asset) && !psd.isPsdAsset(asset) && !/\.m4a$/i.test(asset.originalname || ''))) return;
  await sequelize.transaction(async transaction => {
    const current = await Asset.findByPk(asset.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (current?.aiRequestContext?.id !== requestId || current.filename !== asset.filename) return;
    current.aiRequestContext = null;
    const spriteSheet = sprites.currentSpriteSheet(current);
    const failure = { status: 'failed', sourceFilename: current.filename, contentVersionId: current.contentVersionId };
    if (spriteSheet || keywordFormat(current)) {
      current.metadata = { ...current.metadata,
        ...(spriteSheet ? { spriteSheetAnalysis: { ...failure, configHash: spriteSheet.configHash } } : { textAnalysis: failure }) };
    } else {
      const ai = isPdfAsset(current) ? PDF_FAILED_AI : (isExpandedRaster(current) || psd.isPsdAsset(current)) ? { type: 'image', imageTags: [], clip: failure }
        : { type: 'audio', audioTags: [], transcriptionStatus: 'failed', audioClassificationStatus: 'failed',
          transcriptionReason: 'Audio analysis could not be queued. You can run it again.' };
      current.pendingAiResult = { metadata: { ai }, filename: current.filename, revision: current.revision, createdAt: new Date().toISOString() };
    }
    await current.save({ transaction });
  });
}

// hideSuggestions: members who may not edit this asset still get analysis status and text, but not the tag suggestions.
function pendingAiSummary(asset, hideSuggestions = false) {
  const pending = asset.pendingAiResult;
  if (!pending) return null;
  const stale = pending.revision !== asset.revision || pending.filename !== asset.filename;
  const ai = stale ? null : pending.metadata?.ai;
  const tags = (ai?.type === 'audio' && ai.transcriptionStatus ? ['audioTags', 'keywords'] : AI_TAG_FIELDS)
    .flatMap(key => Array.isArray(ai?.[key]) ? ai[key].filter(tag => typeof tag === 'string' && tag.trim()) : []);
  const transcript = typeof ai?.transcript === 'string' && ai.transcript.trim() ? ai.transcript : undefined;
  const summary = typeof ai?.summary === 'string' && ai.summary.trim() ? ai.summary : undefined;
  const modelStats = ai?.type === '3d' ? {
    vertexCount: Number.isFinite(ai.vertexCount) ? ai.vertexCount : null,
    faceCount: Number.isFinite(ai.faceCount) ? ai.faceCount : null,
  } : undefined;
  return { createdAt: pending.createdAt, stale, tags: hideSuggestions ? [] : [...new Set(tags)].slice(0, ai?.type === 'audio' ? MAX_AUDIO_SUGGESTIONS : undefined), transcript, summary, modelStats,
    ...(ai?.type === 'audio' && ai.transcriptionStatus && { audio: { transcriptionStatus: ai.transcriptionStatus, transcriptionReason: ai.transcriptionReason,
      audioClassificationStatus: ai.audioClassificationStatus, keywords: ai.keywords || [] } }),
    ...(ai?.clip?.status && { visualStatus: ai.clip.status }),
    ...(ai?.type === 'text' && ai.analysis && { text: ai.analysis }),
    ...(ai?.type === 'pdf' && !hideSuggestions && { pdf: { ...pdfAnalysis.pdfSuggestionSources(ai), ...(ai.pdf?.status === 'failed' && { status: 'failed' }) } }) };
}

function changeAiSuggestion(asset, tag, createdAt, replacement) {
  const suggestions = (edits.enabled() || usesAiReview(asset)) && pendingAiSummary(asset);
  if (!suggestions || suggestions.stale || suggestions.createdAt !== createdAt || !suggestions.tags.includes(tag)) {
    throw edits.fail('AI_SUGGESTION_OUTDATED', 'This suggestion is no longer current. Refresh the suggestions and try again.');
  }
  const pending = asset.pendingAiResult;
  const ai = { ...pending.metadata.ai };
  for (const key of AI_TAG_FIELDS) {
    if (!Array.isArray(ai[key]) || !ai[key].includes(tag)) continue;
    ai[key] = replacement === null
      ? ai[key].filter(value => value !== tag)
      : [...new Set(ai[key].map(value => value === tag ? replacement : value))];
  }
  asset.pendingAiResult = { ...pending, metadata: { ...pending.metadata, ai: pdfAnalysis.renamePdfSuggestion(ai, tag, replacement) } };
}

function keepCurrentSuggestionsAfterTagChange(asset) {
  const pending = asset.pendingAiResult;
  if (edits.enabled() && pending && pending.revision === asset.revision && pending.filename === asset.filename) {
    asset.pendingAiResult = { ...pending, revision: asset.revision + 1 };
  }
}

function assetResponse(asset, user) {
  const governanceEnabled = edits.enabled();
  const aiRequest = asset.aiRequestContext;
  return { id: asset.id, filename: asset.filename, originalname: asset.originalname, displayName: asset.displayName ?? null,
    mimetype: asset.mimetype, size: asset.size, userId: asset.userId,
    workspaceId: asset.workspaceId, uploadedAt: asset.uploadedAt,
    governanceEnabled, revision: asset.revision, contentVersionId: asset.contentVersionId,
    fileSubmittedBy: asset.fileSubmittedBy ?? null, fileSubmittedAt: asset.fileSubmittedAt ?? null,
    versionNote: asset.versionNote ?? null, versionMilestone: asset.versionMilestone ?? null, folderId: asset.folderId ?? null,
    pendingAiResult: !fontFormat(asset.originalname) && (governanceEnabled || usesAiReview(asset)) ? pendingAiSummary(asset, Boolean(user) && !canManageAsset(user, asset)) : null,
    aiProcessing: Boolean(aiRequest && (aiRequest.revision === asset.revision || (psd.isPsdAsset(asset) &&
      aiRequest.jobType === 'psd_analysis' && aiRequest.contentVersionId === asset.contentVersionId)) && aiRequest.filename === asset.filename),
    media: asset.metadata?.media || null, currentAiJobId: asset.currentAiJobId || null,
    spriteSheet: sprites.currentSpriteSheet(asset), spriteSheetAnalysis: asset.metadata?.spriteSheetAnalysis || null,
    package: packages.packageSummary(asset.packageManifest) };
}
function versionResponse(version) {
  const value = typeof version.toJSON === 'function' ? version.toJSON() : { ...version };
  const { packageManifest, ...rest } = value;
  return { ...rest, package: packages.packageSummary(packageManifest) };
}

async function usernamesById(ids) {
  const userIds = [...new Set(ids.filter(id => id != null))];
  if (!userIds.length) return new Map();
  const users = await User.findAll({ where: { id: userIds }, attributes: ['id', 'username'] });
  return new Map(users.map(user => [user.id, user.username]));
}

async function versionsWithUsernames(versions) {
  const usernames = await usernamesById(versions.flatMap(version => [version.createdBy, version.submittedBy]));
  return versions.map(version => ({
    ...versionResponse(version),
    createdByName: usernames.get(version.createdBy) ?? null,
    submittedByName: usernames.get(version.submittedBy) ?? null
  }));
}

function reportUploadError(res, error) {
  logger.error(error);
  if (!res.headersSent) { res.removeHeader('Content-Disposition'); res.removeHeader('Content-Type'); }
  if (!res.headersSent) res.status(error.status || 500).json({
    message: error.status ? error.message : 'Server error',
    ...(error.code ? { code: error.code } : {}),
    ...(error.field ? { field: error.field } : {}),
    ...(error.diagnostics ? { diagnostics: error.diagnostics } : {})
  });
}
async function psdJobInput(asset) {
  const technical = psd.technicalOf(asset);
  if (!psd.canAnalyze(asset)) throw psd.error('PSD AI needs a visible saved composite.', 400, 'PSD_AI_UNAVAILABLE');
  const vocabulary = await getVocabularySnapshot(asset.workspaceId, 'image');
  return { contentVersionId: asset.contentVersionId, processorVersion: technical.processorVersion, vocabulary };
}
const psdContext = job => job ? { jobType: 'psd_analysis', contentVersionId: job.contentVersionId,
  processorVersion: job.processorVersion, vocabularyRevision: job.vocabulary.revision } : {};

async function queueAsset(asset) {
  if (fontFormat(asset.originalname)) return { status: 'not-applicable' };
  if (blend.isBlendAsset(asset)) return { status: 'not-applicable', reason: 'BLEND_AI_UNAVAILABLE' };
  if (psd.isPsdAsset(asset) && !psd.canAnalyze(asset)) return { status: 'not-applicable', reason: 'PSD_AI_UNAVAILABLE' };
  if (videoJobs.isVideo(asset)) return { status: 'not-queued', message: 'AI allowance reached. Manual tagging is still available.' };
  let requestId;
  let spriteSheet, psdJob;
  try {
    const tracked = edits.enabled() || usesAiReview(asset);
    if (tracked) {
      requestId = await sequelize.transaction(async transaction => {
        const current = await Asset.findByPk(asset.id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!current || current.lifecycleState !== 'active' || current.filename !== asset.filename) throw edits.fail('REVISION_CONFLICT', 'Asset changed before processing.');
        await quotas.ai(quotaDb(), asset.fileSubmittedBy || asset.userId, transaction);
        const id = crypto.randomUUID();
        spriteSheet = sprites.currentSpriteSheet(current);
        if (psd.isPsdAsset(current)) psdJob = await psdJobInput(current);
        current.aiRequestContext = { id, filename: current.filename, revision: current.revision, requestedBy: asset.fileSubmittedBy || asset.userId,
          ...psdContext(psdJob),
          ...(spriteSheet && { contentVersionId: spriteSheet.sourceContentVersionId, spriteSheetHash: spriteSheet.configHash }),
          ...(isPdfAsset(current) && { contentVersionId: current.contentVersionId, jobType: 'pdf_analysis' }) };
        await current.save({ transaction }); return id;
      });
    }
    if (!tracked) await sequelize.transaction(transaction => quotas.ai(quotaDb(), asset.fileSubmittedBy || asset.userId, transaction));
    await quotas.enqueue(redisClient, { assetId: asset.id, jobType: psdJob ? 'psd_analysis' : isPdfAsset(asset) ? 'pdf_analysis' : 'auto_tag', requestId, sourceFilename: asset.filename, createdAt: new Date().toISOString(),
      ...(psdJob && { psd: psdJob }), ...(spriteSheet && { spriteSheet }), ...(isPdfAsset(asset) && { contentVersionId: asset.contentVersionId }) });
    return { status: 'queued' };
  } catch (error) {
    logger.error(error);
    await recordAnalysisQueueFailure(asset, requestId).catch(logger.error);
    if (edits.enabled() && requestId) await require('../services/auditService').createAuditService(require('../models')).append({ workspaceId: asset.workspaceId, asset, action: 'asset.ai_failed', result: 'failed', initiatorId: asset.fileSubmittedBy || asset.userId, correlationId: requestId, details: { stage: 'queue', applied: false } }).catch(logger.error);
    return { status: 'queue-failed', message: error.status ? error.message : 'Files were saved. AI processing can be retried from the Metadata panel.' };
  }
}
// An optional version note (up to 500 characters) or milestone label (up to 60). Empty text clears it.
function versionText(value, max, label) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > max) throw Object.assign(new Error(`${label} must be at most ${max} characters.`), { status: 400 });
  return value.trim() || null;
}

// Keeps the current file in version history. The record takes the note and milestone it is given.
async function preserveCurrent(asset, req, transaction, writtenKeys, { note = null, milestone = null } = {}) {
  let fileName = asset.filename;
  // Video object keys are immutable. Snapshots own the same original, avoiding
  // abandoned copies when the current file is replaced while a job still refers to it.
  // PSD and Blender previews are stored next to the original key, so those keep the same key as well.
  if (!asset.packageManifest && !videoJobs.isVideo(asset) && !psd.isPsdAsset(asset) && !blend.isBlendAsset(asset) && !workbook.isWorkbook(asset)) {
    fileName = 'versions/' + asset.id + '/' + crypto.randomUUID() + '/' + path.basename(asset.filename);
    writtenKeys.push(fileName);
    await quotas.check(quotaDb(), minioClient, BUCKET_NAME, asset.workspaceId, Number(asset.size), transaction);
    await minioClient.copyObject(BUCKET_NAME, fileName, '/' + BUCKET_NAME + '/' + asset.filename);
  }
  const versionNumber = (await Version.max('versionNumber', { where: { assetId: asset.id }, transaction }) || 0) + 1;
  const analysis = videoJobs.isVideo(asset) && asset.currentAiJobId ? await AssetAiJob.findByPk(asset.currentAiJobId, { transaction, lock: transaction.LOCK.UPDATE }) : null;
  return Version.create({ assetId: asset.id, versionNumber, fileName,
    originalName: asset.originalname, mimeType: asset.mimetype, size: asset.size,
    metadata: { ...(asset.metadata || {}), ...(videoJobs.isVideo(asset) ? { videoJobId: analysis?.status === 'succeeded' ? analysis.id : null } : {}) },
    packageManifest: asset.packageManifest || null, createdBy: req.user.id,
    changeLog: note, milestone, contentVersionId: asset.contentVersionId || null,
    submittedBy: asset.fileSubmittedBy ?? null, submittedAt: asset.fileSubmittedAt ?? null, baseContentVersionId: asset.baseContentVersionId || null }, { transaction });
}
async function streamFile(res, key, mime, name, disposition = 'inline', preview) {
  if (preview && workbook.isWorkbook({ originalname: name })) {
    const derived = workbook.previewKey(key);
    if (!derived) throw Object.assign(new Error('Workbook preview unavailable.'), { status: 404 });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return streamFile(res, derived, 'application/json', 'preview.json');
  }
  if (mime === TGA_MIME && disposition === 'inline') {
    const png = await tgaPreview(key);
    return res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' }).send(png);
  }
  if (mime === 'image/tiff' && disposition === 'inline') {
    const png = await tiffPreview(key);
    return res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).send(png);
  }
  if (preview && textFormat(name, mime)) {
    if (Number(preview.size) > MAX_TEXT_PREVIEW) throw previewTooLarge();
    const info = await minioClient.statObject(BUCKET_NAME, key);
    if (info.size > MAX_TEXT_PREVIEW) throw previewTooLarge();
    const stream = await minioClient.getObject(BUCKET_NAME, key);
    const close = () => stream.destroy();
    res.once('close', close);
    try {
      const bytes = await readTextPreview(stream);
      if (!res.destroyed) return res.set({
        'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      }).send(bytes);
    } finally { res.removeListener('close', close); }
    return;
  }
  const stream = await minioClient.getObject(BUCKET_NAME, key);
  if (mime === 'application/pdf') {
    // The app renders PDFs with PDF.js from a blob; a direct visit gets no scripts, plugins or same-origin access.
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  res.setHeader('Content-Type', mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', disposition + "; filename*=UTF-8''" + encodeURIComponent(name));
  res.setHeader('Cache-Control', 'private, no-store');
  stream.on('error', error => { logger.error(error); if (!res.headersSent) res.status(500).json({ message: 'File streaming failed' }); else res.destroy(error); });
  res.once('close', () => stream.destroy());
  stream.pipe(res);
}

// A Blender file previews as the thumbnail saved inside it; there is no other preview.
async function streamBlendPreview(res, record) {
  const key = blend.previewKey(record);
  if (!key) throw Object.assign(new Error('This Blender file has no saved preview.'), { status: 404, code: 'BLEND_PREVIEW_UNAVAILABLE' });
  res.setHeader('X-Content-Type-Options', 'nosniff');
  await streamFile(res, key, 'image/png', 'preview.png');
}

async function streamPsdDerivative(req, res, record, kind) {
  const technical = psd.technicalOf(record);
  if (req.query?.contentVersionId && req.query.contentVersionId !== record.contentVersionId) {
    throw psd.error('The PSD file changed. Reload to view the current version.', 409, 'PSD_SOURCE_CHANGED');
  }
  const key = psd.derivedKey(psd.sourceOf(record), kind);
  if (!technical || !key || (kind === 'preview' && technical.preview?.status !== 'ready')) {
    throw psd.error('This PSD has no available ' + (kind === 'preview' ? 'saved preview.' : 'layer information.'), 404, 'PSD_DERIVATIVE_UNAVAILABLE');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  await streamFile(res, key, kind === 'preview' ? 'image/png' : 'application/json', kind === 'preview' ? 'preview.png' : 'layers.json');
}

exports.psdLayers = async (req, res) => {
  try {
    const record = req.recycleBinAsset || (req.params.versionId
      ? await Version.findOne({ where: { id: req.params.versionId, assetId: req.params.id } })
      : await Asset.findByPk(req.params.id));
    if (!record) return res.status(404).json({ message: 'Asset or version not found.' });
    await streamPsdDerivative(req, res, record, 'layers');
  } catch (error) { reportUploadError(res, error); }
};

exports.getAiPsdImage = async (req, res) => {
  try {
    const asset = await Asset.findByPk(req.params.id);
    const context = asset?.aiRequestContext;
    if (!asset || asset.lifecycleState !== 'active' || !psd.canAnalyze(asset)) {
      throw psd.error('PSD composite is unavailable.', 404, 'PSD_DERIVATIVE_UNAVAILABLE');
    }
    if (context?.jobType !== 'psd_analysis' || context.id !== req.get('X-AI-Request-Id') || context.filename !== asset.filename ||
        req.get('X-AI-Source-Filename') !== asset.filename || context.contentVersionId !== asset.contentVersionId ||
        req.get('X-AI-Content-Version-Id') !== asset.contentVersionId) {
      throw psd.error('This PSD analysis request is outdated.', 409, 'PSD_SOURCE_CHANGED');
    }
    await streamPsdDerivative(req, res, asset, 'preview');
  } catch (error) { reportUploadError(res, error); }
};

// Browsers cannot render TIFF, so inline previews are converted to bounded PNGs.
let activeTiffPreviews = 0;
async function tiffPreview(key) {
  if (activeTiffPreviews >= 2) throw Object.assign(new Error('TIFF preview is busy. Try again.'), { status: 503 });
  activeTiffPreviews++;
  try {
    return await rasterPreview(await packages.readObject(key));
  } catch (error) {
    throw error.status ? error : Object.assign(new Error('This TIFF image could not be previewed.'), { status: 422 });
  } finally { activeTiffPreviews--; }
}

let activeTgaPreviews = 0;
async function tgaPreview(key) {
  if (activeTgaPreviews >= 2) throw Object.assign(new Error('TGA preview is busy. Try again.'), { status: 503 });
  activeTgaPreviews++;
  try {
    return await tgaImage(await packages.readObject(key))
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } finally { activeTgaPreviews--; }
}

exports.getAiRasterImage = async (req, res) => {
  try {
    const asset = await Asset.findByPk(req.params.id);
    if (!asset || ![TGA_MIME, 'image/tiff'].includes(asset.mimetype) || (asset.lifecycleState && asset.lifecycleState !== 'active')) {
      return res.status(404).json({ message: 'Raster asset not found.' });
    }
    if (req.get('X-AI-Source-Filename') !== asset.filename) return res.status(409).json({ message: 'Asset source changed.' });
    await streamFile(res, asset.filename, asset.mimetype, asset.originalname);
  } catch (error) { reportUploadError(res, error); }
};


function workspaceAssetScope(req) {
  return workspaceAssetWhere(req.user);
}

// Create a new version for an asset
exports.createVersion = async (req, res) => {
  const writtenKeys = [];
  let committed = false;
  try {
    const version = await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw Object.assign(new Error('Asset not found'), { status: 404 });
      if (!canManageAsset(req.user, asset)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
      await edits.guard(asset, req, transaction);
      const version = await preserveCurrent(asset, req, transaction, writtenKeys, { note: versionText(req.body?.changeLog, 500, 'Version note') });
      await edits.finish(asset, req, transaction, 'asset.snapshot_created', req.auditBefore, { details: { versionId: version.id, versionNumber: version.versionNumber } });
      return version;
    });
    committed = true;
    res.status(201).json({ message: 'Version created successfully', version: versionResponse(version) });
  } catch (error) {
    if (!committed) try { await packages.removeObjects(writtenKeys); } catch (cleanupError) { logger.error(cleanupError); }
    reportUploadError(res, error);
  }
};

// Changes the note or milestone of the file in use ("current") or of an earlier version. Nothing is copied.
exports.updateVersionNote = async (req, res) => {
  try {
    const target = String(req.params.versionId);
    if (target !== 'current' && !/^\d+$/.test(target)) return res.status(404).json({ message: 'Version not found' });
    const note = versionText(req.body?.note, 500, 'Version note');
    const milestone = versionText(req.body?.milestone, 60, 'Milestone');
    let edit;
    const result = await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw Object.assign(new Error('Asset not found'), { status: 404 });
      if (!canManageAsset(req.user, asset)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
      await edits.guard(asset, req, transaction);
      let version = null;
      if (target === 'current') {
        asset.versionNote = note; asset.versionMilestone = milestone;
        await asset.save({ transaction });
      } else {
        version = await Version.findOne({ where: { id: target, assetId: asset.id }, transaction, lock: transaction.LOCK.UPDATE });
        if (!version) throw Object.assign(new Error('Version not found'), { status: 404 });
        version.changeLog = note; version.milestone = milestone;
        await version.save({ transaction });
      }
      edit = await edits.finish(asset, req, transaction, 'asset.version_note_changed', req.auditBefore, { keepEditing: true,
        details: { current: !version, versionId: version?.id ?? null, versionNumber: version?.versionNumber ?? null, note, milestone } });
      return { asset, version };
    });
    const [version] = result.version ? await versionsWithUsernames([result.version]) : [null];
    res.json({ ...edit, versionNote: result.asset.versionNote ?? null, versionMilestone: result.asset.versionMilestone ?? null, version });
  } catch (error) { reportUploadError(res, error); }
};

const FILE_METADATA_KEYS = ['ai', 'media', 'technical', 'textAnalysis', 'videoJobId', 'spriteSheet', 'spriteSheetAnalysis', 'pdf'];

// Makes an earlier version the file in use again. The current file is first kept in history, like a replacement,
// so nothing is lost. Organisation metadata stays; file details and AI results come from the restored version.
exports.restoreVersion = async (req, res) => {
  const writtenKeys = [];
  let committed = false;
  try {
    if (!/^\d+$/.test(String(req.params.versionId))) return res.status(404).json({ message: 'Version not found' });
    const note = versionText(req.body?.note, 500, 'Version note');
    const result = await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw Object.assign(new Error('Asset not found'), { status: 404 });
      if (!canManageAsset(req.user, asset)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
      await edits.guard(asset, req, transaction, { file: true });
      const source = await Version.findOne({ where: { id: req.params.versionId, assetId: asset.id }, transaction });
      if (!source) throw Object.assign(new Error('Version not found'), { status: 404 });
      const preserved = await preserveCurrent(asset, req, transaction, writtenKeys, { note: asset.versionNote ?? null, milestone: asset.versionMilestone ?? null });
      await videoJobs.supersede(asset, transaction);
      const pick = (metadata, fileFields) => Object.fromEntries(Object.entries(metadata || {}).filter(([key]) => FILE_METADATA_KEYS.includes(key) === fileFields));
      const { videoJobId: _job, ...restoredFile } = pick(source.metadata, true);
      asset.filename = source.fileName; asset.path = source.fileName;
      asset.originalname = source.originalName; asset.mimetype = source.mimeType; asset.size = source.size;
      asset.packageManifest = source.packageManifest || null; asset.uploadedAt = new Date();
      asset.metadata = { ...pick(asset.metadata, false), ...restoredFile };
      asset.aiRequestContext = null; asset.pendingAiResult = null; asset.currentAiJobId = null;
      asset.versionNote = note || `Restored from v${source.versionNumber}.`; asset.versionMilestone = null;
      if (!edits.enabled()) {
        asset.contentVersionId = source.contentVersionId || (asset.contentVersionId ? crypto.randomUUID() : null);
        asset.fileSubmittedBy = req.user.id; asset.fileSubmittedAt = asset.uploadedAt;
      }
      await asset.save({ transaction });
      const job = videoJobs.isVideo(asset) && asset.metadata.media ? await videoJobs.create(asset, req.user.id, transaction) : null;
      // Reusing the version's content ID keeps results bound to that content (PDF text, PSD layers, sprite sheets) valid.
      await edits.finish(asset, req, transaction, 'asset.version_restored', req.auditBefore, { file: true, nextContentVersionId: source.contentVersionId || undefined,
        details: { restoredVersionId: source.id, restoredVersionNumber: source.versionNumber, preservedVersionId: preserved.id, versionNumber: preserved.versionNumber } });
      return { asset, preserved, job, reanalyse: !source.contentVersionId };
    });
    committed = true;
    // A version saved before content IDs existed is analysed again, because its results are not bound to its content.
    const processing = result.job ? (await videoJobs.dispatch(result.job), { jobId: result.job.id, status: result.job.status })
      : result.reanalyse ? await queueAsset(result.asset) : { status: 'not-applicable' };
    const [version] = await versionsWithUsernames([result.preserved]);
    res.json({ message: 'Version restored', asset: assetResponse(result.asset), version, processing });
  } catch (error) {
    if (!committed) try { await packages.removeObjects(writtenKeys); } catch (cleanupError) { logger.error(cleanupError); }
    reportUploadError(res, error);
  }
};

// Get version history for an asset
exports.getVersionHistory = async (req, res) => {
  try {
    const assetId = req.params.id;
    const asset = await Asset.findByPk(assetId);
    if (!asset) {
      return res.status(404).json({ message: 'Asset not found' });
    }
    const versions = await Version.findAll({
      where: { assetId: asset.id },
      order: [['versionNumber', 'ASC']],
      attributes: ['id', 'versionNumber', 'fileName', 'originalName', 'mimeType', 'size', 'createdAt', 'createdBy', 'changeLog', 'milestone', 'packageManifest', 'metadata', 'contentVersionId', 'baseContentVersionId', 'submittedBy', 'submittedAt']
    });
    res.json(await versionsWithUsernames(versions));
  } catch (error) {
    logger.error(error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Get a specific version by ID
exports.getVersion = async (req, res) => {
  try {
    const { id, versionId } = req.params;
    const version = await Version.findOne({
      where: { id: versionId, assetId: id },
      attributes: ['id', 'versionNumber', 'fileName', 'originalName', 'mimeType', 'size', 'createdAt', 'createdBy', 'changeLog', 'milestone', 'packageManifest', 'metadata', 'contentVersionId', 'baseContentVersionId', 'submittedBy', 'submittedAt']
    });
    if (!version) {
      return res.status(404).json({ message: 'Version not found' });
    }
    const [result] = await versionsWithUsernames([version]);
    res.json(result);
  } catch (error) {
    logger.error(error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Preview only the version's main file. Query parameters cannot turn this into a download or ZIP.
exports.previewVersion = async (req, res) => {
  try {
    const version = await Version.findOne({ where: { id: req.params.versionId, assetId: req.params.id } });
    if (!version) return res.status(404).json({ message: 'Version not found' });
    if (psd.isPsdAsset(version)) return await streamPsdDerivative(req, res, version, 'preview');
    if (blend.isBlendAsset(version)) return await streamBlendPreview(res, version);
    if (needsProtectedPreview(req) && isProtectableImage(version.originalName, version.mimeType)) {
      return await sendProtectedPreview(req, res, version.fileName, version.originalName, version.mimeType, { pixelArt: Boolean(version.metadata?.spriteSheet) });
    }
    await streamFile(res, version.fileName, version.mimeType, version.originalName, 'inline', { size: version.size });
  } catch (error) { reportUploadError(res, error); }
};

// Download a specific version
exports.downloadVersion = async (req, res) => {
  let endDownload;
  try {
    const version = await Version.findOne({ where: { id: req.params.versionId, assetId: req.params.id } });
    if (!version) return res.status(404).json({ message: 'Version not found' });
    const asset = await Asset.findByPk(req.params.id);
    if (edits.enabled()) endDownload = await beginDownload(req, res, asset, { versionId: version.id, versionNumber: version.versionNumber, contentVersionId: version.contentVersionId, format: version.packageManifest && req.query.main !== 'true' ? 'package' : 'file' });
    if (res.destroyed) return;
    // An older version downloads under the asset's current name with that version's own extension.
    const name = asset ? downloadName(asset, version.originalName) : version.originalName;
    if (version.packageManifest && req.query.main !== 'true') return await packages.streamPackage(res, version.packageManifest, name);
    await streamFile(res, version.fileName, version.mimeType, name, 'attachment');
  } catch (error) { if (endDownload) await endDownload('failed').catch(logger.error); reportUploadError(res, error); }
};
// Search assets with filtering and pagination
// Document hits are listed first; coverage tells the UI which pages were searchable.
function withDocumentMatches(result, document, asset) {
  if (!document) return result;
  const pages = document.pages.map(page => ({ kind: 'document', pageNumber: page.pageNumber, value: page.snippet, ...(page.highlight && { highlight: page.highlight }) }));
  const text = asset.metadata?.pdf?.text;
  return { ...result, matches: [...pages, ...result.matches].slice(0, 5), matchCount: result.matchCount + document.matchedPages,
    documentMatches: { pages: document.pages, matchedPages: document.matchedPages,
      scannedPages: text?.scannedPages?.length || 0, pageCount: asset.metadata?.pdf?.pageCount || null, limitReached: text?.limitReached || null } };
}

// Search-page suggestions for asset names and tags in the current workspace (see utils/searchSuggest.js).
exports.suggestAssets = async (req, res) => {
  try {
    const { status, body } = await require('../utils/searchSuggest').suggest(sequelize, req.query, workspaceAssetScope(req));
    return res.status(status).json(body);
  } catch (error) {
    logger.error(error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Uploaders who still have assets in the current library, so former members stay searchable until their last asset is gone.
exports.listCreators = async (req, res) => {
  try {
    const rows = await Asset.findAll({ where: workspaceAssetScope(req), attributes: ['userId'], group: ['userId'], raw: true });
    const ids = [...new Set(rows.map(row => row.userId).filter(id => id != null))];
    if (!ids.length) return res.json({ creators: [] });
    const [usernames, memberships] = await Promise.all([
      usernamesById(ids),
      TeamMember.findAll({ where: { teamId: req.user.workspaceId, userId: ids }, attributes: ['userId'], raw: true })
    ]);
    const members = new Set(memberships.map(row => row.userId));
    const creators = ids.map(id => ({ id, username: usernames.get(id) ?? `Member #${id}`, member: members.has(id) }))
      .sort((a, b) => a.username.localeCompare(b.username));
    res.json({ creators });
  } catch (error) {
    logger.error(error);
    res.status(500).json({ message: 'Creators could not be loaded.' });
  }
};

exports.searchAssets = async (req, res) => {
  try {
    const { 
      filename, 
      metadata, 
      category,
      aiTag,
      tags, 
      type, 
      date, 
      uploadedFrom,
      uploadedBefore,
      creator,
      q,
      documentContent,
      sort,
      direction,
      folderId,
      subfolders,
      page = 1,
      pageSize = 10 
    } = req.query;

    // Validate pagination parameters
    const pageNum = Math.max(1, parseInt(page));
    const size = Math.min(100, Math.max(1, parseInt(pageSize)));
    const offset = (pageNum - 1) * size;
    const limit = size;

    if (documentContent !== undefined && (typeof documentContent !== 'string' || documentContent.length > 200)) {
      return res.status(400).json({ message: 'Document content search must be at most 200 characters.' });
    }
    if (category !== undefined && (typeof category !== 'string' || category.length > 80)) {
      return res.status(400).json({ message: 'Category must be at most 80 characters.' });
    }
    const where = buildAssetSearchWhere({ filename, metadata, category, aiTag, q, type, date, uploadedFrom, uploadedBefore, documentContent });
    where[Op.and] = [...(where[Op.and] || []), workspaceAssetScope(req)];
    // folderId "unfiled" lists assets in no folder; a folder ID lists that folder, and with subfolders=true its whole subtree.
    if (folderId !== undefined && folderId !== '') {
      if (folderId === 'unfiled') where.folderId = null;
      else {
        const root = positiveId(folderId);
        if (!root) return res.status(400).json({ message: 'Choose a valid folder.' });
        const ids = [root];
        if (subfolders === 'true') {
          const all = await Folder.findAll({ where: { workspaceId: req.user.workspaceId }, attributes: ['id', 'parentId'], raw: true });
          for (let index = 0; index < ids.length; index += 1) all.filter(folder => folder.parentId === ids[index]).forEach(folder => ids.push(folder.id));
        }
        where.folderId = { [Op.in]: ids };
      }
    }

    const tagArray = tags ? tags.split(',').map(tag => tag.trim()).filter(Boolean) : [];
    const include = [];
    if (tagArray.length) {
      include.push({
        model: Tag,
        as: 'tags',
        where: { [Op.or]: tagArray.map(tag => ({ name: { [Op.iLike]: substringPattern(tag) } })) }
      });
    }
    if (creator) {
      if (!isNaN(creator)) {
        // Treat as user ID
        include.push({
          model: User,
          as: 'uploader',
          where: { id: parseInt(creator) }
        });
      } else {
        // Treat as username substring match
        include.push({
          model: User,
          as: 'uploader',
          where: { username: { [Op.iLike]: `%${creator}%` } }
        });
      }
    }

    const explicitOrder = assetSearchOrder(sort, direction);
    const rankByAi = !explicitOrder && Boolean(q?.trim());
    // Use findAndCountAll for pagination with total count
    const result = await Asset.findAndCountAll({
      where: where,
      include: include,
      distinct: true, // To avoid duplicate assets due to joins
      limit: limit,
      offset: offset,
      order: explicitOrder || (rankByAi ? aiRelevanceOrder() : assetSearchOrder('newest')),
      replacements: { ...(rankByAi && { assetAiRelevance: q.trim() }), ...documentContentReplacements(documentContent) }
    });
    const documentMatches = await findDocumentMatches(sequelize, result.rows.map(asset => asset.id), documentContent);
    
    const videoJobIds = result.rows.filter(asset => videoJobs.isVideo(asset) && asset.currentAiJobId).map(asset => asset.currentAiJobId);
    const videoStatuses = new Map(videoJobIds.length ? (await AssetAiJob.findAll({
      where: { id: videoJobIds }, attributes: ['id', 'status']
    })).map(job => [job.id, job.status]) : []);
    const explain = Boolean(filename?.trim() || metadata?.trim() || q?.trim() || aiTag?.trim() || tagArray.length || documentContent?.trim());
    const rows = result.rows.map(asset => {
      const { packageManifest, pendingAiResult: _pending, aiRequestContext: _request, ...value } = asset.toJSON();
      if (value.metadata?.technical?.type === 'font') {
        const { unicodeRanges: _ranges, ...technical } = value.metadata.technical;
        value.metadata = { ...value.metadata, technical };
      }
      const status = videoStatuses.get(value.currentAiJobId);
      return {
        ...value,
        ...(status && { processingStatus: status }),
        package: packages.packageSummary(packageManifest),
        ...(explain && withDocumentMatches(findAssetMatches(value, { filename, metadata, q, aiTag, tags: tagArray }), documentMatches.get(value.id), value))
      };
    });
    const count = result.count;

    res.json({
      totalItems: count,
      totalPages: Math.ceil(count / limit),
      currentPage: pageNum,
      pageSize: limit,
      data: rows
    });
  } catch (error) {
    if (error.code === 'INVALID_UPLOAD_DATE_RANGE') return res.status(400).json({ message: error.message });
    logger.error(error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Create an AI job (enqueue to Redis queue)
exports.createAiJob = async (req, res) => {
  try {
    const { assetId, jobType } = req.body;
    if (!assetId || !jobType) {
      return res.status(400).json({ message: "assetId and jobType are required" });
    }
    // Optional: check if asset exists
    const asset = await Asset.findByPk(assetId);
    if (!asset) {
      return res.status(404).json({ message: "Asset not found" });
    }
    if (!canManageAsset(req.user, asset)) return res.status(403).json({ message: ASSET_WRITE_DENIED });
    if (fontFormat(asset.originalname)) return res.status(400).json({ message: 'AI suggestions are not available for fonts.', code: 'AI_NOT_APPLICABLE' });
    if (blend.isBlendAsset(asset)) return res.status(400).json({ message: 'AI suggestions are not available for Blender files. Upload a GLB export for AI tagging.', code: 'AI_NOT_APPLICABLE' });
    if (videoJobs.isVideo(asset)) return await require('./videoJobsController').enqueue(req, res, assetId);
    if (edits.enabled() || usesAiReview(asset)) {
      const job = await sequelize.transaction(async transaction => {
        const current = await Asset.findByPk(assetId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!current) throw edits.fail('NOT_FOUND', 'Asset not found.', 404);
        await edits.guard(current, req, transaction);
        await quotas.ai(quotaDb(), req.user.id, transaction);
        const requestId = crypto.randomUUID();
        const mode = isAudio(current) ? audioMode(req.body.audioContentMode ?? current.metadata?.technical?.audioContentMode) : undefined;
        if (mode) current.metadata = { ...current.metadata, technical: { ...current.metadata?.technical, type: 'audio', audioContentMode: mode } };
        const spriteSheet = sprites.currentSpriteSheet(current);
        const pdf = isPdfAsset(current);
        const psdJob = psd.isPsdAsset(current) ? await psdJobInput(current) : null;
        current.aiRequestContext = { id: requestId, filename: current.filename, revision: current.revision, requestedBy: req.user.id,
          ...psdContext(psdJob),
          ...(spriteSheet && { contentVersionId: spriteSheet.sourceContentVersionId, spriteSheetHash: spriteSheet.configHash }),
          ...(pdf && { contentVersionId: current.contentVersionId, jobType: 'pdf_analysis' }) };
        current.pendingAiResult = null;
        await current.save({ transaction });
        if (edits.enabled()) await require('../services/auditService').createAuditService(quotaDb()).append({
          workspaceId: current.workspaceId, asset: current, actor: req.auditActor,
          action: 'asset.ai_requested', details: { requestId }
        }, transaction);
        return { assetId: current.id, jobType: psdJob ? 'psd_analysis' : pdf ? 'pdf_analysis' : jobType, requestId, sourceFilename: current.filename,
          ...(psdJob && { psd: psdJob }), ...(spriteSheet && { spriteSheet }),
          ...(pdf && { contentVersionId: current.contentVersionId }) };
      });
      const { psd: _psdInput, ...publicJob } = job;
      try { await quotas.enqueue(redisClient, job); }
      catch (error) {
        await recordAnalysisQueueFailure(asset, job.requestId).catch(logger.error);
        if (edits.enabled()) await require('../services/auditService').createAuditService(require('../models')).append({ workspaceId: req.user.workspaceId, asset, actor: req.auditActor, action: 'asset.ai_failed', result: 'failed', correlationId: job.requestId, details: { stage: 'queue', applied: false } }).catch(logger.error);
        return res.status(201).json({ message: 'The request could not be queued. Try again.', status: 'queue-failed', job: publicJob, editingSessionRetained: true });
      }
      return res.status(201).json({ message: 'AI suggestions requested. Apply them after processing.', job: publicJob, editingSessionRetained: true });
    }
    // Prepare job data
    const job = {
      assetId,
      jobType,
      sourceFilename: asset.filename,
      createdAt: new Date().toISOString(),
      // Optionally, add asset details if needed by the worker
      // For example, we could add the file path or metadata
    };
    // Push to Redis queue (we'll use a list as a queue)
    await sequelize.transaction(transaction => quotas.ai(quotaDb(), req.user.id, transaction));
    await quotas.enqueue(redisClient, job);
    res.status(201).json({ message: "AI job created", job });
  } catch (error) {
    logger.error(error);
    res.status(error.status || 500).json({ code: error.code, message: error.status ? error.message : 'Server error' });
  }
};

// Store AI job result (update asset metadata with AI-generated metadata)
exports.storeAiResult = async (req, res) => {
  try {
    const assetId = req.params.id;
    const { metadata } = req.body; // Expecting { metadata: { ... } }

    if (!metadata) {
      return res.status(400).json({ message: "Metadata is required" });
    }

    const asset = await sequelize.transaction(async transaction => {
    const asset = await Asset.findByPk(assetId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!asset) {
      throw Object.assign(new Error('Asset not found'), { status: 404 });
    }

    if (fontFormat(asset.originalname)) throw edits.fail('AI_NOT_APPLICABLE', 'AI suggestions are not available for fonts.', 400);
    if (videoJobs.isVideo(asset) || metadata.ai?.type === 'video' || metadata.ai?.videoTags) throw Object.assign(new Error('Video results require a current job ID and processing lease.'), { status: 409 });
    const spriteSheet = sprites.currentSpriteSheet(asset);
    if (!spriteSheet && metadata.ai?.clip?.spriteSheet) throw edits.fail('SPRITE_SHEET_CHANGED', 'The sprite sheet configuration changed.');


    const sourceFilename = req.get?.('X-AI-Source-Filename') || metadata.ai?.clip?.sourceFilename;
    if (sourceFilename && sourceFilename !== asset.filename) {
      throw Object.assign(new Error('The asset file changed while AI analysis was in progress. Request analysis for the current file.'), { status: 409 });
    }
    // AI-assisted naming travels with an image result but is stored on its own, beside the tags.
    let naming = null;
    if (metadata.ai && typeof metadata.ai === 'object' && !Array.isArray(metadata.ai) && 'usage' in metadata.ai) {
      const { usage: rawNaming, ...aiWithoutNaming } = metadata.ai;
      naming = normalizeNamingSuggestion(rawNaming, asset);
      metadata.ai = aiWithoutNaming;
    }
    if (edits.enabled() || usesAiReview(asset)) {
      if (asset.lifecycleState && asset.lifecycleState !== 'active') throw edits.fail('ASSET_TRASHED', 'Asset is not active.');
      if (!metadata.ai || typeof metadata.ai !== 'object' || Array.isArray(metadata.ai)) throw edits.fail('INVALID_AI_RESULT', 'An AI suggestions object is required.', 400);
      const context = asset.aiRequestContext;
      // Extracted PDF text belongs to the file version, so tag edits made while it is processed do not discard it.
      const currentRevision = context?.revision === asset.revision || (((isPdfAsset(asset) && context?.jobType === 'pdf_analysis') ||
        (psd.isPsdAsset(asset) && context?.jobType === 'psd_analysis')) &&
        Boolean(context.contentVersionId) && context.contentVersionId === asset.contentVersionId);
      if (!context || req.get('X-AI-Request-Id') !== context.id || context.filename !== asset.filename || !currentRevision) throw edits.fail('REVISION_CONFLICT', 'This AI result is outdated. Request suggestions again.');
      let ai = metadata.ai;
      const extension = keywordFormat(asset);
      if (psd.isPsdAsset(asset)) {
        const evidence = ai.clip?.psd;
        if (!psd.canAnalyze(asset) || ai.type !== 'image' || context.jobType !== 'psd_analysis' || sourceFilename !== asset.filename ||
            req.get('X-AI-Content-Version-Id') !== asset.contentVersionId || context.contentVersionId !== asset.contentVersionId ||
            evidence?.contentVersionId !== asset.contentVersionId || evidence?.processorVersion !== context.processorVersion ||
            evidence?.processorVersion !== psd.technicalOf(asset).processorVersion || evidence?.source !== 'embedded_composite' ||
            ai.clip?.vocabularyRevision !== context.vocabularyRevision || !['completed', 'failed'].includes(ai.clip?.status)) {
          throw psd.error('This PSD result does not match the current file or analysis request.', 409, 'PSD_SOURCE_CHANGED');
        }
        const imageTags = ai.clip.status === 'completed' && Array.isArray(ai.imageTags)
          ? [...new Set(ai.imageTags.filter(tag => typeof tag === 'string' && tag.trim() && tag.length <= 80))].slice(0, 5) : [];
        ai = { type: 'image', imageTags, clip: { status: ai.clip.status, sourceFilename, vocabularyRevision: context.vocabularyRevision,
          psd: { contentVersionId: asset.contentVersionId, processorVersion: evidence.processorVersion, source: evidence.source } } };
      } else if (spriteSheet) {
        const result = ai.clip?.spriteSheet;
        const sampledFrames = sprites.sampleFrames(spriteSheet);
        if (ai.type !== 'image' || context.contentVersionId !== spriteSheet.sourceContentVersionId || context.spriteSheetHash !== spriteSheet.configHash ||
            sourceFilename !== asset.filename || result?.sourceContentVersionId !== spriteSheet.sourceContentVersionId || result.configHash !== spriteSheet.configHash) {
          throw edits.fail('SPRITE_SHEET_CHANGED', 'The sprite sheet file or configuration changed.');
        }
        if (!['completed', 'no_visible_frames', 'failed'].includes(result.status) || !Array.isArray(result.sampledFrames) ||
            result.sampledFrames.length !== sampledFrames.length || result.sampledFrames.some((frame, i) => frame !== sampledFrames[i]) ||
            !Array.isArray(result.effectiveFrames) || result.effectiveFrames.length > sampledFrames.length || result.effectiveFrames.some(frame => !sampledFrames.includes(frame))) {
          throw edits.fail('INVALID_AI_RESULT', 'Invalid sprite sheet analysis evidence.', 400);
        }
        const analysis = { status: result.status, sampledFrames, effectiveFrames: [...new Set(result.effectiveFrames)],
          contentVersionId: spriteSheet.sourceContentVersionId, configHash: spriteSheet.configHash, aggregation: 'mean-across-visible-frames-v1' };
        ai = { type: 'image', imageTags: result.status === 'completed' && Array.isArray(ai.imageTags)
          ? [...new Set(ai.imageTags.filter(tag => typeof tag === 'string' && tag.trim() && tag.length <= 80))].slice(0, 5) : [], clip: ai.clip };
        asset.metadata = { ...asset.metadata, spriteSheetAnalysis: analysis };
      } else if (isPdfAsset(asset)) {
        if (ai.type !== 'pdf' || sourceFilename !== asset.filename || !asset.contentVersionId || !asset.workspaceId ||
            context.contentVersionId !== asset.contentVersionId || req.get('X-AI-Content-Version-Id') !== asset.contentVersionId) {
          throw edits.fail('REVISION_CONFLICT', 'This PDF analysis is outdated. Request suggestions again.');
        }
        const result = pdfAnalysis.normalizePdfResult(ai, req.body.content, { pageCount: asset.metadata?.technical?.pageCount,
          contentVersionId: asset.contentVersionId, sourceFilename: asset.filename });
        const previous = asset.metadata?.pdf?.contentVersionId === asset.contentVersionId ? asset.metadata.pdf : null;
        let info = result.info;
        if (info.text.status === 'failed') {
          // A failed re-run keeps the last extraction for this file version instead of clearing searchable text.
          if (previous?.text && previous.text.status !== 'failed') info = { ...info, text: previous.text, textRefresh: 'failed' };
        } else {
          // Extracted text is source content, not a model guess: it is published now and replaced atomically per file version.
          const where = { assetId: asset.id, contentVersionId: asset.contentVersionId };
          await AssetDocumentPage.destroy({ where, transaction });
          if (result.pages.length) await AssetDocumentPage.bulkCreate(result.pages.map((page, index) => ({ ...where,
            workspaceId: asset.workspaceId, sourceFilename: asset.filename, pageNumber: page.pageNumber, text: page.text,
            byteLength: page.byteLength, partial: info.text.lastPagePartial && index === result.pages.length - 1 })), { transaction });
        }
        asset.metadata = { ...asset.metadata, pdf: info };
        ai = result.info.visual.status === 'failed' && result.info.text.status === 'failed'
          ? { ...result.pendingAi, pdf: { ...result.pendingAi.pdf, status: 'failed' } } : result.pendingAi;
      } else if (extension) {
        if (ai.type !== 'text' || ai.analysis?.sourceFilename !== asset.filename || !TEXT_ANALYSIS_STATUSES.has(ai.analysis?.status)) {
          throw edits.fail('INVALID_AI_RESULT', 'Current text analysis status and source are required.', 400);
        }
        const analysis = { ...ai.analysis, format: extension === 'yml' ? 'yaml' : extension, contentVersionId: asset.contentVersionId };
        const keywords = ai.analysis.status === 'completed' && Array.isArray(ai.keywords)
          ? [...new Set(ai.keywords.filter(tag => typeof tag === 'string' && tag.trim() && tag.trim().length <= 80).map(tag => tag.trim()))].slice(0, 5) : [];
        ai = { type: 'text', analysis, keywords };
        const { ai: _legacyAi, ...existing } = asset.metadata || {};
        asset.metadata = { ...existing, textAnalysis: analysis };
      } else if (isAudio(asset)) {
        // Keep readable results independently of tag acceptance. Empty new results clear previous AI text.
        const { transcript, keywords, transcriptionStatus, transcriptionReason, audioClassificationStatus } = metadata.ai;
        asset.metadata = { ...asset.metadata, ai: { type: 'audio', transcript, keywords, transcriptionStatus, transcriptionReason, audioClassificationStatus } };
        // Transcript keywords join the sound tags as suggestions, without repeats and within the review limit.
        const soundTags = Array.isArray(ai.audioTags) ? ai.audioTags : [];
        ai = { ...ai, keywords: (Array.isArray(ai.keywords) ? ai.keywords : []).filter(word => !soundTags.includes(word)).slice(0, Math.max(0, MAX_AUDIO_SUGGESTIONS - soundTags.length)) };
      } else if (asset.metadata?.spriteSheetAnalysis && sprites.isPng(asset)) {
        const { spriteSheetAnalysis: _old, ...rest } = asset.metadata;
        asset.metadata = rest;
      }
      if (naming) asset.metadata = { ...asset.metadata, namingSuggestion: naming };
      asset.pendingAiResult = { metadata: { ai }, filename: asset.filename, revision: asset.revision, createdAt: new Date().toISOString() };
      asset.aiRequestContext = null;
      await asset.save({ transaction });
      if (edits.enabled()) {
        const failed = (ai.type === 'text' && ai.analysis?.status === 'failed') || ai.clip?.status === 'failed' || ai.pdf?.status === 'failed' ||
          (ai.type === 'audio' && ai.audioClassificationStatus === 'failed' && ai.transcriptionStatus === 'failed');
        await require('../services/auditService').createAuditService(require('../models')).append({ workspaceId: asset.workspaceId, asset,
          action: failed ? 'asset.ai_failed' : 'asset.ai_suggestions_ready', ...(failed && { result: 'failed' }),
          initiatorId: context.requestedBy, details: { requestId: context.id, applied: false } }, transaction);
      }
      return asset;
    }

    // Update the asset's metadata
    
    asset.metadata = {
      ...(asset.metadata || {}),
      ...metadata,
      ...(naming && { namingSuggestion: naming })
    };

    await asset.save({ transaction });
    return asset;
    });

    res.json({ message: "AI result stored successfully", asset });
  } catch (error) { reportUploadError(res, error); }
};
// Get dashboard statistics
exports.getDashboardStats = async (req, res) => {
  try {
    const [totalAssets, totalUsers, totalComments, recentUploads, recentUsers] = await Promise.all([
      Asset.count({ where: workspaceAssetScope(req) }),
      TeamMember.count({ where: { teamId: req.user.workspaceId } }),
      Comment.count({ include: [{ model: Asset, as: 'asset', where: workspaceAssetScope(req), attributes: [] }] }),
      Asset.findAll({
        where: workspaceAssetScope(req),
        order: [['uploadedAt', 'DESC']],
        limit: 5,
        attributes: ['id', 'filename', 'originalname', 'displayName', 'uploadedAt'],
        include: [{
          model: User,
          as: 'uploader',
          attributes: ['id', 'username']
        }]
      }),
      User.findAll({
        include: [{ model: TeamMember, as: 'teamMemberships', where: { teamId: req.user.workspaceId }, attributes: [] }],
        order: [['createdAt', 'DESC']],
        limit: 5,
        attributes: ['id', 'username', 'email', 'createdAt']
      })
    ]);

    res.json({
      totalAssets,
      totalUsers,
      totalComments,
      recentUploads,
      recentUsers
    });
  } catch (error) {
    logger.error(error);
    res.status(500).json({ message: 'Server error' });
  }
}

const SERVER_METADATA_KEYS = new Set(['ai', 'media', 'technical', 'textAnalysis', 'spriteSheet', 'spriteSheetAnalysis', 'videoJobId', 'currentAiJobId', 'pdf']);

// Organisation fields typed on the upload form. Saving them with the new asset keeps it at its first revision,
// so the AI result for that revision is still accepted. Server-owned and AI metadata are never taken from an upload.
function uploadFormMetadata(raw) {
  if (raw === undefined || raw === '') return {};
  let value;
  try { value = JSON.parse(raw); } catch { value = null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('Metadata must be a JSON object.'), { status: 400 });
  const fields = Object.entries(value).filter(([key, field]) => !SERVER_METADATA_KEYS.has(key) && (field === null || typeof field !== 'object'));
  // Same limits as the Metadata form: 3 standard fields plus up to 30 custom fields.
  if (fields.length > 33 || fields.some(([key, field]) => key.length > 60 || (typeof field === 'string' && field.length > 2000))) {
    throw Object.assign(new Error('Use at most 30 custom fields, with names up to 60 characters and values up to 2,000 characters.'), { status: 400 });
  }
  return Object.fromEntries(fields);
}

// The display name, prefix and suffix typed on the upload form. The original file name never changes; the prefix and
// suffix are kept so later AI naming suggestions can be built around them.
function uploadNaming(body = {}) {
  const text = (value, max, label) => {
    if (value == null || value === '') return '';
    // eslint-disable-next-line no-control-regex
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value) || value.length > max) {
      throw Object.assign(new Error(`${label} is not valid.`), { status: 400 });
    }
    return value.trim();
  };
  const prefix = text(body.namePrefix, 40, 'The name prefix');
  const suffix = text(body.nameSuffix, 40, 'The name suffix');
  if (/[\\/]/.test(prefix + suffix)) throw Object.assign(new Error('The name prefix and suffix cannot contain slashes.'), { status: 400 });
  const displayName = text(body.displayName, 200, 'The display name');
  return { displayName: displayName || null, affixes: prefix || suffix ? { prefix, suffix } : null };
}

exports.uploadAsset = async (req, res) => {
  const writtenKeys = [];
  let committed = false;
  try {
    const formMetadata = uploadFormMetadata(req.body?.metadata);
    const naming = uploadNaming(req.body);
    const folderId = await targetFolderId(req.body?.folderId, req.user.workspaceId);
    const prepared = await packages.prepareUpload(req);
    const asset = await sequelize.transaction(async transaction => {
      const record = await Asset.create({ filename: 'pending/' + crypto.randomUUID(),
        path: 'pending', originalname: prepared.main.originalname, mimetype: prepared.main.mimetype,
        size: prepared.main.size, userId: req.user.id, workspaceId: req.user.workspaceId, teamId: req.user.workspaceId, folderId,
        ...(naming.displayName && withOriginalExtension(naming.displayName, prepared.main.originalname) !== prepared.main.originalname
          && { displayName: withOriginalExtension(naming.displayName, prepared.main.originalname).slice(0, 200) }) }, { transaction });
      await quotas.check(quotaDb(), minioClient, BUCKET_NAME, req.user.workspaceId, packages.uploadBytes(prepared), transaction);
      const stored = await packages.persistUpload(prepared, req.user.workspaceId, record.id, writtenKeys);
      record.fileSubmittedBy = req.user.id;
      record.fileSubmittedAt = new Date();
      if (edits.enabled() || prepared.spriteSheet || ['pdf', 'psd', 'xlsx'].includes(prepared.format)) record.contentVersionId = crypto.randomUUID();
      record.filename = stored.filename; record.path = stored.filename; record.packageManifest = stored.manifest;
      if (req.videoMedia) record.metadata = { media: req.videoMedia };
      if (prepared.technical) record.metadata = { technical: { ...prepared.technical,
        ...(prepared.format === 'psd' && { sourceContentVersionId: record.contentVersionId }) } };
      if (prepared.spriteSheet) record.metadata = { ...record.metadata, spriteSheet: sprites.bindSpriteSheet(prepared.spriteSheet, record.contentVersionId) };
      if (Object.keys(formMetadata).length) record.metadata = { ...formMetadata, ...record.metadata };
      if (naming.affixes) record.metadata = { ...record.metadata, uploadNaming: naming.affixes };
      await record.save({ transaction });
      if (req.videoMedia) record.videoJob = await videoJobs.create(record, req.user.id, transaction);
      if (edits.enabled()) {
        const actor = await edits.service().actorFor(req.user, record, transaction);
        await require('../services/auditService').createAuditService(require('../models')).append({ workspaceId: record.workspaceId, asset: record, actor, action: 'asset.uploaded', after: { contentVersionId: record.contentVersionId }, details: { mediaType: record.mimetype } }, transaction);
      }
      return record;
    });
    committed = true;
    const processing = asset.videoJob ? (await videoJobs.dispatch(asset.videoJob), { jobId: asset.videoJob.id, status: asset.videoJob.status }) : await queueAsset(asset);
    res.status(201).json({ message: 'Asset uploaded successfully', asset: assetResponse(asset), processing });
  } catch (error) {
    if (!committed) try { await packages.removeObjects(writtenKeys); } catch (cleanupError) { logger.error(cleanupError); }
    reportUploadError(res, error);
  }
};



// A folder path such as "Models / Characters" for audit records; null is "Unfiled".
async function folderPath(folderId, transaction) {
  const names = [];
  let current = folderId ? await Folder.findByPk(folderId, { transaction }) : null;
  while (current && names.length < 10) {
    names.unshift(current.name);
    current = current.parentId ? await Folder.findByPk(current.parentId, { transaction }) : null;
  }
  return names.length ? names.join(' / ') : 'Unfiled';
}

// The folder for a move or an upload: empty or "unfiled" means unfiled; anything else must be a folder in this workspace.
async function targetFolderId(value, workspaceId, transaction) {
  if (value == null || value === '' || value === 'unfiled') return null;
  const id = positiveId(value);
  const folder = id ? await Folder.findOne({ where: { id, workspaceId }, transaction }) : null;
  if (!folder) throw Object.assign(new Error('That folder no longer exists. Refresh and try again.'), { status: 404, code: 'FOLDER_NOT_FOUND' });
  return folder.id;
}

// Where an asset is filed is organisation, not content: moving needs no edit session and does not change the revision,
// so it never conflicts with someone editing the asset. Only the uploader or an Owner may move it.
async function moveAsset(assetId, folderId, req, transaction) {
  const asset = await Asset.findOne({ where: { id: assetId, ...workspaceAssetScope(req) }, transaction, lock: transaction.LOCK.UPDATE });
  if (!asset) throw Object.assign(new Error('This asset is no longer in the library.'), { status: 404, code: 'NOT_FOUND' });
  if (!canManageAsset(req.user, asset)) throw Object.assign(new Error('Only the uploader or a workspace owner can move this asset.'), { status: 403, code: 'ASSET_WRITE_DENIED' });
  const from = asset.folderId ?? null;
  if (from === folderId) return 'unchanged';
  asset.folderId = folderId;
  await asset.save({ transaction, fields: ['folderId'] });
  if (edits.enabled()) {
    const actor = await edits.service().actorFor(req.user, asset, transaction);
    await require('../services/auditService').createAuditService(require('../models')).append({ workspaceId: asset.workspaceId, asset, actor, action: 'asset.moved',
      before: { folder: await folderPath(from, transaction) }, after: { folder: await folderPath(folderId, transaction) }, details: { fromFolderId: from, toFolderId: folderId } }, transaction);
  }
  return 'moved';
}

exports.moveToFolder = async (req, res) => {
  try {
    const status = await sequelize.transaction(async transaction => {
      const folderId = await targetFolderId(req.body?.folderId, req.user.workspaceId, transaction);
      return moveAsset(req.params.id, folderId, req, transaction);
    });
    res.json({ status });
  } catch (error) { reportUploadError(res, error); }
};

// Moves several assets into one folder; each result says whether it moved, was already there, or was skipped and why.
exports.bulkMove = async (req, res) => {
  try {
    const ids = bulkIds(req.body);
    const folderId = await targetFolderId(req.body?.folderId, req.user.workspaceId);
    const results = [];
    for (const id of ids) {
      try {
        results.push({ id, status: await sequelize.transaction(transaction => moveAsset(id, folderId, req, transaction)) });
      } catch (error) {
        if (!error.status) logger.error(error);
        results.push({ id, status: 'skipped', code: error.code, message: error.status ? error.message : 'This asset could not be moved.' });
      }
    }
    res.json({ results, moved: results.filter(result => result.status === 'moved').length });
  } catch (error) { reportUploadError(res, error); }
};

// Names who holds an asset's edit lock, so a refused deletion says who to wait for.
async function lockHolderMessage(assetId, user) {
  const session = await require('../models').AssetEditSession.findOne({ where: { assetId } });
  if (!session) return 'Someone is editing this asset.';
  if (Number(session.holderUserId) === Number(user.id)) return 'You have an editing session open for this asset. Finish or cancel it on the asset page first.';
  const holder = await User.findByPk(session.holderUserId, { attributes: ['username'] });
  return `${holder?.username || 'Another member'} is editing this asset.`;
}

const BULK_LIMIT = 50;
const BULK_DOWNLOAD_BYTES = 500 * 1024 * 1024;
const bulkFail = (message, status = 400) => Object.assign(new Error(message), { status });
function bulkIds(body) {
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.map(id => positiveId(id)).filter(Boolean))] : [];
  if (!ids.length) throw bulkFail('Choose at least one asset.');
  if (ids.length > BULK_LIMIT) throw bulkFail(`Choose at most ${BULK_LIMIT} assets at a time.`);
  return ids;
}
// A ZIP entry name from the asset's display name, keeping the original extension and no path characters.
function zipEntryName(asset) {
  return downloadName(asset);
}

// Which of the given assets someone is editing right now, so a bulk action can say so before it runs.
exports.bulkLockStatus = async (req, res) => {
  try {
    const ids = bulkIds(req.body);
    const models = require('../models');
    const inLibrary = (await Asset.findAll({ where: { id: ids, ...workspaceAssetScope(req) }, attributes: ['id'] })).map(asset => asset.id);
    const sessions = inLibrary.length ? await models.AssetEditSession.findAll({ where: { assetId: inLibrary, expiresAt: { [Op.gt]: new Date() } }, attributes: ['assetId', 'holderUserId'] }) : [];
    const names = await usernamesById(sessions.map(session => session.holderUserId));
    res.json({ locks: sessions.map(session => ({ id: session.assetId, own: Number(session.holderUserId) === Number(req.user.id), holderName: names.get(session.holderUserId) || 'Another member' })) });
  } catch (error) { reportUploadError(res, error); }
};

// A ZIP path segment from a folder name, with no characters that are unsafe in file names.
// eslint-disable-next-line no-control-regex
const zipSegment = value => String(value || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'folder';
// Content-Disposition for a download name that may contain non-ASCII characters.
function attachmentHeader(name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// Streams assets as one ZIP. entries are { asset, dir }, where dir is "" or a folder path ending in "/";
// emptyDirs are kept as empty folders. Every asset's download is recorded in the audit log like a single download.
async function sendZip(req, res, entries, zipName, emptyDirs = []) {
  res.setMaxListeners(entries.length * 2 + 10);
  for (const { asset } of entries) await beginDownload(req, res, asset, { contentVersionId: asset.contentVersionId, format: 'bulk' });
  const zip = new yazl.ZipFile();
  const streams = new Set();
  const used = new Set();
  // Names are unique within each folder of the ZIP: "name (2).ext".
  const unique = (dir, name) => {
    const extension = path.extname(name);
    let candidate = name;
    for (let copy = 2; used.has((dir + candidate).toLowerCase()); copy += 1) candidate = `${path.basename(name, extension)} (${copy})${extension}`;
    used.add((dir + candidate).toLowerCase());
    return dir + candidate;
  };
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', attachmentHeader(zipName));
  res.setHeader('Cache-Control', 'private, no-store');
  zip.on('error', error => res.destroy(error));
  zip.outputStream.on('error', error => { if (!res.destroyed) res.destroy(error); });
  res.once('close', () => { streams.forEach(stream => stream.destroy()); zip.outputStream.destroy(); });
  for (const dir of emptyDirs) zip.addEmptyDirectory(dir);
  for (const { asset, dir } of entries) {
    const name = zipEntryName(asset);
    // A model package becomes a folder with all of its files.
    if (asset.packageManifest) await packages.addPackageFiles(zip, asset.packageManifest, unique(dir, path.basename(name, path.extname(name))) + '/', streams);
    else packages.addObject(zip, asset.filename, unique(dir, name), Number(asset.size) || undefined, streams);
  }
  zip.outputStream.pipe(res);
  zip.end();
}

// The display names already used in each of the given folders (null for unfiled), so an upload can warn before it
// adds a second asset with the same name to a folder.
exports.folderNames = async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.folderIds) ? req.body.folderIds.slice(0, 200) : [];
    const wantUnfiled = raw.some(value => value == null || value === '' || value === 'unfiled');
    const ids = [...new Set(raw.map(value => positiveId(value)).filter(Boolean))];
    if (!ids.length && !wantUnfiled) return res.json({ folders: [] });
    const scope = [...(ids.length ? [{ folderId: { [Op.in]: ids } }] : []), ...(wantUnfiled ? [{ folderId: null }] : [])];
    const assets = await Asset.findAll({ where: { [Op.and]: [workspaceAssetScope(req), { [Op.or]: scope }] }, attributes: ['id', 'folderId', 'displayName', 'originalname'], raw: true });
    const folders = [...ids, ...(wantUnfiled ? [null] : [])].map(folderId => ({ folderId,
      names: assets.filter(asset => (asset.folderId ?? null) === folderId).map(asset => ({ assetId: asset.id, name: asset.displayName || asset.originalname })) }));
    res.json({ folders });
  } catch (error) { reportUploadError(res, error); }
};

// The assets of one upload with their current naming suggestions, so the suggested names can be reviewed together.
exports.namingReview = async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(id => positiveId(id)).filter(Boolean))].slice(0, 50) : [];
    if (!ids.length) throw bulkFail('Choose at least one asset.');
    const assets = await Asset.findAll({ where: { id: ids, ...workspaceAssetScope(req) } });
    const byId = new Map(assets.map(asset => [asset.id, asset]));
    res.setHeader?.('Cache-Control', 'private, no-store');
    res.json({
      assets: ids.filter(id => byId.has(id)).map(id => {
        const asset = byId.get(id);
        const naming = asset.metadata?.namingSuggestion;
        return { ...assetResponse(asset, req.user), namingSuggestion: naming && naming.sourceFilename === asset.filename ? naming : null };
      }),
      missing: ids.filter(id => !byId.has(id))
    });
  } catch (error) { reportUploadError(res, error); }
};

// Downloads several assets as one ZIP.
exports.bulkDownload = async (req, res) => {
  try {
    const ids = bulkIds(req.body);
    const assets = await Asset.findAll({ where: { id: ids, ...workspaceAssetScope(req) } });
    if (assets.length !== ids.length) throw bulkFail('Some selected assets are no longer in the library. Refresh and try again.', 404);
    const total = assets.reduce((sum, asset) => sum + Number(asset.packageManifest?.totalSize || asset.size || 0), 0);
    if (total > BULK_DOWNLOAD_BYTES) throw bulkFail('The selected assets add up to more than 500 MB. Download fewer at a time.', 413);
    await sendZip(req, res, assets.map(asset => ({ asset, dir: '' })), `aether-assets-${assets.length}.zip`);
  } catch (error) { reportUploadError(res, error); }
};

const FOLDER_DOWNLOAD_LIMIT = 500;
// Downloads a folder and all of its subfolders as one ZIP named after the folder, keeping the subfolder structure.
// Only assets in the library count; ones in the recycle bin are left out.
exports.folderDownload = async (req, res) => {
  try {
    const rootId = positiveId(req.params.folderId);
    const all = await Folder.findAll({ where: { workspaceId: req.user.workspaceId }, attributes: ['id', 'parentId', 'name'], raw: true });
    const root = all.find(folder => folder.id === rootId);
    if (!root) throw bulkFail('That folder no longer exists. Refresh and try again.', 404);
    // Each folder's path inside the ZIP, relative to the downloaded folder (a Map visits entries added while iterating).
    const dirs = new Map([[root.id, '']]);
    for (const [id, dir] of dirs) all.filter(folder => folder.parentId === id).forEach(folder => dirs.set(folder.id, `${dir}${zipSegment(folder.name)}/`));
    const assets = await Asset.findAll({ where: { ...workspaceAssetScope(req), folderId: { [Op.in]: [...dirs.keys()] } } });
    if (!assets.length) throw bulkFail('This folder has no assets to download.', 400);
    if (assets.length > FOLDER_DOWNLOAD_LIMIT) throw bulkFail(`This folder has more than ${FOLDER_DOWNLOAD_LIMIT} assets. Download a subfolder instead.`, 413);
    const total = assets.reduce((sum, asset) => sum + Number(asset.packageManifest?.totalSize || asset.size || 0), 0);
    if (total > BULK_DOWNLOAD_BYTES) throw bulkFail('This folder adds up to more than 500 MB. Download a subfolder instead.', 413);
    const filled = [...new Set(assets.map(asset => dirs.get(asset.folderId)))];
    const emptyDirs = [...dirs.values()].filter(dir => dir && !filled.some(used => used.startsWith(dir)));
    await sendZip(req, res, assets.map(asset => ({ asset, dir: dirs.get(asset.folderId) })), `${zipSegment(root.name)}.zip`, emptyDirs);
  } catch (error) { reportUploadError(res, error); }
};

// Moves several assets to the recycle bin one at a time, with the same rules as a single move:
// only assets this member may delete, a reason for other members' assets, and none that someone else is editing.
exports.bulkTrash = async (req, res) => {
  try {
    if (!edits.enabled()) return res.status(409).json({ message: 'The recycle bin is currently unavailable.' });
    const ids = bulkIds(req.body);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const lifecycle = require('../services/assetLifecycle').createLifecycleService(require('../models'));
    const inLibrary = new Set((await Asset.findAll({ where: { id: ids, ...workspaceAssetScope(req) }, attributes: ['id'] })).map(asset => asset.id));
    const results = [];
    for (const id of ids) {
      if (!inLibrary.has(id)) { results.push({ id, status: 'skipped', message: 'This asset is no longer in the library.' }); continue; }
      try {
        const cycle = await lifecycle.trash(id, req.user, {}, reason);
        results.push({ id, status: 'trashed', cycleId: cycle.id });
      } catch (error) {
        if (!error.status) logger.error(error);
        const message = error.code === 'ASSET_LOCKED' ? await lockHolderMessage(id, req.user).catch(() => error.message)
          : error.status ? error.message : 'This asset could not be moved.';
        results.push({ id, status: 'skipped', code: error.code, message });
      }
    }
    res.json({ results, trashed: results.filter(result => result.status === 'trashed').length });
  } catch (error) { reportUploadError(res, error); }
};

exports.downloadAsset = async (req, res) => {
  let endDownload;
  try {
    const asset = await Asset.findByPk(req.params.id);
    if (!asset) return res.status(404).json({ message: 'Asset not found' });
    endDownload = await beginDownload(req, res, asset, { contentVersionId: asset.contentVersionId, format: asset.packageManifest && req.query.main !== 'true' ? 'package' : 'file' });
    if (res.destroyed) return;
    // Downloads use the display name, so a renamed asset arrives under its new name (the file itself is unchanged).
    if (asset.packageManifest && req.query.main !== 'true') return await packages.streamPackage(res, asset.packageManifest, downloadName(asset));
    await streamFile(res, asset.filename, asset.mimetype, downloadName(asset), 'attachment');
  } catch (error) { if (endDownload) await endDownload('failed').catch(logger.error); reportUploadError(res, error); }
};

exports.deleteAsset = async (req, res) => {
  if (edits.enabled()) {
    try {
      const cycle = await require('../services/assetLifecycle').createLifecycleService(require('../models')).trash(req.params.id, req.user, edits.credentials(req), req.body?.reason);
      return res.json({ message: 'Asset moved to the recycle bin.', cycle });
    } catch (error) {
      if (error.code === 'ASSET_LOCKED') error.message = await lockHolderMessage(req.params.id, req.user).catch(() => error.message);
      return reportUploadError(res, error);
    }
  }
  if (req.body?.recycleBinOnly === true) return res.status(409).json({ message: 'The recycle bin is currently unavailable.' });
  try {
    let relatedJobs = [];
    await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw Object.assign(new Error('Asset not found'), { status: 404 });
      if (!canDeleteAsset(req.user, asset)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
      await edits.guard(asset, req, transaction, { deletion: true });
      const versions = await Version.findAll({ where: { assetId: asset.id }, transaction });
      relatedJobs = await AssetAiJob.findAll({ where: { assetId: asset.id }, transaction, lock: transaction.LOCK.UPDATE });
      for (const job of relatedJobs) await job.update({ status: 'cancelled', finishedAt: new Date(), leaseExpiresAt: null }, { transaction });
      await packages.removeObjects([...packages.objectKeys(asset), ...versions.flatMap(packages.objectKeys), ...relatedJobs.map(job => job.sourceFilename)]);
      await Version.destroy({ where: { assetId: asset.id }, transaction });
      await AssetDocumentPage.destroy({ where: { assetId: asset.id }, transaction });
      await asset.destroy({ transaction });
    });
    for (const job of relatedJobs) try { await videoJobs.cleanup(job); } catch (error) { logger.error(error); }
    res.json({ message: 'Asset deleted successfully' });
  } catch (error) { reportUploadError(res, error); }
};

exports.previewAsset = async (req, res) => {
  try {
    const asset = req.recycleBinAsset || await Asset.findByPk(req.params.id);
    if (!asset) return res.status(404).json({ message: 'Asset not found' });
    if (psd.isPsdAsset(asset)) return await streamPsdDerivative(req, res, asset, 'preview');
    if (blend.isBlendAsset(asset)) return await streamBlendPreview(res, asset);
    if (needsProtectedPreview(req) && isProtectableImage(asset.originalname, asset.mimetype)) {
      return await sendProtectedPreview(req, res, asset.filename, asset.originalname, asset.mimetype, { pixelArt: Boolean(sprites.currentSpriteSheet(asset)) });
    }
    await streamFile(res, asset.filename, asset.mimetype, asset.originalname, 'inline', { size: asset.size });
  } catch (error) { reportUploadError(res, error); }
};

exports.assetThumbnail = async (req, res) => {
  const abort = new AbortController();
  const close = () => abort.abort();
  res.once('close', close);
  try {
    const asset = await Asset.findByPk(req.params.id);
    if (!asset) return res.status(404).json({ message: 'Asset not found.' });
    const video = videoJobs.isVideo(asset);
    let source = asset.filename;
    if (video) {
      const job = asset.currentAiJobId && await AssetAiJob.findByPk(asset.currentAiJobId);
      const frame = job?.output?.frames?.[0];
      if (job?.status !== 'succeeded' || String(job.assetId) !== String(asset.id)
          || job.workspaceId !== asset.workspaceId || job.sourceFilename !== asset.filename || !frame?.key) {
        return res.status(404).json({ message: 'Video thumbnail is unavailable.' });
      }
      source = frame.key;
    } else if (psd.isPsdAsset(asset)) {
      const technical = psd.technicalOf(asset);
      source = technical?.preview?.status === 'ready' && psd.derivedKey(asset.filename, 'preview');
      if (!source) return res.status(404).json({ message: 'PSD thumbnail is unavailable.' });
    } else if (blend.isBlendAsset(asset)) {
      source = blend.previewKey(asset);
      if (!source) return res.status(404).json({ message: 'This Blender file has no saved thumbnail.' });
    } else if (!isThumbnailImage(asset) && !isPdfAsset(asset)) {
      return res.status(404).json({ message: 'Thumbnail is unavailable for this file type.' });
    }
    const cacheKey = JSON.stringify([asset.workspaceId, asset.id, asset.filename, source]);
    // A PDF thumbnail is a picture of page 1 only, rendered in the limited PDF helper process.
    const open = isPdfAsset(asset) ? async () => require('node:stream').Readable.from([await renderPdfFirstPage(await packages.readObject(source))])
      : () => minioClient.getObject(BUCKET_NAME, source);
    const bytes = await renderThumbnail(cacheKey, open, { video, tga: asset.mimetype === TGA_MIME, signal: abort.signal });
    res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store' }).send(bytes);
  } catch (error) {
    if (!abort.signal.aborted) reportUploadError(res, error);
  } finally {
    res.off('close', close);
  }
};

exports.getAssetMetadata = async (req, res) => {
  try {
    const { id } = req.params;

    const asset = await Asset.findByPk(id);

    if (!asset) {
      return res.status(404).json({
        message: "Asset not found"
      });
    }

    res.json({
      assetId: asset.id,
      filename: asset.originalname,
      metadata: asset.metadata || {}
    });

  } catch (error) {
    logger.error(error);

    res.status(500).json({
      message: "Server error"
    });
  }
};

exports.updateAssetMetadata = async (req, res) => {
  try {
    const { id } = req.params;
    const { metadata, keepEditing } = req.body;
    let edit;

    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return res.status(400).json({ message: 'Metadata must be an object.' });
    const asset = await sequelize.transaction(async transaction => {
      const record = await Asset.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!record) throw Object.assign(new Error('Asset not found'), { status: 404 });
      if (!canManageAsset(req.user, record)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
      await edits.guard(record, req, transaction);
      const { media: _media, technical: _technical, textAnalysis: _textAnalysis, spriteSheet: _spriteSheet, spriteSheetAnalysis: _spriteSheetAnalysis,
        videoJobId: _jobId, currentAiJobId: _currentJob, pdf: _pdf, ...editable } = metadata;
      // Same limits as the Metadata form: 3 standard fields plus up to 30 custom fields.
      const userFields = Object.entries(editable).filter(([key, value]) => key !== 'ai' && (value === null || typeof value !== 'object'));
      if (userFields.length > 33 || userFields.some(([key, value]) => key.length > 60 || (typeof value === 'string' && value.length > 2000))) {
        throw Object.assign(new Error('Use at most 30 custom fields, with names up to 60 characters and values up to 2,000 characters.'), { status: 400 });
      }
      const { videoTags: _tags, ...editableAi } = editable.ai || {};
      if (editableAi.type === 'video') delete editableAi.type;
      record.metadata = { ...editable,
        ...(record.metadata?.media ? { media: record.metadata.media } : {}),
        ...(record.metadata?.technical ? { technical: record.metadata.technical } : {}),
        ...(record.metadata?.textAnalysis ? { textAnalysis: record.metadata.textAnalysis } : {}),
        ...(record.metadata?.spriteSheet ? { spriteSheet: record.metadata.spriteSheet } : {}),
        ...(record.metadata?.spriteSheetAnalysis ? { spriteSheetAnalysis: record.metadata.spriteSheetAnalysis } : {}),
        // PDF processing state is server-owned and binds extracted text to a content version.
        ...(record.metadata?.pdf ? { pdf: record.metadata.pdf } : {}),
        ...(videoJobs.isVideo(record) ? { ai: record.metadata?.ai || { type: 'video', videoTags: [] } }
          : editable.ai && !fontFormat(record.originalname) ? { ai: editableAi } : {}) };
      if (fontFormat(record.originalname) || psd.isPsdAsset(record)) delete record.metadata.ai;
      await record.save({ transaction });
      edit = await edits.finish(record, req, transaction, 'asset.metadata_changed', req.auditBefore, { keepEditing: keepEditing === true });
      return record;
    });

    res.json({
      ...edit,
      message: "Metadata updated successfully",
      metadata: asset.metadata
    });

  } catch (error) {
    logger.error(error);

    res.status(error.status || 500).json({ code: error.code, message: error.status ? error.message : 'Server error' });
  }
};

exports.addTagToAsset = async (req, res) => {
  try {
    const { assetId } = req.params;
    // suggestion is the AI suggestion being accepted when the member edited its text first; asTyped keeps the member's own
    // wording instead of replacing a vocabulary alias with the concept name (AI wording still gets the concept name).
    const { tag, suggestionCreatedAt, keepEditing, suggestion, asTyped } = req.body;
    if (suggestion !== undefined && (typeof suggestion !== 'string' || !suggestion.trim())) return res.status(400).json({ message: 'The edited suggestion is not valid.' });
    const suggestionName = suggestion === undefined ? tag : suggestion;

    if (typeof tag !== 'string' || !tag.trim() || normalizeTagName(tag).length > 80) {
      return res.status(400).json({
        message: "A tag of 1 to 80 characters is required"
      });
    }

    const result = await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(assetId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw Object.assign(new Error('Asset not found'), { status: 404 });
      if (!canManageAsset(req.user, asset)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
      await edits.guard(asset, req, transaction);
      const provenance = suggestionCreatedAt !== undefined && pdfAnalysis.pdfTagProvenance(asset.pendingAiResult?.metadata?.ai, suggestionName);
      if (suggestionCreatedAt !== undefined) changeAiSuggestion(asset, suggestionName, suggestionCreatedAt, null);
      const canonicalName = asTyped === true ? normalizeTagName(tag) : await canonicalizeTagName(asset.workspaceId, tag);
      if (provenance) {
        // Accepted PDF tags keep whether they came from sampled page images, text keywords, or both.
        const accepted = { ...asset.metadata?.pdf?.acceptedTags, [canonicalName]: provenance };
        asset.metadata = { ...asset.metadata, pdf: { ...asset.metadata?.pdf, acceptedTags: accepted } };
      }
      // Reuse legacy case variants without rewriting historical tags or their links.
      const existingTag = await Tag.findOne({
        where: { name: { [Op.iLike]: canonicalName.replace(/[\\%_]/g, '\\$&') } },
        order: [['id', 'ASC']], transaction
      });
      const tagRecord = existingTag || (await Tag.findOrCreate({ where: { name: canonicalName }, transaction }))[0];
      await asset.addTag(tagRecord, { transaction });
      keepCurrentSuggestionsAfterTagChange(asset);
      if (!edits.enabled() && suggestionCreatedAt !== undefined) await asset.save({ transaction });
      const edit = await edits.finish(asset, req, transaction, 'asset.tags_changed', req.auditBefore, { keepEditing: keepEditing === true });
      return { tag: tagRecord, ...edit };
    });
    res.json({ message: 'Tag added successfully', ...result });

  } catch (error) {
    logger.error(error);

    res.status(error.status || 500).json({ code: error.code, message: error.status ? error.message : 'Server error' });
  }
};

exports.removeTagFromAsset = async (req, res) => {
  try {
    const { tag, keepEditing } = req.body;
    if (typeof tag !== 'string' || !tag.trim()) return res.status(400).json({ message: 'Tag is required' });
    const edit = await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(req.params.assetId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw Object.assign(new Error('Asset not found'), { status: 404 });
      if (!canManageAsset(req.user, asset)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
      await edits.guard(asset, req, transaction);
      const tagRecord = await Tag.findOne({ where: { name: tag.trim() }, transaction });
      if (!tagRecord) throw Object.assign(new Error('Tag not found'), { status: 404 });
      await asset.removeTag(tagRecord, { transaction });
      if (videoJobs.isVideo(asset)) {
        asset.metadata = { ...asset.metadata, ai: { ...asset.metadata?.ai, videoTags: (asset.metadata?.ai?.videoTags || []).filter(t => t !== tagRecord.name) } };
        await asset.save({ transaction });
      }
      keepCurrentSuggestionsAfterTagChange(asset);
      return edits.finish(asset, req, transaction, 'asset.tags_changed', req.auditBefore, { keepEditing: keepEditing === true });
    });
    res.json({ message: 'Tag removed successfully', ...edit });
  } catch (error) { reportUploadError(res, error); }
};

exports.updateAiSuggestion = async (req, res) => {
  if (!edits.enabled()) return res.status(404).json({ message: 'Not enabled.' });
  const { tag, suggestionCreatedAt, replacement } = req.body || {};
  if (typeof tag !== 'string' || typeof suggestionCreatedAt !== 'string' ||
      (replacement !== null && (!normalizeTagName(replacement) || normalizeTagName(replacement).length > 80))) {
    return res.status(400).json({ message: 'Select a suggestion and enter a tag of 1 to 80 characters to rename it.' });
  }
  try {
    const result = await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(req.params.assetId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw edits.fail('NOT_FOUND', 'Asset not found.', 404);
      if (!canManageAsset(req.user, asset)) throw edits.fail('ASSET_WRITE_DENIED', ASSET_WRITE_DENIED, 403);
      await edits.guard(asset, req, transaction);
      const nextTag = replacement === null ? null : replacement.trim();
      changeAiSuggestion(asset, tag, suggestionCreatedAt, nextTag);
      keepCurrentSuggestionsAfterTagChange(asset);
      if (!edits.enabled()) { await asset.save({ transaction }); return { updated: true }; }
      return edits.finish(asset, req, transaction, 'asset.ai_reviewed', req.auditBefore, {
        keepEditing: true, details: { suggestion: tag, replacement: nextTag, decision: nextTag === null ? 'rejected' : 'edited' }
      });
    });
    res.json(result);
  } catch (error) { reportUploadError(res, error); }
};

exports.getAssetTags = async (req, res) => {
  try {
    const { assetId } = req.params;

    const asset = await Asset.findByPk(assetId);

    if (!asset) {
      return res.status(404).json({
        message: "Asset not found"
      });
    }

    const tags = await asset.getTags();

    res.json({
      assetId: asset.id,
      tags
    });

  } catch (error) {
    logger.error(error);

    res.status(500).json({
      message: "Server error"
    });
  }
};

exports.getAssetInfo = async (req, res) => {
  try {

    const asset = await Asset.findByPk(
      req.params.id
    );

    if (!asset) {
      return res.status(404).json({
        message: "Asset not found"
      });
    }

    if (edits.enabled() && asset.lifecycleState !== 'active') return res.status(410).json({ code: 'ASSET_TRASHED', message: 'Asset is not active.' });
    const assetType = getVisualAssetType(asset);
    res.json({
      id: asset.id,
      filename: asset.filename,
      originalname: asset.originalname, displayName: asset.displayName ?? null,
      mimetype: asset.mimetype,
      size: asset.size,
      workspaceId: asset.workspaceId,
      packageId: asset.packageManifest?.packageId || null,
      technical: asset.metadata?.technical || null,
      ...(workbook.isWorkbook(asset) && { workbookPreviewKey: workbook.previewKey(asset.filename) }),
      spriteSheet: sprites.currentSpriteSheet(asset),
      ...(assetType && !psd.isPsdAsset(asset) ? { clipVocabulary: await getVocabularySnapshot(asset.workspaceId, assetType) } : {})
    });

  } catch (error) {

    logger.error(error);

    res.status(500).json({
      message: "Server error"
    });
  }
};

// Upload a new current file while preserving the previous current file in history.
exports.uploadNewVersion = async (req, res) => {
  const writtenKeys = [];
  let committed = false;
  try {
    const result = await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw Object.assign(new Error('Asset not found'), { status: 404 });
      if (!canManageAsset(req.user, asset)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
      await edits.guard(asset, req, transaction, { file: true });
      const prepared = await packages.prepareUpload(req, asset);
      // The preserved record keeps the current file's own note; the note typed for the replacement describes the new file.
      const note = versionText(req.body?.changeLog, 500, 'Version note');
      const version = await preserveCurrent(asset, req, transaction, writtenKeys, { note: asset.versionNote ?? null, milestone: asset.versionMilestone ?? null });
      asset.versionNote = note; asset.versionMilestone = null;
      await quotas.check(quotaDb(), minioClient, BUCKET_NAME, req.user.workspaceId, packages.uploadBytes(prepared), transaction);
      const stored = await packages.persistUpload(prepared, req.user.workspaceId, asset.id, writtenKeys);
      const { ai: _staleAi, media: _staleMedia, technical: _oldTechnical, textAnalysis: _staleText, videoJobId: _staleJob,
        spriteSheet: _oldSheet, spriteSheetAnalysis: _oldSheetAnalysis, pdf: _stalePdf, ...preservedMetadata } = asset.metadata || {};
      // PDF text is bound to a content version, so every replacement file gets a new one.
      const nextContentVersionId = prepared.spriteSheet || ['pdf', 'psd', 'xlsx'].includes(prepared.format) ? crypto.randomUUID() : undefined;
      await videoJobs.supersede(asset, transaction);
      asset.filename = stored.filename; asset.path = stored.filename;
      asset.originalname = prepared.main.originalname; asset.mimetype = prepared.main.mimetype;
      asset.size = prepared.main.size; asset.packageManifest = stored.manifest;
      asset.uploadedAt = new Date(); asset.metadata = { ...preservedMetadata,
        ...(prepared.spriteSheet && { spriteSheet: sprites.bindSpriteSheet(prepared.spriteSheet, nextContentVersionId) }),
        ...(req.videoMedia ? { media: req.videoMedia } : {}), ...(prepared.technical ? { technical: { ...prepared.technical,
          ...(prepared.format === 'psd' && { sourceContentVersionId: nextContentVersionId }) } } : {}) };
      asset.aiRequestContext = null; asset.pendingAiResult = null;
      if (!edits.enabled()) {
        if (nextContentVersionId || asset.contentVersionId) asset.contentVersionId = nextContentVersionId || crypto.randomUUID();
        asset.fileSubmittedBy = req.user.id;
        asset.fileSubmittedAt = asset.uploadedAt;
      }
      await asset.save({ transaction });
      const job = req.videoMedia ? await videoJobs.create(asset, req.user.id, transaction) : null;
      await edits.finish(asset, req, transaction, 'asset.version_uploaded', req.auditBefore, { file: true, nextContentVersionId, details: { preservedVersionId: version.id, versionNumber: version.versionNumber } });
      return { asset, version, job };
    });
    committed = true;
    // Old objects remain owned by the preserved version, including the full package.
    const processing = result.job ? (await videoJobs.dispatch(result.job), { jobId: result.job.id, status: result.job.status }) : await queueAsset(result.asset);
    res.status(201).json({ message: 'New asset version uploaded successfully',
      asset: assetResponse(result.asset), version: versionResponse(result.version), processing });
  } catch (error) {
    if (!committed) try { await packages.removeObjects(writtenKeys); } catch (cleanupError) { logger.error(cleanupError); }
    reportUploadError(res, error);
  }
};

exports.getAssetDetails = async (req, res) => {
  try {
    const asset = await Asset.findByPk(req.params.id);
    if (!asset) return res.status(404).json({ message: 'Asset not found' });
    const usernames = await usernamesById([asset.userId, asset.fileSubmittedBy]);
    const response = { ...assetResponse(asset, req.user), uploaderName: usernames.get(asset.userId) ?? null,
      fileSubmittedByName: usernames.get(asset.fileSubmittedBy) ?? null };
    // Accepting an AI suggestion saves the vocabulary's concept name for an alias ("beacon" → "signal beacon"); say so beforehand.
    const pendingTags = Array.isArray(response.pendingAiResult?.tags) ? response.pendingAiResult.tags : [];
    if (pendingTags.length) {
      const pairs = await Promise.all(pendingTags.map(async tag => [tag, await canonicalizeTagName(asset.workspaceId, tag)]));
      const savedAs = Object.fromEntries(pairs.filter(([tag, name]) => name && name !== normalizeTagName(tag)));
      if (Object.keys(savedAs).length) response.pendingAiResult = { ...response.pendingAiResult, savedAs };
    }
    res.json(response);
  } catch (error) { reportUploadError(res, error); }
};

exports.updateSpriteSheet = async (req, res) => {
  try {
    if (!edits.enabled()) throw edits.fail('EDITING_REQUIRED', 'Sprite sheet changes require asset editing sessions.');
    if (!req.body || !Object.hasOwn(req.body, 'spriteSheet')) throw sprites.fail('Provide spriteSheet or null for an ordinary PNG.');
    const result = await sequelize.transaction(async transaction => {
      const asset = await Asset.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!asset) throw edits.fail('NOT_FOUND', 'Asset not found.', 404);
      if (!canManageAsset(req.user, asset)) throw edits.fail('ASSET_WRITE_DENIED', ASSET_WRITE_DENIED, 403);
      await edits.guard(asset, req, transaction);
      if (!sprites.isPng(asset)) throw sprites.fail('Only PNG files can be configured as sprite sheets.');
      const previous = sprites.currentSpriteSheet(asset);
      const input = req.body.spriteSheet;
      let normalized = null;
      if (input !== null) {
        if (asset.size > sprites.MAX_SHEET_BYTES) throw sprites.fail('Sprite sheet files must be 50 MiB or smaller.');
        const dimensions = await sprites.inspectSpriteSource(async () => {
          const stat = await minioClient.statObject(BUCKET_NAME, asset.filename);
          if (stat.size > sprites.MAX_SHEET_BYTES) throw sprites.fail('Sprite sheet files must be 50 MiB or smaller.');
          return sprites.boundedPng(await minioClient.getObject(BUCKET_NAME, asset.filename));
        });
        normalized = sprites.normalizeSpriteSheet(input, dimensions);
      }
      const versionId = asset.contentVersionId || (normalized ? crypto.randomUUID() : null);
      const next = normalized ? sprites.bindSpriteSheet(normalized, versionId) : null;
      if (previous?.configHash === next?.configHash) return { ...assetResponse(asset), editingSessionRetained: true };
      asset.contentVersionId = versionId;
      const { spriteSheet: _old, spriteSheetAnalysis: _oldAnalysis, ai: previousAi, ...other } = asset.metadata || {};
      if (previousAi && typeof previousAi === 'object') {
        if (!previousAi.type || previousAi.type === 'image') {
          const { type: _imageType, imageTags: _oldTags, clip: _oldClip, ...unrelated } = previousAi;
          if (Object.keys(unrelated).length) other.ai = unrelated;
        } else other.ai = previousAi;
      }
      asset.metadata = { ...other, ...(next && { spriteSheet: next }), spriteSheetAnalysis: { status: 'needs_regeneration' } };
      asset.pendingAiResult = null;
      asset.aiRequestContext = null;
      const auditBefore = { spriteSheet: sprites.publicSpriteSettings(previous) };
      const auditAfter = { spriteSheet: sprites.publicSpriteSettings(next) };
      const edit = await edits.finish(asset, req, transaction, 'asset.sprite_sheet_changed', auditBefore, { auditAfter, keepEditing: true });
      return { ...assetResponse(asset), ...edit };
    });
    res.json(result);
  } catch (error) { reportUploadError(res, error); }
};

exports.applyAiSuggestions = async (req, res) => {
  try {
    if (!edits.enabled()) return res.status(404).json({ message: 'Not enabled.' });
    const asset = await sequelize.transaction(async transaction => {
      const current = await Asset.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!current) throw edits.fail('NOT_FOUND', 'Asset not found.', 404);
      await edits.guard(current, req, transaction);
      if (usesAiReview(current)) throw edits.fail('INDIVIDUAL_REVIEW_REQUIRED', 'Review each AI tag individually.', 400);
      const pending = current.pendingAiResult;
      if (!pending || pending.revision !== current.revision || pending.filename !== current.filename) throw edits.fail('REVISION_CONFLICT', 'Suggestions are missing or outdated. Request them again.');
      current.metadata = { ...current.metadata, ai: pending.metadata.ai };
      current.pendingAiResult = null;
      await edits.finish(current, req, transaction, 'asset.ai_completed', req.auditBefore);
      return current;
    });
    res.json({ asset: assetResponse(asset), metadata: asset.metadata });
  } catch (error) { reportUploadError(res, error); }
};

// The workspace/asset middleware also protects every companion resource.
async function packageRecord(req) {
  if (req.recycleBinAsset) return req.recycleBinAsset;
  if (req.params.versionId) return Version.findOne({ where: { id: req.params.versionId, assetId: req.params.id } });
  return Asset.findByPk(req.params.id);
}
exports.getAssetPackage = async (req, res) => {
  try {
    const record = await packageRecord(req);
    if (!record) return res.status(404).json({ message: 'Asset or version not found' });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ package: packages.publicManifest(record.packageManifest) });
  } catch (error) { reportUploadError(res, error); }
};
exports.getPackageResource = async (req, res) => {
  try {
    const record = await packageRecord(req);
    if (!record) return res.status(404).json({ message: 'Asset or version not found' });
    const file = record.packageManifest?.files.find(resource => resource.id === req.params.resourceId);
    if (req.query.packageId && req.query.packageId !== record.packageManifest?.packageId) return res.status(409).json({ message: 'The model package changed. Reload the preview.' });
    if (!file) return res.status(404).json({ message: 'Package resource not found' });
    if (file.mime === TGA_MIME && req.query.preview !== 'true' && req.user.teamRole !== 'collaborator') {
      return streamFile(res, file.objectKey, file.mime, file.path, 'attachment');
    }
    if (file.kind === 'texture' && req.query.preview === 'true') {
      if (file.mime === TGA_MIME) return streamFile(res, file.objectKey, file.mime, file.path);
      const image = sharp(await packages.readObject(file.objectKey), { limitInputPixels: 16777216 })
        .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).png();
      res.setHeader('Content-Type', 'image/png'); res.setHeader('Cache-Control', 'private, no-store');
      image.on('error', error => { if (res.headersSent) res.destroy(error); else reportUploadError(res, error); });
      res.once('close', () => image.destroy()); image.pipe(res);
    } else await streamFile(res, file.objectKey, file.mime, file.path);
  } catch (error) { reportUploadError(res, error); }
};

exports.renameAsset = async (req, res) => {
  try {
    const asset = await sequelize.transaction(async transaction => {
    const asset = await Asset.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!asset) throw Object.assign(new Error('Asset not found'), { status: 404 });
    if (!canManageAsset(req.user, asset)) throw Object.assign(new Error(ASSET_WRITE_DENIED), { status: 403 });
    await edits.guard(asset, req, transaction);
    // The extension is part of the file, not the name: it is always kept so the asset still opens after download.
    const name = withOriginalExtension(req.body.displayName, asset.originalname);
    if (name.length > 200) throw Object.assign(new Error('The name is too long once the file extension is added. Use at most 200 characters.'), { status: 400 });
    if (asset.displayName !== name) {
      asset.displayName = name;
      await asset.save({ fields: ['displayName'], transaction });
    }
    await edits.finish(asset, req, transaction, 'asset.renamed', req.auditBefore);
    return asset;
    });
    res.json({ asset: assetResponse(asset) });
  } catch (error) { reportUploadError(res, error); }
};

// Extracted PDF text for the current file or one history version, one page per request.
// Access follows the same asset/version checks as previews; collaborators can read what they can preview.
exports.getDocumentPages = async (req, res) => {
  try {
    const version = req.params.versionId ? await Version.findOne({ where: { id: req.params.versionId, assetId: req.params.id } }) : null;
    const record = req.params.versionId ? version : await Asset.findByPk(req.params.id);
    if (!record) return res.status(404).json({ message: req.params.versionId ? 'Version not found' : 'Asset not found' });
    const file = { mimetype: record.mimetype || record.mimeType, originalname: record.originalname || record.originalName };
    if (!isPdfAsset(file)) return res.status(404).json({ message: 'Extracted text is available only for PDF assets.' });
    const contentVersionId = record.contentVersionId;
    const info = contentVersionId && record.metadata?.pdf?.contentVersionId === contentVersionId ? record.metadata.pdf : null;
    res.set('Cache-Control', 'private, no-store');
    if (!info) return res.json({ available: false, pages: [], page: null });
    const where = { assetId: Number(req.params.id), contentVersionId };
    if (req.query.find !== undefined) {
      // Find in this version's extracted text: page numbers and bounded snippets only, never whole pages.
      if (typeof req.query.find !== 'string' || !req.query.find.trim() || req.query.find.length > 200) return res.status(400).json({ message: 'Enter 1 to 200 characters to find.' });
      const found = await findDocumentPages(sequelize, where, req.query.find);
      return res.json({ available: true, contentVersionId, text: info.text, pageCount: info.pageCount, ...found });
    }
    const pages = await AssetDocumentPage.findAll({ where, attributes: ['pageNumber', 'byteLength', 'partial'], order: [['pageNumber', 'ASC']] });
    const requested = req.query.page === undefined ? pages[0]?.pageNumber : Number(req.query.page);
    let page = null;
    if (requested !== undefined) {
      if (!Number.isInteger(requested) || requested < 1) return res.status(400).json({ message: 'Choose a valid page number.' });
      const row = await AssetDocumentPage.findOne({ where: { ...where, pageNumber: requested }, attributes: ['pageNumber', 'text', 'partial'] });
      if (!row) return res.status(404).json({ message: 'No extracted text is stored for this page.' });
      const limit = pdfAnalysis.MAX_PAGE_RESPONSE_CHARS;
      let text = row.text.length > limit ? row.text.slice(0, limit) : row.text;
      if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1);
      page = { pageNumber: row.pageNumber, text, truncated: text.length < row.text.length, partial: row.partial };
    }
    res.json({ available: true, contentVersionId, pageCount: info.pageCount, text: info.text,
      pages: pages.map(({ pageNumber, byteLength, partial }) => ({ pageNumber, byteLength, partial })), page });
  } catch (error) { reportUploadError(res, error); }
};
