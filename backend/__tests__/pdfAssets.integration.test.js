const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const S = require('sequelize');
const url = process.env.TEST_PDF_DATABASE_URL;
// This suite resets its database. Explicit opt-in and a dedicated local name are mandatory.
const safe = url && new URL(url);
if (safe && (!['localhost', '127.0.0.1'].includes(safe.hostname) || safe.pathname !== '/pdf_test')) throw new Error('PDF integration tests require a dedicated local pdf_test database.');
const db = { Sequelize: S };
let controller;
const owner = { id: 1, workspaceId: 8, teamRole: 'workspaceOwner', isActive: true };
const outsider = { id: 3, workspaceId: 9, teamRole: 'workspaceOwner', isActive: true };
const previousFlag = process.env.ASSET_GOVERNANCE_ENABLED;

before(async () => {
  if (!url) return;
  db.sequelize = new S.Sequelize(url, { logging: false });
  for (const file of require('node:fs').readdirSync(require('node:path').join(__dirname, '../src/models')).filter(file => file.endsWith('.js') && file !== 'index.js')) {
    const model = require(`../src/models/${file}`)(db.sequelize, S.DataTypes); db[model.name] = model;
  }
  for (const model of Object.values(db)) if (model.associate) model.associate(db);
  await db.sequelize.sync({ force: true });
  // The startup migration must be safe on a schema that already has the table and on one without it.
  const migration = require('../migrations/20261112000000-add-pdf-document-pages');
  await db.sequelize.getQueryInterface().dropTable('AssetDocumentPages');
  await migration.up(db.sequelize.getQueryInterface(), S); await migration.up(db.sequelize.getQueryInterface(), S);
  const mock = (name, exports) => { const id = require.resolve(name); require.cache[id] = { id, filename: id, loaded: true, exports }; };
  mock('../src/models', db);
  mock('../src/redisClient', { isReady: true, lPush: async () => 1 });
  mock('../src/utils/minioClient', { minioClient: {}, BUCKET_NAME: 'unused-test-bucket' });
  mock('../src/utils/logger', { error() {}, info() {} });
  process.env.ASSET_GOVERNANCE_ENABLED = 'false';
  controller = require('../src/controllers/assetsController');
});
after(async () => {
  if (db.sequelize) await db.sequelize.close();
  if (previousFlag === undefined) delete process.env.ASSET_GOVERNANCE_ENABLED; else process.env.ASSET_GOVERNANCE_ENABLED = previousFlag;
});
beforeEach(async () => {
  if (!url) return;
  await db.sequelize.truncate({ cascade: true, restartIdentity: true });
  await db.User.bulkCreate([1, 3].map(id => ({ id, username: `user${id}`, email: `${id}@example.test`, passwordHash: 'unused', role: 'user', isActive: true })));
  await db.Team.bulkCreate([{ id: 8, name: 'Studio', inviteCode: 'PDFTEST8', createdBy: 1 }, { id: 9, name: 'Other', inviteCode: 'PDFTEST9', createdBy: 3 }]);
});

