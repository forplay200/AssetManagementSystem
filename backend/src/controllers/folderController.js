const { Op } = require('sequelize');
const db = require('../models');
const logger = require('../utils/logger');
const workspaceAudit = require('../services/workspaceAudit');
const { positiveId } = require('../utils/assetPermissions');
const { workspaceAssetWhere } = require('../utils/workspaceScope');

const MAX_DEPTH = 5;
const fail = (message, status = 400, code) => Object.assign(new Error(message), { status, code });
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const reply = (res, error) => {
  if (!error.status) logger.error(error);
  res.status(error.status || 500).json({ code: error.code, message: error.status ? error.message : 'Folders could not be updated.' });
};
const shape = (folder, assetCount = 0) => ({ id: folder.id, parentId: folder.parentId ?? null, name: folder.name, assetCount });

// A folder name: 1-80 characters, no slashes (paths are shown with slashes), and not "." or "..".
function folderName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 80 || /[\\/]/.test(name) || name === '.' || name === '..') throw fail('Use a folder name of 1 to 80 characters without slashes.');
  return name;
}

async function findFolder(workspaceId, id, transaction) {
  const folder = id ? await db.Folder.findOne({ where: { id, workspaceId }, transaction }) : null;
  if (!folder) throw fail('That folder no longer exists. Refresh and try again.', 404, 'FOLDER_NOT_FOUND');
  return folder;
}

async function depthOf(folder, transaction) {
  let depth = 1;
  let current = folder;
  while (current?.parentId && depth <= MAX_DEPTH) {
    depth += 1;
    current = await db.Folder.findByPk(current.parentId, { transaction });
  }
  return depth;
}

async function ensureUniqueName(workspaceId, parentId, name, exceptId, transaction) {
  const clash = await db.Folder.findOne({ where: { workspaceId, parentId: parentId ?? null, name: { [Op.iLike]: name.replace(/[\\%_]/g, '\\$&') },
    ...(exceptId ? { id: { [Op.ne]: exceptId } } : {}) }, transaction });
  if (clash) throw fail(`A folder named “${name}” already exists here.`, 409, 'FOLDER_NAME_TAKEN');
}

// Folder changes in one workspace are serialised by locking the workspace row.
async function lockedWorkspace(workspaceId, transaction) {
  const team = await db.Team.findByPk(workspaceId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!team) throw fail('Workspace not found.', 404);
  return team;
}

