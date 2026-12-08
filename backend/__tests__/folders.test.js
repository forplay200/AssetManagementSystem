const test = require('node:test');
const assert = require('node:assert/strict');

let folderRows = [];
let countRows = [];
let assetCount = 0;
let subfolderCount = 0;
let createdFolders = [];
const models = {
  sequelize: { transaction: callback => callback({ LOCK: { UPDATE: 'UPDATE' } }), fn: (...args) => args, col: name => name },
  Team: { async findByPk(id) { return { id, name: 'Studio' }; } },
  Folder: {
    async findAll() { return folderRows; },
    async findOne({ where }) { return folderRows.find(folder => folder.id === where.id && folder.workspaceId === where.workspaceId) || null; },
    async count() { return subfolderCount; },
    async create(values) { const folder = { id: 100 + createdFolders.length, ...values }; createdFolders.push(folder); return folder; }
  },
  Asset: { async findAll() { return countRows; }, async count() { return assetCount; } }
};
function mockModule(modulePath, exports) {
  const resolved = require.resolve(modulePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
mockModule('../src/models', models);
mockModule('../src/utils/logger', { error() {} });
mockModule('../src/services/workspaceAudit', { async record() {} });
const folders = require('../src/controllers/folderController');
const user = { id: 3, workspaceId: 4, teamRole: 'workspaceOwner' };
const response = () => ({ statusCode: 200, payload: null, headers: {}, setHeader(key, value) { this.headers[key] = value; }, status(code) { this.statusCode = code; return this; }, json(payload) { this.payload = payload; return this; } });

test('the folder list counts library assets per folder and those left unfiled', async () => {
  folderRows = [{ id: 2, parentId: null, name: 'textures' }, { id: 1, parentId: null, name: 'Models' }];
  countRows = [{ folderId: 1, count: '3' }, { folderId: null, count: '2' }];
  const res = response();
  await folders.list({ user }, res);
  assert.deepEqual(res.payload, {
    folders: [{ id: 1, parentId: null, name: 'Models', assetCount: 3 }, { id: 2, parentId: null, name: 'textures', assetCount: 0 }],
    unfiledCount: 2, totalCount: 5
  });
});

test('folder names with slashes are refused before anything is saved', async () => {
  const res = response();
  await folders.create({ user, body: { name: 'Models/Props' } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.message, 'Use a folder name of 1 to 80 characters without slashes.');
});

test('only an empty folder can be deleted, and the message says what is inside', async () => {
  folderRows = [{ id: 1, workspaceId: 4, parentId: null, name: 'Models', async destroy() { throw new Error('must not delete'); } }];
  assetCount = 2; subfolderCount = 1;
  const res = response();
  await folders.remove({ user, params: { folderId: '1' } }, res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.message, 'Only empty folders can be deleted. Move or delete the 2 assets and 1 subfolder inside “Models” first.');
});

test('a dropped folder structure reuses existing folders, ignoring case, and creates only the missing ones', async () => {
  folderRows = [{ id: 1, workspaceId: 4, parentId: null, name: 'Models' }, { id: 2, workspaceId: 4, parentId: 1, name: 'character' }];
  createdFolders = [];
  const res = response();
  await folders.ensurePaths({ user, body: { parentId: 1, paths: [['Character', 'Textures'], ['Character'], ['Props']] } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(createdFolders.map(folder => [folder.name, folder.parentId]), [['Textures', 2], ['Props', 1]]);
  assert.deepEqual(res.payload.paths.map(entry => entry.folderId), [100, 2, 101]);
  assert.equal(res.payload.created, 2);
});

test('a dropped folder structure deeper than five levels is refused before any folder is created', async () => {
  folderRows = [{ id: 1, workspaceId: 4, parentId: null, name: 'A' }];
  createdFolders = [];
  const res = response();
  await folders.ensurePaths({ user, body: { parentId: 1, paths: [['b', 'c', 'd', 'e', 'f']] } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.message, 'Folders can be nested up to 5 levels.');
  assert.equal(createdFolders.length, 0);
});

test('a folder cannot be moved into one of its own subfolders', async () => {
  folderRows = [{ id: 1, workspaceId: 4, parentId: null, name: 'A', async save() { throw new Error('must not save'); } },
    { id: 2, workspaceId: 4, parentId: 1, name: 'B', async save() {} }];
  const res = response();
  await folders.move({ user, params: { folderId: '1' }, body: { parentId: 2 } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'FOLDER_CYCLE');
});

test('moving a folder keeps its subfolders within the depth limit and saves the new parent', async () => {
  let saved = null;
  folderRows = [
    { id: 1, workspaceId: 4, parentId: null, name: 'L1' }, { id: 2, workspaceId: 4, parentId: 1, name: 'L2' },
    { id: 3, workspaceId: 4, parentId: 2, name: 'L3' }, { id: 4, workspaceId: 4, parentId: 3, name: 'L4' },
    { id: 5, workspaceId: 4, parentId: null, name: 'Props' },
    { id: 6, workspaceId: 4, parentId: 5, name: 'Crates', async save() { saved = this.parentId; } },
    { id: 7, workspaceId: 4, parentId: 6, name: 'Wood' }
  ];
  let res = response();
  await folders.move({ user, params: { folderId: '6' }, body: { parentId: 4 } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'FOLDER_TOO_DEEP');
  assert.equal(saved, null);
  res = response();
  await folders.move({ user, params: { folderId: '6' }, body: { parentId: 'top' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.status, 'moved');
  assert.equal(saved, null);
  assert.equal(folderRows[5].parentId, null);
});
