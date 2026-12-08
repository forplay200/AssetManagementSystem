const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

function diskUpload(name, content) {
  const diskPath = path.join(os.tmpdir(), 'aether-controller-test-' + crypto.randomUUID());
  fs.writeFileSync(diskPath, content);
  return { originalname: name, mimetype: 'image/png', size: Buffer.byteLength(content), path: diskPath };
}

let versionWhere;
let puts = [];
let queuedJobs = [];
let assetRecord;
let createdVersion;
let searchOptions;
let assetCountOptions;
let recentAssetOptions;
let commentCountOptions;
let memberCountOptions;
let createdAssetValues;
let createdAsset;
let versionRecord;
let folderRecords = [];
let userRecords = [];
let creatorRows = [];
let memberRows = [];
const models = {
  sequelize: { transaction: callback => callback({ LOCK: { UPDATE: 'UPDATE' } }) },
  Version: {
    async findOne(options) { versionWhere = options.where; return versionRecord === undefined ? { id: 9, versionNumber: 2, async save() {} } : versionRecord; },
    async count() { return 1; },
    async max() { return 1; },
    async create(values) { createdVersion = { id: 10, createdAt: new Date('2026-01-02'), ...values, async save() {}, async destroy() {} }; return createdVersion; }
  },
  Asset: {
    async findByPk() { return assetRecord; },
    async create(values) { createdAssetValues = values; createdAsset = { id: 21, ...values, async save() {} }; return createdAsset; },
    async findAndCountAll(options) { searchOptions = options; return { count: 0, rows: [] }; },
    async count(options) { assetCountOptions = options; return 0; },
    async findAll(options) { recentAssetOptions = options; return options?.group ? creatorRows : []; }
  },
  Tag: {},
  Folder: {
    async findOne({ where }) { return folderRecords.find(folder => folder.id === where.id && folder.workspaceId === where.workspaceId) || null; },
    async findByPk(id) { return folderRecords.find(folder => folder.id === id) || null; },
    async findAll() { return folderRecords; }
  },
  User: { async findAll({ where } = {}) { const ids = [].concat(where?.id ?? []); return userRecords.filter(user => ids.includes(user.id)); } },
  Comment: { async count(options) { commentCountOptions = options; return 0; } },
  TeamMember: { async count(options) { memberCountOptions = options; return 1; }, async findAll() { return memberRows; } }
};