function call(handler, req) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, headers: {}, set(values) { Object.assign(this.headers, values); return this; },
      setHeader(key, value) { this.headers[key] = value; }, removeHeader() {}, headersSent: false,
      status(code) { this.statusCode = code; return this; }, json(body) { resolve({ status: this.statusCode, body }); return this; } };
    Promise.resolve(handler({ params: {}, query: {}, body: {}, get(name) { return this.headers?.[name.toLowerCase()]; }, ...req }, res)).catch(reject);
  });
}
async function pdfAsset(values = {}) {
  const contentVersionId = crypto.randomUUID();
  return db.Asset.create({ filename: `${crypto.randomUUID()}.pdf`, path: 'x', originalname: 'Style guide.pdf', mimetype: 'application/pdf', size: 100,
    userId: 1, workspaceId: 8, teamId: 8, contentVersionId, metadata: { technical: { type: 'pdf', format: 'pdf', pageCount: 25 } }, ...values });
}
async function request(asset) {
  const id = crypto.randomUUID();
  await asset.update({ aiRequestContext: { id, filename: asset.filename, revision: asset.revision, requestedBy: 1, contentVersionId: asset.contentVersionId, jobType: 'pdf_analysis' } });
  return id;
}
function result(asset, requestId, pages, change = {}) {
  return { params: { id: String(asset.id) }, headers: { 'x-ai-request-id': requestId, 'x-ai-source-filename': asset.filename, 'x-ai-content-version-id': asset.contentVersionId },
    body: { metadata: { ai: { type: 'pdf', keywords: ['crystal sword'], pdf: { processorVersion: 'pdf-v1', pageCount: 25,
      visual: { status: 'completed', pages: [1, 13, 25], failedPages: [], candidates: [{ name: 'sword', facet: 'content', pages: [13], maxScore: 0.3 }] },
      text: { status: 'completed', scannedPages: Array.from({ length: 20 }, (_, i) => i + 1), textPages: pages.map(p => p.pageNumber), failedPages: [], limitReached: 'page_limit' },
      keywords: { status: 'completed', language: 'en' }, ...change } } }, content: { pages } } };
}
const search = (user, query) => call(controller.searchAssets, { user, query: { pageSize: '10', ...query } });

test('PDF results publish page text for the current content version and keep suggestions pending', { skip: !url }, async () => {
  const asset = await pdfAsset();
  const requestId = await request(asset);
  // A tag edit while processing changes the revision; extracted text still belongs to this file version.
  await asset.update({ revision: asset.revision + 1 });
  const stored = await call(controller.storeAiResult, result(asset, requestId, [{ pageNumber: 1, text: 'Aether Style Guide' }, { pageNumber: 3, text: 'The crystal sword glows. 水晶剑' }]));
  assert.equal(stored.status, 200, JSON.stringify(stored.body));
  await asset.reload();
  assert.equal(asset.aiRequestContext, null);
  assert.deepEqual(asset.pendingAiResult.metadata.ai.imageTags, ['sword']);
  assert.deepEqual([asset.metadata.pdf.contentVersionId, asset.metadata.pdf.text.textPages, asset.metadata.technical.pageCount], [asset.contentVersionId, [1, 3], 25]);
  const rows = await db.AssetDocumentPage.findAll({ where: { assetId: asset.id }, order: [['pageNumber', 'ASC']] });
  assert.deepEqual(rows.map(row => [row.pageNumber, row.contentVersionId, row.workspaceId]), [[1, asset.contentVersionId, 8], [3, asset.contentVersionId, 8]]);
  assert.equal(asset.metadata.ai, undefined, 'suggestions are not accepted automatically');

  const details = await call(controller.getAssetDetails, { params: { id: String(asset.id) }, user: owner });
  const pending = details.body.asset?.pendingAiResult || details.body.pendingAiResult;
  assert.deepEqual(pending?.pdf?.sources, { sword: { visual: { pages: [13], maxScore: 0.3 } }, 'crystal sword': { text: true } });

  // Replayed, stale or foreign callbacks are rejected and do not touch stored text.
  assert.equal((await call(controller.storeAiResult, result(asset, requestId, [{ pageNumber: 1, text: 'replayed' }]))).status, 409);
  const next = await request(asset);
  const wrongVersion = result(asset, next, [{ pageNumber: 1, text: 'other file' }]);
  wrongVersion.headers['x-ai-content-version-id'] = crypto.randomUUID();
  assert.equal((await call(controller.storeAiResult, wrongVersion)).status, 409);
  assert.equal(await db.AssetDocumentPage.count({ where: { text: 'other file' } }), 0);
});