// Every folder in the workspace with how many library assets it holds directly, plus the unfiled and total counts.
exports.list = async (req, res) => {
  try {
    const [folders, counts] = await Promise.all([
      db.Folder.findAll({ where: { workspaceId: req.user.workspaceId }, attributes: ['id', 'parentId', 'name'] }),
      db.Asset.findAll({ where: workspaceAssetWhere(req.user), attributes: ['folderId', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']], group: ['folderId'], raw: true })
    ]);
    const byFolder = new Map(counts.map(row => [row.folderId ?? null, Number(row.count)]));
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      folders: folders.map(folder => shape(folder, byFolder.get(folder.id) || 0)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
      unfiledCount: byFolder.get(null) || 0,
      totalCount: counts.reduce((sum, row) => sum + Number(row.count), 0)
    });
  } catch (error) { reply(res, error); }
};

exports.create = async (req, res) => {
  try {
    const name = folderName(req.body?.name);
    const rawParent = req.body?.parentId;
    const parentId = rawParent == null || rawParent === '' ? null : positiveId(rawParent);
    if (rawParent != null && rawParent !== '' && !parentId) throw fail('Choose a valid parent folder.');
    const folder = await db.sequelize.transaction(async transaction => {
      const team = await lockedWorkspace(req.user.workspaceId, transaction);
      let parent = null;
      if (parentId) {
        parent = await findFolder(req.user.workspaceId, parentId, transaction);
        if (await depthOf(parent, transaction) >= MAX_DEPTH) throw fail(`Folders can be nested up to ${MAX_DEPTH} levels.`);
      }
      await ensureUniqueName(req.user.workspaceId, parentId, name, null, transaction);
      const created = await db.Folder.create({ workspaceId: req.user.workspaceId, parentId, name, createdBy: req.user.id }, { transaction });
      await workspaceAudit.record(db, req.user, team, 'folder.created', transaction, { after: { location: parent ? `Inside ${parent.name}` : 'Top level' }, details: { folderName: name, folderId: created.id, parentId } });
      return created;
    });
    res.status(201).json({ folder: shape(folder) });
  } catch (error) { reply(res, error); }
};

exports.rename = async (req, res) => {
  try {
    const name = folderName(req.body?.name);
    const folder = await db.sequelize.transaction(async transaction => {
      const team = await lockedWorkspace(req.user.workspaceId, transaction);
      const current = await findFolder(req.user.workspaceId, positiveId(req.params.folderId), transaction);
      await ensureUniqueName(req.user.workspaceId, current.parentId, name, current.id, transaction);
      const before = current.name;
      current.name = name;
      await current.save({ transaction });
      await workspaceAudit.record(db, req.user, team, 'folder.renamed', transaction, { before: { name: before }, after: { name }, details: { folderName: name, folderId: current.id } });
      return current;
    });
    res.json({ folder: shape(folder) });
  } catch (error) { reply(res, error); }
};

// Only an empty folder can be deleted. Assets in the recycle bin do not count; if restored, they return unfiled.
exports.remove = async (req, res) => {
  try {
    await db.sequelize.transaction(async transaction => {
      const team = await lockedWorkspace(req.user.workspaceId, transaction);
      const folder = await findFolder(req.user.workspaceId, positiveId(req.params.folderId), transaction);
      const [subfolders, assets] = await Promise.all([
        db.Folder.count({ where: { parentId: folder.id }, transaction }),
        db.Asset.count({ where: { ...workspaceAssetWhere(req.user), folderId: folder.id }, transaction })
      ]);
      if (subfolders || assets) {
        const inside = [assets && plural(assets, 'asset'), subfolders && plural(subfolders, 'subfolder')].filter(Boolean).join(' and ');
        throw fail(`Only empty folders can be deleted. Move or delete the ${inside} inside “${folder.name}” first.`, 409, 'FOLDER_NOT_EMPTY');
      }
      await folder.destroy({ transaction });
      await workspaceAudit.record(db, req.user, team, 'folder.deleted', transaction, { before: { name: folder.name }, details: { folderName: folder.name, folderId: folder.id } });
    });
    res.json({ message: 'Folder deleted.' });
  } catch (error) { reply(res, error); }
};

const MAX_PATHS = 500;
// Finds or creates folder paths under one parent in a single transaction, so a dropped folder keeps its structure.
// paths is a list of name lists such as [["Character", "Textures"]]; results come back in the same order with the deepest folder's ID.
// Existing folders with the same name (ignoring case) are reused, and nothing is created if any path is invalid or too deep.
exports.ensurePaths = async (req, res) => {
  try {
    const rawParent = req.body?.parentId;
    const topLevel = rawParent == null || rawParent === '' || rawParent === 'unfiled';
    const parentId = topLevel ? null : positiveId(rawParent);
    if (!topLevel && !parentId) throw fail('Choose a valid parent folder.');
    const raw = Array.isArray(req.body?.paths) ? req.body.paths : [];
    if (!raw.length) throw fail('Choose at least one folder path.');
    if (raw.length > MAX_PATHS) throw fail(`An upload can create at most ${MAX_PATHS} folder paths at a time.`);
    const paths = raw.map(segments => {
      if (!Array.isArray(segments) || !segments.length) throw fail('Each folder path needs at least one name.');
      return segments.map(folderName);
    });
    const result = await db.sequelize.transaction(async transaction => {
      const team = await lockedWorkspace(req.user.workspaceId, transaction);
      const existing = await db.Folder.findAll({ where: { workspaceId: req.user.workspaceId }, attributes: ['id', 'parentId', 'name'], transaction });
      const byId = new Map(existing.map(folder => [folder.id, folder]));
      if (parentId && !byId.has(parentId)) throw fail('That folder no longer exists. Refresh and try again.', 404, 'FOLDER_NOT_FOUND');
      let baseDepth = 0;
      for (let current = parentId ? byId.get(parentId) : null; current && baseDepth <= MAX_DEPTH; current = current.parentId ? byId.get(current.parentId) : null) baseDepth += 1;
      if (paths.some(segments => baseDepth + segments.length > MAX_DEPTH)) throw fail(`Folders can be nested up to ${MAX_DEPTH} levels.`);
      const key = (parent, name) => `${parent ?? 'top'}\u0000${name.toLowerCase()}`;
      const index = new Map(existing.map(folder => [key(folder.parentId ?? null, folder.name), folder]));
      let created = 0;
      const out = [];
      for (const segments of paths) {
        let current = parentId;
        for (const name of segments) {
          let folder = index.get(key(current, name));
          if (!folder) {
            folder = await db.Folder.create({ workspaceId: req.user.workspaceId, parentId: current, name, createdBy: req.user.id }, { transaction });
            index.set(key(current, name), folder);
            byId.set(folder.id, folder);
            created += 1;
            const parentName = current ? byId.get(current)?.name : null;
            await workspaceAudit.record(db, req.user, team, 'folder.created', transaction, { after: { location: parentName ? `Inside ${parentName}` : 'Top level' }, details: { folderName: name, folderId: folder.id, parentId: current } });
          }
          current = folder.id;
        }
        out.push({ path: segments, folderId: current });
      }
      return { paths: out, created };
    });
    res.json(result);
  } catch (error) { reply(res, error); }
};

// Moves a folder under another folder or to the top level. Its assets and subfolders go with it, so no asset changes.
// Refused when the destination is the folder itself or inside it, when its subfolders would go deeper than the limit,
// or when the destination already has a folder with the same name.
exports.move = async (req, res) => {
  try {
    const rawParent = req.body?.parentId;
    const topLevel = rawParent == null || rawParent === '' || rawParent === 'top';
    const parentId = topLevel ? null : positiveId(rawParent);
    if (!topLevel && !parentId) throw fail('Choose a valid destination folder.');
    const result = await db.sequelize.transaction(async transaction => {
      const team = await lockedWorkspace(req.user.workspaceId, transaction);
      const all = await db.Folder.findAll({ where: { workspaceId: req.user.workspaceId }, transaction });
      const byId = new Map(all.map(item => [item.id, item]));
      const folder = byId.get(positiveId(req.params.folderId));
      if (!folder) throw fail('That folder no longer exists. Refresh and try again.', 404, 'FOLDER_NOT_FOUND');
      if (parentId && !byId.has(parentId)) throw fail('The destination folder no longer exists. Refresh and try again.', 404, 'FOLDER_NOT_FOUND');
      const fromParent = folder.parentId ?? null;
      if (fromParent === parentId) return { folder, status: 'unchanged' };
      for (let current = parentId ? byId.get(parentId) : null; current; current = current.parentId ? byId.get(current.parentId) : null) {
        if (current.id === folder.id) throw fail(`“${folder.name}” can’t be moved into itself or one of its subfolders.`, 400, 'FOLDER_CYCLE');
      }
      const depthOf = id => {
        let depth = 0;
        for (let current = id ? byId.get(id) : null; current && depth <= MAX_DEPTH; current = current.parentId ? byId.get(current.parentId) : null) depth += 1;
        return depth;
      };
      const heightOf = item => 1 + all.filter(child => child.parentId === item.id).reduce((max, child) => Math.max(max, heightOf(child)), 0);
      if (depthOf(parentId) + heightOf(folder) > MAX_DEPTH) throw fail(`Folders can be nested up to ${MAX_DEPTH} levels. Moving “${folder.name}” there would go deeper.`, 400, 'FOLDER_TOO_DEEP');
      await ensureUniqueName(req.user.workspaceId, parentId, folder.name, folder.id, transaction);
      const pathOf = id => {
        const names = [];
        for (let current = id ? byId.get(id) : null; current && names.length <= MAX_DEPTH; current = current.parentId ? byId.get(current.parentId) : null) names.unshift(current.name);
        return names.length ? names.join(' / ') : 'Top level';
      };
      const before = pathOf(fromParent);
      folder.parentId = parentId;
      await folder.save({ transaction });
      await workspaceAudit.record(db, req.user, team, 'folder.moved', transaction, { before: { location: before }, after: { location: pathOf(parentId) },
        details: { folderName: folder.name, folderId: folder.id, fromParentId: fromParent, toParentId: parentId } });
      return { folder, status: 'moved' };
    });
    res.json({ folder: shape(result.folder), status: result.status });
  } catch (error) { reply(res, error); }
};