function mockModule(modulePath, exports) {
  const resolved = require.resolve(modulePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

mockModule('../src/models', models);
mockModule('../src/redisClient', { async lPush(_queue, payload) { queuedJobs.push(JSON.parse(payload)); } });
mockModule('axios', { async post() {} });
mockModule('../src/utils/logger', { error() {} });
mockModule('../src/utils/minioClient', { minioClient: { async getObject() { return Readable.from([Buffer.from('previous')]); }, async fPutObject(_bucket, key, file) { puts.push({ key, buffer: fs.readFileSync(file) }); }, async copyObject(_bucket, key) { puts.push({ key, buffer: Buffer.from('previous') }); }, async removeObject() {} }, BUCKET_NAME: 'assets' });
const controller = require('../src/controllers/assetsController');

function response() {
  return { statusCode: 200, payload: null, removeHeader() {}, status(code) { this.statusCode = code; return this; }, json(payload) { this.payload = payload; return this; } };
}

test('specific version lookup uses the :id route parameter as assetId', async () => {
  assetRecord = { id: 7, filename: 'stored.png', originalname: 'hero.png', mimetype: 'image/png', size: 100, userId: 3, uploadedAt: new Date('2026-01-01') };
  const res = response();
  await controller.getVersion({ params: { id: '7', versionId: '9' } }, res);
  assert.deepEqual(versionWhere, { id: '9', assetId: '7' });
  assert.equal(res.payload.versionNumber, 2);
});

test('search applies the active workspace predicate before pagination', async () => {
  const res = response();
  await controller.searchAssets({ user: { workspaceId: 9 }, query: { q: 'car', page: 1, pageSize: 10 } }, res);
  const andSymbol = Object.getOwnPropertySymbols(searchOptions.where).find(symbol => symbol.description === 'and');
  assert.ok(andSymbol);
  assert.ok(searchOptions.where[andSymbol].some(clause => clause.workspaceId === 9));
  assert.equal(res.payload.totalItems, 0);
});

test('a recycle-bin-only request cannot fall back to permanent deletion', async t => {
  const previous = process.env.ASSET_GOVERNANCE_ENABLED;
  process.env.ASSET_GOVERNANCE_ENABLED = 'false';
  t.after(() => {
    if (previous === undefined) delete process.env.ASSET_GOVERNANCE_ENABLED;
    else process.env.ASSET_GOVERNANCE_ENABLED = previous;
  });
  const res = response();
  await controller.deleteAsset({ params: { id: '7' }, body: { recycleBinOnly: true } }, res);
  assert.equal(res.statusCode, 409);
  assert.match(res.payload.message, /recycle bin is currently unavailable/);
});

test('new workspace dashboard queries only its empty repository', async () => {
  const res = response();
  await controller.getDashboardStats({ user: { workspaceId: 12 } }, res);
  assert.deepEqual(assetCountOptions.where, { workspaceId: 12 });
  assert.deepEqual(recentAssetOptions.where, { workspaceId: 12 });
  assert.deepEqual(memberCountOptions.where, { teamId: 12 });
  assert.deepEqual(commentCountOptions.include[0].where, { workspaceId: 12 });
  assert.equal(res.payload.totalAssets, 0);
  assert.deepEqual(res.payload.recentUploads, []);
});

test('upload assigns the active workspace and ignores a forged uploader', async () => {
  const res = response();
  const file = diskUpload('hero.png', 'image');
  try { await controller.uploadAsset({
    user: { id: 3, workspaceId: 22, teamRole: 'workspaceManager' },
    body: { userId: 99 }, file
  }, res); } finally { fs.unlinkSync(file.path); }
  assert.equal(res.statusCode, 201);
  assert.equal(createdAssetValues.workspaceId, 22);
  assert.equal(createdAssetValues.teamId, 22);
  assert.equal(createdAssetValues.userId, 3);
});

test('upload saves the form metadata with the new asset and ignores server-owned fields', async () => {
  const res = response();
  const file = diskUpload('hero.png', 'image');
  const metadata = JSON.stringify({ category: 'Prop', project: 'Aether', ai: { imageTags: ['forged'] }, technical: { forged: true }, nested: { a: 1 } });
  try { await controller.uploadAsset({ user: { id: 3, workspaceId: 22, teamRole: 'workspaceManager' }, body: { metadata }, file }, res); } finally { fs.unlinkSync(file.path); }
  assert.equal(res.statusCode, 201);
  assert.equal(createdAsset.metadata.category, 'Prop');
  assert.equal(createdAsset.metadata.project, 'Aether');
  assert.equal(createdAsset.metadata.ai, undefined);
  assert.equal(createdAsset.metadata.nested, undefined);
  assert.notDeepEqual(createdAsset.metadata.technical, { forged: true });
});

test('upload rejects metadata that is not a JSON object before storing the file', async () => {
  const res = response();
  const file = diskUpload('hero.png', 'image');
  createdAsset = undefined;
  try { await controller.uploadAsset({ user: { id: 3, workspaceId: 22, teamRole: 'workspaceManager' }, body: { metadata: '[1,2]' }, file }, res); } finally { if (fs.existsSync(file.path)) fs.unlinkSync(file.path); }
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.message, 'Metadata must be a JSON object.');
  assert.equal(createdAsset, undefined);
});

test('authenticated asset details expose ownership context', async () => {
  assetRecord = { id: 7, filename: 'stored.png', originalname: 'hero.png', mimetype: 'image/png', size: 100, userId: 3, workspaceId: 4, uploadedAt: new Date('2026-01-01') };
  const res = response();
  userRecords = [{ id: 3, username: 'Ben' }];
  try { await controller.getAssetDetails({ params: { id: '7' } }, res); } finally { userRecords = []; }
  assert.equal(res.payload.userId, 3);
  assert.equal(res.payload.uploaderName, 'Ben');
  assert.equal(res.payload.workspaceId, 4);
  assert.equal(res.payload.originalname, 'hero.png');
});

test('asset details expose readable pending AI results only for the current file and revision', async t => {
  const previous = process.env.ASSET_GOVERNANCE_ENABLED;
  process.env.ASSET_GOVERNANCE_ENABLED = 'true';
  t.after(() => {
    if (previous === undefined) delete process.env.ASSET_GOVERNANCE_ENABLED;
    else process.env.ASSET_GOVERNANCE_ENABLED = previous;
  });
  assetRecord = { id: 7, filename: 'stored.wav', revision: 2, pendingAiResult: {
    filename: 'stored.wav', revision: 2, metadata: { ai: {
      type: 'audio', transcript: 'A spoken update.', summary: 'Project status.', audioTags: ['speech'], privateField: 'omitted'
    } }
  } };
  const details = async () => {
    const res = response();
    await controller.getAssetDetails({ params: { id: '7' } }, res);
    assert.equal(res.statusCode, 200);
    return JSON.parse(JSON.stringify(res.payload.pendingAiResult));
  };
  assert.deepEqual(await details(), { stale: false, tags: ['speech'], transcript: 'A spoken update.', summary: 'Project status.' });
  assetRecord.pendingAiResult.metadata.ai = { type: '3d', vertexCount: 12, faceCount: 6, modelTags: ['shield'] };
  assert.deepEqual(await details(), { stale: false, tags: ['shield'], modelStats: { vertexCount: 12, faceCount: 6 } });
  assetRecord.revision++;
  assert.deepEqual(await details(), { stale: true, tags: [] });
});

test('new version upload without a note preserves the previous file and replaces the current asset', async () => {
  puts = [];
  queuedJobs = [];
  assetRecord = { id: 7, filename: 'stored.png', originalname: 'hero.png', mimetype: 'image/png', size: 100, path: 'stored.png', userId: 3, workspaceId: 4, metadata: { description: 'Hero', ai: { imageTags: ['old'] } }, uploadedAt: new Date('2026-01-01'), async save() {} };
  const res = response();
  const file = diskUpload('hero-v2.png', 'replacement');
  try { await controller.uploadNewVersion({ params: { id: '7' }, user: { id: 3, role: 'user', workspaceId: 4, teamRole: 'workspaceManager' }, body: { userId: 99 }, file }, res); } finally { fs.unlinkSync(file.path); }

  assert.equal(res.statusCode, 201);
  assert.equal(createdVersion.originalName, 'hero.png');
  assert.equal(createdVersion.changeLog, null);
  assert.match(createdVersion.fileName, /^versions\/7\/[a-f0-9-]+\/stored\.png$/);
  assert.equal(assetRecord.userId, 3);
  assert.equal(assetRecord.originalname, 'hero-v2.png');
  assert.deepEqual(assetRecord.metadata, { description: 'Hero' });
  assert.equal(puts.length, 2);
  assert.equal(queuedJobs[0].assetId, 7);
});

test('creators list every uploader with assets in the current library and mark former members', async () => {
  creatorRows = [{ userId: 3 }, { userId: 8 }];
  memberRows = [{ userId: 3 }];
  userRecords = [{ id: 3, username: 'Ben' }, { id: 8, username: 'Ann' }];
  const res = response();
  try { await controller.listCreators({ user: { id: 3, workspaceId: 4 } }, res); } finally { creatorRows = []; memberRows = []; userRecords = []; }
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, { creators: [{ id: 8, username: 'Ann', member: false }, { id: 3, username: 'Ben', member: true }] });
  assert.equal(recentAssetOptions.where.workspaceId, 4);
});