test('regenerate replaces text atomically and a failed run keeps the previous extraction', { skip: !url }, async () => {
  const asset = await pdfAsset();
  assert.equal((await call(controller.storeAiResult, result(asset, await request(asset), [{ pageNumber: 2, text: 'first run marker' }]))).status, 200);
  await asset.reload();
  assert.equal((await call(controller.storeAiResult, result(asset, await request(asset), [{ pageNumber: 4, text: 'second run marker' }]))).status, 200);
  assert.deepEqual((await db.AssetDocumentPage.findAll({ where: { assetId: asset.id } })).map(row => row.text), ['second run marker']);
  await asset.reload();
  const failed = result(asset, await request(asset), [], { text: { status: 'failed', scannedPages: [], textPages: [], failedPages: [] },
    visual: { status: 'failed', pages: [], failedPages: [], candidates: [] }, keywords: { status: 'failed' } });
  failed.body.metadata.ai.keywords = [];
  assert.equal((await call(controller.storeAiResult, failed)).status, 200);
  await asset.reload();
  assert.deepEqual([asset.metadata.pdf.text.textPages, asset.metadata.pdf.textRefresh], [[4], 'failed']);
  assert.equal(asset.pendingAiResult.metadata.ai.pdf.status, 'failed');
  assert.equal(await db.AssetDocumentPage.count({ where: { assetId: asset.id } }), 1);
});

test('document content search is bound to workspace, current version and pagination', { skip: !url }, async () => {
  const current = await pdfAsset({ originalname: 'current.pdf' });
  const replaced = await pdfAsset({ originalname: 'replaced.pdf' });
  const foreign = await pdfAsset({ originalname: 'foreign.pdf', workspaceId: 9, teamId: 9, userId: 3 });
  const page = (asset, pageNumber, text, contentVersionId = asset.contentVersionId) => ({ assetId: asset.id, workspaceId: asset.workspaceId,
    contentVersionId, sourceFilename: asset.filename, pageNumber, text, byteLength: Buffer.byteLength(text) });
  await db.AssetDocumentPage.bulkCreate([
    page(current, 3, `${'intro '.repeat(30)}The Crystal Sword glows with a 50%_off rim light.${' tail'.repeat(60)}`), page(current, 7, 'crystal sword again'),
    page(replaced, 1, 'crystal sword in an old file', crypto.randomUUID()), page(foreign, 1, 'crystal sword elsewhere'),
    page(current, 9, '龙的概念设计 水晶剑'),
  ]);
  for (const asset of [current, replaced, foreign]) await asset.update({ metadata: { ...asset.metadata, pdf: { contentVersionId: asset.contentVersionId, pageCount: 25, text: { scannedPages: [1, 2, 3], limitReached: 'page_limit' } } } });
  const found = await search(owner, { documentContent: 'crystal SWORD' });
  assert.equal(found.status, 200);
  assert.deepEqual(found.body.data.map(asset => asset.originalname), ['current.pdf'], 'old content versions and other workspaces stay hidden');
  assert.equal(found.body.totalItems, 1);
  const [hit] = found.body.data;
  assert.deepEqual(hit.documentMatches.pages.map(match => match.pageNumber), [3, 7]);
  assert.match(hit.documentMatches.pages[0].snippet, /^….*The Crystal Sword glows.*…$/);
  assert.equal(hit.matches[0].kind, 'document');
  assert.equal(hit.documentMatches.limitReached, 'page_limit');
  assert.equal(hit.metadata.pdf.text.scannedPages.length, 3);
  assert.equal((await search(owner, { documentContent: '50%_off' })).body.totalItems, 1, 'LIKE wildcards are literal');
  assert.equal((await search(owner, { documentContent: '50%-off' })).body.totalItems, 0);
  assert.equal((await search(owner, { documentContent: '水晶剑' })).body.totalItems, 1, 'CJK substrings match without segmentation');
  assert.equal((await search(outsider, { documentContent: 'crystal sword' })).body.data[0].originalname, 'foreign.pdf');
  const typed = await search(owner, { type: 'documents' });
  assert.equal(typed.body.totalItems, 2);
  assert.equal((await search(owner, { documentContent: 'x'.repeat(201) })).status, 400);
});

