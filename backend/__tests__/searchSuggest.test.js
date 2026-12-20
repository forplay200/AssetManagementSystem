const test = require('node:test');
const assert = require('node:assert/strict');
const { SUGGEST_LIMIT, buildSuggestQuery, mapSuggestRows, suggest } = require('../src/utils/searchSuggest');

const scope = { workspaceId: 12, lifecycleState: 'active' };

test('name suggestions stay in the workspace, skip the recycle bin and fetch one extra row', () => {
  const { sql, replacements } = buildSuggestQuery({ field: 'name', q: 'U', scope });
  assert.match(sql, /a\."workspaceId" = :workspaceId AND a\."lifecycleState" = :lifecycleState/);
  assert.match(sql, /a\."displayName" ILIKE :contains OR a\.originalname ILIKE :contains/);
  assert.doesNotMatch(sql, /a\.filename/);
  assert.match(sql, /LIMIT :limit$/);
  assert.equal(replacements.workspaceId, 12);
  assert.equal(replacements.lifecycleState, 'active');
  assert.equal(replacements.limit, SUGGEST_LIMIT + 1);
  assert.equal(replacements.prefix, 'U%');
  assert.equal(replacements.afterUnderscore, '%\\_U%');
  assert.equal(replacements.afterSpace, '% U%');
});

test('without governance the lifecycle condition is left out', () => {
  const { sql, replacements } = buildSuggestQuery({ field: 'name', q: 'door', scope: { workspaceId: 3 } });
  assert.doesNotMatch(sql, /lifecycleState/);
  assert.equal('lifecycleState' in replacements, false);
});

test('wildcards typed by the user are matched literally', () => {
  const { replacements } = buildSuggestQuery({ field: 'name', q: '50%_off', scope });
  assert.equal(replacements.contains, '%50\\%\\_off%');
  assert.equal(replacements.prefix, '50\\%\\_off%');
});

test('tag suggestions count only this workspace and exclude typed tags before the limit', () => {
  const { sql, replacements } = buildSuggestQuery({ field: 'tag', q: 'pix', exclude: ['environment'], scope });
  assert.match(sql, /JOIN "AssetTags" x ON x\."tagId" = t\.id\s+JOIN "Assets" a ON a\.id = x\."assetId"/);
  assert.match(sql, /COUNT\(DISTINCT a\.id\)::int AS count/);
  assert.match(sql, /a\."workspaceId" = :workspaceId AND a\."lifecycleState" = :lifecycleState/);
  assert.match(sql, /lower\(t\.name\) NOT IN \(:exclude\)[\s\S]*LIMIT :limit/);
  assert.deepEqual(replacements.exclude, ['environment']);
  assert.doesNotMatch(buildSuggestQuery({ field: 'tag', q: 'pix', scope }).sql, /NOT IN/);
});

test('an invalid workspace or field is refused', () => {
  assert.throws(() => buildSuggestQuery({ field: 'name', q: 'u', scope: {} }), /workspaceId/);
  assert.throws(() => buildSuggestQuery({ field: 'folder', q: 'u', scope }), TypeError);
});

test('nine rows give eight suggestions and hasMore; eight rows do not', () => {
  const rows = Array.from({ length: 9 }, (_, index) => ({ id: index + 1, displayName: `UAT_${index}.png`, originalname: `UAT_${index}.png`, mimetype: 'image/png' }));
  const nine = mapSuggestRows('name', rows, 'u');
  assert.equal(nine.items.length, 8);
  assert.equal(nine.hasMore, true);
  assert.equal(mapSuggestRows('name', rows.slice(0, 8), 'u').hasMore, false);
});

test('the original filename is shown only when it is what matched', () => {
  const [byFile, byName] = mapSuggestRows('name', [
    { id: 1, displayName: 'Hero door.png', originalname: 'uat_door_v2.png', mimetype: 'image/png' },
    { id: 2, displayName: 'UAT gate.png', originalname: 'uat_gate.png', mimetype: 'image/png' }
  ], 'uat').items;
  assert.equal(byFile.matchedFilename, 'uat_door_v2.png');
  assert.equal('matchedFilename' in byName, false);
  assert.deepEqual(mapSuggestRows('tag', [{ name: 'drone', count: '2' }], 'dr').items, [{ name: 'drone', count: 2 }]);
});

function fakeSequelize(rows = []) {
  const calls = [];
  return { calls, async query(sql, options) { calls.push({ sql, options }); return rows; } };
}

test('suggest validates the request before querying', async () => {
  const db = fakeSequelize();
  assert.equal((await suggest(db, { field: 'folder', q: 'u' }, scope)).status, 400);
  assert.equal((await suggest(db, { field: 'name', q: 'x'.repeat(81) }, scope)).status, 400);
  assert.deepEqual(await suggest(db, { field: 'name', q: '   ' }, scope), { status: 200, body: { items: [], hasMore: false } });
  assert.equal(db.calls.length, 0);
});

test('suggest runs one SELECT with typed tags excluded, lower-cased and capped at 20', async () => {
  const db = fakeSequelize([{ name: 'pixel-art', count: 3 }]);
  const exclude = ['Environment', ' environment ', ...Array.from({ length: 30 }, (_, index) => `tag${index}`)].join(',');
  const result = await suggest(db, { field: 'tag', q: ' pix ', exclude }, scope);
  assert.deepEqual(result, { status: 200, body: { items: [{ name: 'pixel-art', count: 3 }], hasMore: false } });
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].options.type, 'SELECT');
  assert.equal(db.calls[0].options.replacements.exclude.length, 20);
  assert.equal(db.calls[0].options.replacements.exclude[0], 'environment');
  assert.equal(db.calls[0].options.replacements.prefix, 'pix%');
});