const manager = { id: 3, workspaceId: 4, teamRole: 'workspaceManager' };

test('the file in use keeps its own note and milestone, edited in place without copying the file', async () => {
  puts = [];
  assetRecord = { id: 7, filename: 'stored.png', originalname: 'hero.png', mimetype: 'image/png', size: 100, userId: 3, workspaceId: 4, async save() {} };
  const res = response();
  await controller.updateVersionNote({ params: { id: '7', versionId: 'current' }, body: { note: '  Approved by art lead ', milestone: 'Build 1.2' }, user: manager }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(assetRecord.versionNote, 'Approved by art lead');
  assert.equal(assetRecord.versionMilestone, 'Build 1.2');
  assert.equal(res.payload.versionMilestone, 'Build 1.2');
  assert.equal(puts.length, 0);
});

test('a milestone longer than 60 characters is rejected', async () => {
  assetRecord = { id: 7, userId: 3, workspaceId: 4, async save() {} };
  const res = response();
  await controller.updateVersionNote({ params: { id: '7', versionId: 'current' }, body: { milestone: 'x'.repeat(61) }, user: manager }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.message, 'Milestone must be at most 60 characters.');
});

test('restoring a version keeps the current file in history first and brings back that file and its results', async t => {
  puts = [];
  assetRecord = { id: 7, filename: 'current-key.png', path: 'current-key.png', originalname: 'current.png', mimetype: 'image/png', size: 100, userId: 3, workspaceId: 4,
    versionNote: 'Brighter colours', versionMilestone: 'Build 1.1', metadata: { description: 'Shop coin', ai: { imageTags: ['rock'] }, technical: { width: 2 } }, async save() {} };
  versionRecord = { id: 9, versionNumber: 2, fileName: 'versions/7/abc/old.png', originalName: 'old.png', mimeType: 'image/png', size: 50, contentVersionId: null,
    metadata: { description: 'Old description', ai: { imageTags: ['coin'] }, technical: { width: 1 } } };
  t.after(() => { versionRecord = undefined; });
  const res = response();
  await controller.restoreVersion({ params: { id: '7', versionId: '9' }, body: {}, user: manager }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(createdVersion.originalName, 'current.png');
  assert.equal(createdVersion.changeLog, 'Brighter colours');
  assert.equal(createdVersion.milestone, 'Build 1.1');
  assert.equal(assetRecord.filename, 'versions/7/abc/old.png');
  assert.equal(assetRecord.originalname, 'old.png');
  assert.deepEqual(assetRecord.metadata, { description: 'Shop coin', ai: { imageTags: ['coin'] }, technical: { width: 1 } });
  assert.equal(assetRecord.versionNote, 'Restored from v2.');
  assert.equal(assetRecord.versionMilestone, null);
});

test('bulk download refuses more than 50 assets at once', async () => {
  const res = response();
  await controller.bulkDownload({ body: { ids: Array.from({ length: 51 }, (_, index) => index + 1) }, user: manager }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.message, 'Choose at most 50 assets at a time.');
});

test('bulk download stops when a selected asset is not in this workspace library', async () => {
  const res = response();
  await controller.bulkDownload({ body: { ids: [1, 2] }, user: manager }, res);
  assert.equal(res.statusCode, 404);
});

test('a folder download names a missing folder and refuses an empty one', async () => {
  folderRecords = [{ id: 4, workspaceId: 1, parentId: null, name: 'Models' }];
  let res = response();
  await controller.folderDownload({ params: { folderId: '9' }, user: manager }, res);
  assert.equal(res.statusCode, 404);
  res = response();
  await controller.folderDownload({ params: { folderId: '4' }, user: manager }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.message, 'This folder has no assets to download.');
  folderRecords = [];
});

test('bulk move to recycle bin is unavailable without the recycle bin', async () => {
  const res = response();
  await controller.bulkTrash({ body: { ids: [1] }, user: manager }, res);
  assert.equal(res.statusCode, 409);
});

test('a bulk move skips assets being edited and names who is editing each one', async t => {
  const lifecyclePath = require.resolve('../src/services/assetLifecycle');
  const saved = { governance: process.env.ASSET_GOVERNANCE_ENABLED, findAll: models.Asset.findAll, sessions: models.AssetEditSession, byPk: models.User.findByPk, lifecycle: require.cache[lifecyclePath] };
  t.after(() => {
    if (saved.governance === undefined) delete process.env.ASSET_GOVERNANCE_ENABLED; else process.env.ASSET_GOVERNANCE_ENABLED = saved.governance;
    models.Asset.findAll = saved.findAll; models.AssetEditSession = saved.sessions; models.User.findByPk = saved.byPk;
    if (saved.lifecycle) require.cache[lifecyclePath] = saved.lifecycle; else delete require.cache[lifecyclePath];
  });
  process.env.ASSET_GOVERNANCE_ENABLED = 'true';
  models.Asset.findAll = async () => [{ id: 5 }, { id: 6 }];
  models.AssetEditSession = { async findOne({ where }) { return { holderUserId: where.assetId === 5 ? 9 : 3 }; } };
  models.User.findByPk = async id => (id === 9 ? { username: 'Ben' } : null);
  mockModule('../src/services/assetLifecycle', { createLifecycleService: () => ({
    async trash() { throw Object.assign(new Error('Another edit session holds this asset.'), { status: 409, code: 'ASSET_LOCKED' }); }
  }) });
  const res = response();
  await controller.bulkTrash({ body: { ids: [5, 6] }, user: manager }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload.results.map(result => result.message), [
    'Ben is editing this asset.',
    'You have an editing session open for this asset. Finish or cancel it on the asset page first.'
  ]);
  assert.equal(res.payload.trashed, 0);
});

test('bulk lock status names who is editing the selected assets', async t => {
  const saved = { findAll: models.Asset.findAll, sessions: models.AssetEditSession };
  t.after(() => { models.Asset.findAll = saved.findAll; models.AssetEditSession = saved.sessions; userRecords = []; });
  models.Asset.findAll = async () => [{ id: 5 }, { id: 6 }];
  models.AssetEditSession = { async findAll() { return [{ assetId: 5, holderUserId: 9 }, { assetId: 6, holderUserId: 3 }]; } };
  userRecords = [{ id: 9, username: 'Ben' }];
  const res = response();
  await controller.bulkLockStatus({ body: { ids: [5, 6, 7] }, user: manager }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, { locks: [{ id: 5, own: false, holderName: 'Ben' }, { id: 6, own: true, holderName: 'Another member' }] });
});

test('a Manager moves their own asset into a folder without an edit session; another member’s asset is refused', async t => {
  const previous = models.Asset.findOne;
  t.after(() => { models.Asset.findOne = previous; folderRecords = []; });
  folderRecords = [{ id: 4, workspaceId: 4, parentId: null, name: 'Models' }];
  let record = { id: 7, userId: 3, workspaceId: 4, folderId: null, async save() {} };
  models.Asset.findOne = async () => record;
  const res = response();
  await controller.moveToFolder({ params: { id: '7' }, body: { folderId: 4 }, user: manager }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.status, 'moved');
  assert.equal(record.folderId, 4);
  record = { id: 8, userId: 9, workspaceId: 4, folderId: null, async save() {} };
  const denied = response();
  await controller.moveToFolder({ params: { id: '8' }, body: { folderId: 4 }, user: manager }, denied);
  assert.equal(denied.statusCode, 403);
  const missing = response();
  await controller.moveToFolder({ params: { id: '7' }, body: { folderId: 99 }, user: manager }, missing);
  assert.equal(missing.statusCode, 404);
});

test('search lists unfiled assets, or a folder with its whole subtree', async t => {
  t.after(() => { folderRecords = []; });
  folderRecords = [{ id: 4, parentId: null }, { id: 5, parentId: 4 }, { id: 6, parentId: 5 }, { id: 7, parentId: null }];
  const { Op } = require('sequelize');
  await controller.searchAssets({ query: { folderId: 'unfiled' }, user: manager }, response());
  assert.equal(searchOptions.where.folderId, null);
  await controller.searchAssets({ query: { folderId: '4', subfolders: 'true' }, user: manager }, response());
  assert.deepEqual(searchOptions.where.folderId[Op.in], [4, 5, 6]);
  await controller.searchAssets({ query: { folderId: '4' }, user: manager }, response());
  assert.deepEqual(searchOptions.where.folderId[Op.in], [4]);
});