test('extracted page text follows the asset or history version content id', { skip: !url }, async () => {
  const asset = await pdfAsset();
  await db.AssetDocumentPage.create({ assetId: asset.id, workspaceId: 8, contentVersionId: asset.contentVersionId, sourceFilename: asset.filename, pageNumber: 2, text: 'current text', byteLength: 12 });
  const oldVersion = crypto.randomUUID();
  await db.AssetDocumentPage.create({ assetId: asset.id, workspaceId: 8, contentVersionId: oldVersion, sourceFilename: 'old.pdf', pageNumber: 1, text: 'history text', byteLength: 12 });
  const version = await db.Version.create({ assetId: asset.id, versionNumber: 1, fileName: 'versions/old.pdf', originalName: 'Style guide.pdf', mimeType: 'application/pdf', size: 1, createdBy: 1,
    contentVersionId: oldVersion, metadata: { pdf: { contentVersionId: oldVersion, pageCount: 4, text: { textPages: [1] } } } });
  const unavailable = await call(controller.getDocumentPages, { params: { id: String(asset.id) } });
  assert.deepEqual(unavailable.body, { available: false, pages: [], page: null }, 'pages need processing state for the same version');
  await asset.update({ metadata: { ...asset.metadata, pdf: { contentVersionId: asset.contentVersionId, pageCount: 25, text: { textPages: [2] } } } });
  const currentPages = await call(controller.getDocumentPages, { params: { id: String(asset.id) } });
  assert.deepEqual([currentPages.body.pages.map(p => p.pageNumber), currentPages.body.page.text], [[2], 'current text']);
  const history = await call(controller.getDocumentPages, { params: { id: String(asset.id), versionId: String(version.id) }, query: { page: '1' } });
  assert.deepEqual([history.body.page.text, history.body.pageCount], ['history text', 4]);
  assert.equal((await call(controller.getDocumentPages, { params: { id: String(asset.id) }, query: { page: '5' } })).status, 404);
  assert.equal((await call(controller.getDocumentPages, { params: { id: String(asset.id) }, query: { page: 'x' } })).status, 400);
  const found = await call(controller.getDocumentPages, { params: { id: String(asset.id) }, query: { find: 'CURRENT' } });
  assert.deepEqual([found.body.matchedPages, found.body.matches], [1, [{ pageNumber: 2, snippet: 'current text', highlight: [0, 7] }]]);
  const historyFind = await call(controller.getDocumentPages, { params: { id: String(asset.id), versionId: String(version.id) }, query: { find: 'current' } });
  assert.equal(historyFind.body.matchedPages, 0, 'a history version only searches its own text');
  assert.equal((await call(controller.getDocumentPages, { params: { id: String(asset.id) }, query: { find: ' ' } })).status, 400);
});

test('accepting a PDF suggestion records its source and metadata edits cannot rewrite PDF state', { skip: !url }, async () => {
  const asset = await pdfAsset();
  await call(controller.storeAiResult, result(asset, await request(asset), [{ pageNumber: 1, text: 'Crystal sword' }]));
  await asset.reload();
  const accepted = await call(controller.addTagToAsset, { params: { assetId: String(asset.id) }, user: owner,
    body: { tag: 'sword', suggestionCreatedAt: asset.pendingAiResult.createdAt } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  await asset.reload();
  assert.deepEqual(asset.metadata.pdf.acceptedTags, { sword: { visualPages: [13] } });
  assert.deepEqual(asset.pendingAiResult.metadata.ai.imageTags, []);
  const edited = await call(controller.updateAssetMetadata, { params: { id: String(asset.id) }, user: owner,
    body: { metadata: { description: 'Guide', pdf: { contentVersionId: 'forged' } } } });
  assert.equal(edited.status, 200);
  await asset.reload();
  assert.deepEqual([asset.metadata.description, asset.metadata.pdf.contentVersionId], ['Guide', asset.contentVersionId]);
});
