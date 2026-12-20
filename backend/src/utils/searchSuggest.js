'use strict';

const { QueryTypes } = require('sequelize');

// Search-page suggestions: names of assets and the tags in use in the current workspace, best matches first.
const SUGGEST_LIMIT = 8;
const SUGGEST_MAX_QUERY = 80;
const SUGGEST_MAX_EXCLUDE = 20;
const escapeLike = value => String(value).replace(/[\\%_]/g, '\\$&');

// 0: the text starts with the query; 1: a word inside it does (after a space, _, -, . or /); 2: it only contains it.
function rankSql(expression) {
  return `CASE WHEN ${expression} ILIKE :prefix THEN 0 `
    + `WHEN ${expression} ILIKE :afterSpace OR ${expression} ILIKE :afterUnderscore OR ${expression} ILIKE :afterDash `
    + `OR ${expression} ILIKE :afterDot OR ${expression} ILIKE :afterSlash THEN 1 ELSE 2 END`;
}

function patterns(q) {
  const value = escapeLike(q.trim());
  return {
    contains: `%${value}%`, prefix: `${value}%`, afterSpace: `% ${value}%`, afterUnderscore: `%\\_${value}%`,
    afterDash: `%-${value}%`, afterDot: `%.${value}%`, afterSlash: `%/${value}%`
  };
}

// The same scope as search: this workspace, and with governance only assets that are not in the recycle bin.
function scopeSql(scope) {
  const workspaceId = Number(scope?.workspaceId);
  if (!Number.isInteger(workspaceId) || workspaceId <= 0) throw new Error('A validated workspaceId is required');
  return {
    sql: `a."workspaceId" = :workspaceId${scope.lifecycleState ? ' AND a."lifecycleState" = :lifecycleState' : ''}`,
    replacements: { workspaceId, ...(scope.lifecycleState ? { lifecycleState: scope.lifecycleState } : {}) }
  };
}

// One row more than is shown tells whether there are more matches, without counting them all.
function buildSuggestQuery({ field, q, exclude = [], scope }) {
  if (field !== 'name' && field !== 'tag') throw new TypeError('Unsupported suggestion field');
  const where = scopeSql(scope);
  const replacements = { ...patterns(q), ...where.replacements, limit: SUGGEST_LIMIT + 1 };
  if (field === 'name') {
    // Storage keys (a.filename) are not offered: only the names people see and upload.
    const shown = `COALESCE(NULLIF(a."displayName", ''), a.originalname)`;
    return {
      replacements,
      sql: `SELECT a.id, a."displayName", a.originalname, a.mimetype FROM "Assets" a `
        + `WHERE ${where.sql} AND (a."displayName" ILIKE :contains OR a.originalname ILIKE :contains) `
        + `ORDER BY LEAST(${rankSql('a."displayName"')}, ${rankSql('a.originalname')}), lower(${shown}), a.id `
        + `LIMIT :limit`
    };
  }
  // Tag names are shared by all workspaces, so only tags linked to this workspace's assets are listed and counted.
  if (exclude.length) replacements.exclude = exclude;
  return {
    replacements,
    sql: `SELECT t.name, COUNT(DISTINCT a.id)::int AS count FROM "Tags" t `
      + `JOIN "AssetTags" x ON x."tagId" = t.id JOIN "Assets" a ON a.id = x."assetId" `
      + `WHERE ${where.sql} AND t.name ILIKE :contains${exclude.length ? ' AND lower(t.name) NOT IN (:exclude)' : ''} `
      + `GROUP BY t.id, t.name `
      + `ORDER BY ${rankSql('t.name')}, COUNT(DISTINCT a.id) DESC, lower(t.name) `
      + `LIMIT :limit`
  };
}

function mapSuggestRows(field, rows, q) {
  const needle = q.trim().toLowerCase();
  const items = rows.slice(0, SUGGEST_LIMIT).map(row => {
    if (field === 'tag') return { name: row.name, count: Number(row.count) || 0 };
    const displayName = row.displayName || row.originalname || '';
    // The upload filename is shown only when it is what matched, so people can see why the asset appears.
    const matchedFilename = row.originalname && row.originalname !== displayName
      && !displayName.toLowerCase().includes(needle) && row.originalname.toLowerCase().includes(needle) ? row.originalname : null;
    return { id: row.id, displayName, originalname: row.originalname, mimetype: row.mimetype, ...(matchedFilename && { matchedFilename }) };
  });
  return { items, hasMore: rows.length > SUGGEST_LIMIT };
}

async function suggest(sequelize, query = {}, scope) {
  const field = query.field;
  if (field !== 'name' && field !== 'tag') return { status: 400, body: { message: 'Choose name or tag suggestions.' } };
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (q.length > SUGGEST_MAX_QUERY) return { status: 400, body: { message: `Suggestions accept at most ${SUGGEST_MAX_QUERY} characters.` } };
  if (!q) return { status: 200, body: { items: [], hasMore: false } };
  // Tags already typed in the field are left out before the top eight are chosen.
  const exclude = field === 'tag' && typeof query.exclude === 'string'
    ? [...new Set(query.exclude.split(',').map(tag => tag.trim().toLowerCase()).filter(Boolean))].slice(0, SUGGEST_MAX_EXCLUDE)
    : [];
  const { sql, replacements } = buildSuggestQuery({ field, q, exclude, scope });
  const rows = await sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  return { status: 200, body: mapSuggestRows(field, rows, q) };
}

module.exports = { SUGGEST_LIMIT, SUGGEST_MAX_QUERY, SUGGEST_MAX_EXCLUDE, buildSuggestQuery, mapSuggestRows, suggest };
