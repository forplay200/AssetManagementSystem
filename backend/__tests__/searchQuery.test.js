const test = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');
const { Sequelize, DataTypes } = require('sequelize');
const { aiRelevanceOrder, assetSearchOrder, buildAssetSearchWhere, findAiMatch, findAssetMatches } = require('../src/utils/searchQuery');

test('Videos search includes MP4 and WebM', () => {
  assert.match(postgresSearchSql({ type: 'video' }), /video\/mp4/);
  assert.match(postgresSearchSql({ type: 'video' }), /video\/webm/);
});
test('font filtering accepts static font suffixes and canonical MIME types', () => {
  const sql = postgresSearchSql({ type: 'fonts' });
  assert.match(sql, /"originalname" ~\* '\[\.\]\(ttf\|otf\)\$'/);
  assert.match(sql, /'font\/ttf', 'font\/otf'/);
  assert.doesNotMatch(postgresSearchSql({ type: 'image' }), /font\/ttf/);
});

test('text category filtering uses the original suffix ahead of legacy MIME and retains the text alias', () => {
  assert.deepEqual(require('../src/utils/textFormats.json'), require('../../frontend/src/utils/textFormats.json'));
  const documents = postgresSearchSql({ type: 'documents' });
  const data = postgresSearchSql({ type: 'data' });
  const scripts = postgresSearchSql({ type: 'scripts' });
  assert.match(documents, /"originalname" ~\* '\[\.\]\(txt\|md\)\$'/);
  assert.match(data, /"originalname" ~\* '\[\.\]\(json\|xml\|csv\|tsv\|yaml\|yml\)\$'/);
  assert.match(scripts, /"originalname" ~\* '\[\.\]\(cs\|js\|gd\)\$'/);
  assert.match(scripts, /coalesce\("Asset"."originalname", ''\) !~\*/);
  assert.match(postgresSearchSql({ type: 'text' }), /"originalname" ~\* '\[\.\]\(txt\|md\|json\|xml\|csv\|tsv\|yaml\|yml\|cs\|js\|gd\)\$'/);
});

test('upload date bounds include the start and exclude the first instant of the next day', () => {
  const uploadedFrom = '2026-11-02T16:00:00.000Z';
  const uploadedBefore = '2026-11-05T16:00:00.000Z';
  const where = buildAssetSearchWhere({ uploadedFrom, uploadedBefore, type: 'image' });
  assert.deepEqual(where[Op.and][1].uploadedAt, { [Op.gte]: new Date(uploadedFrom), [Op.lt]: new Date(uploadedBefore) });
  assert.deepEqual(buildAssetSearchWhere({ uploadedBefore })[Op.and][0].uploadedAt, { [Op.lt]: new Date(uploadedBefore) });
  assert.throws(() => buildAssetSearchWhere({ uploadedFrom: uploadedBefore, uploadedBefore }), { code: 'INVALID_UPLOAD_DATE_RANGE' });
  assert.throws(() => buildAssetSearchWhere({ uploadedFrom: '2026-02-30T00:00:00Z' }), { code: 'INVALID_UPLOAD_DATE_RANGE' });
  assert.ok(buildAssetSearchWhere({ date: '2026-11-03' })[Op.and][0].uploadedAt[Op.between]);
});

function postgresSearchSql(query, order) {
  const sequelize = new Sequelize('postgres://user:password@localhost/test', { logging: false });
  const Asset = sequelize.define('Asset', { metadata: DataTypes.JSON }, { tableName: 'Assets', timestamps: false });
  return sequelize.dialect.queryGenerator.selectQuery('Assets', { where: buildAssetSearchWhere(query), order, limit: 12 }, Asset);
}

test('name search includes display name, original upload name and storage-key compatibility', () => {
  const where = buildAssetSearchWhere({ filename: 'dashboard' });
  const alternatives = where[Op.and][0][Op.or];
  assert.equal(alternatives[0].displayName[Op.iLike], '%dashboard%');
  assert.equal(alternatives[1].originalname[Op.iLike], '%dashboard%');
  assert.equal(alternatives[2].filename[Op.iLike], '%dashboard%');
});

test('filename search treats percent and underscore as literal filename characters', () => {
  const where = buildAssetSearchWhere({ filename: ' car_100% ' });
  const [condition] = where[Op.and];
  assert.equal(condition[Op.or][0].displayName[Op.iLike], '%car\\_100\\%%');
});

test('library sorts are applied before pagination and break ties by asset ID', () => {
  const name = postgresSearchSql({ type: 'model', filename: 'car' }, assetSearchOrder('name'));
  assert.match(name, /ILIKE '%car%'.*model\/obj/);
  assert.match(name, /ORDER BY lower\(coalesce\(nullif\("Asset"\."displayName", ''\), nullif\("Asset"\."originalname", ''\), "Asset"\."filename"\)\) ASC, "Asset"\."id" DESC LIMIT 12/);
  assert.match(postgresSearchSql({}, assetSearchOrder('size', 'asc')), /ORDER BY coalesce\(CASE[\s\S]+totalSize[\s\S]+"Asset"\."size"\) ASC, "Asset"\."id" DESC LIMIT 12/);
  assert.match(postgresSearchSql({}, assetSearchOrder('newest')), /ORDER BY "Asset"\."uploadedAt" DESC, "Asset"\."id" DESC LIMIT 12/);
  assert.match(postgresSearchSql({}, assetSearchOrder('name', 'desc')), /\) DESC, "Asset"\."id" DESC LIMIT 12/);
  assert.equal(assetSearchOrder('filename DESC'), null);
});

test('AI relevance is part of SQL ordering before the page limit', () => {
  const sql = postgresSearchSql({ q: 'drone' }, aiRelevanceOrder());
  assert.match(sql, /ORDER BY CASE[\s\S]+lower\(:assetAiRelevance\)[\s\S]+END DESC, "Asset"\."uploadedAt" DESC, "Asset"\."id" DESC LIMIT 12/);
});

test('match explanations keep actual terms, deduplicate labels and bound transcript context', () => {
  const asset = { originalname: 'scout_drone.mp4', metadata: {
    project: 'Frostline', ai: { videoTags: ['drone'], imageTags: ['drone'], transcript: ' '.repeat(200) + 'a drone passes.' + ' context'.repeat(80) }
  }, tags: [{ name: 'frostline' }] };
  const result = findAssetMatches(asset, { q: 'drone', filename: 'scout', metadata: 'frostline', tags: ['frost'] });
  assert.equal(result.matchSource, 'videoTags');
  assert.deepEqual(result.matches[0], { kind: 'ai', field: 'videoTags', value: 'drone' });
  assert.ok(result.matches[1].value.length <= 122 && result.matches[1].value.includes('drone'));
  assert.deepEqual(result.matches.slice(2).map(match => match.kind), ['name', 'metadata', 'tag']);
  assert.deepEqual(findAssetMatches(asset, { q: 'videoTags', tags: [] }).matches, [{ kind: 'ai' }]);
});

test('metadata and AI searches cast JSON expressions to text for PostgreSQL', () => {
  const where = buildAssetSearchWhere({ metadata: 'redis', q: 'postgresql' });
  const [metadataCondition, aiCondition] = where[Op.and];
  assert.equal(metadataCondition.attribute.type, 'TEXT');
  assert.equal(metadataCondition.attribute.val.fn, 'jsonb_path_query_array');
  assert.equal(aiCondition.attribute.type, 'TEXT');
  assert.equal(aiCondition.attribute.val.path, 'metadata.ai');
});

test('metadata text search extracts scalar values instead of serializing JSON keys', () => {
  for (const term of ['button', 'project one', 'UI', 'type']) {
    const sql = postgresSearchSql({ metadata: term });
    assert.match(sql, /jsonb_path_query_array/);
    assert.match(sql, /@\.type\(\) == "string"/);
    assert.match(sql, new RegExp(`ILIKE '%${term}%'`, 'i'));
    assert.doesNotMatch(sql, /CAST\("Asset"\."metadata" AS TEXT\)/);
  }
});

test('AI matching reports imageTags, semanticTags, modelTags, audioTags, keywords, transcript, and summary sources', () => {
  const metadata = { ai: {
    imageTags: ['dashboard interface'],
    semanticTags: ['car', 'vehicle', 'transportation'],
    modelTags: ['3d model', 'low-poly'],
    audioTags: ['speech', 'music'],
    keywords: ['redis queue'],
    transcript: 'PostgreSQL stores structured metadata.',
    summary: 'Overview of digital formats'
  } };

  assert.equal(findAiMatch(metadata, 'dashboard').matchSource, 'imageTags');
  assert.equal(findAiMatch(metadata, 'transportation').matchSource, 'semanticTags');
  assert.equal(findAiMatch(metadata, 'low-poly').matchSource, 'modelTags');
  assert.equal(findAiMatch(metadata, 'music').matchSource, 'audioTags');
  assert.equal(findAiMatch(metadata, 'redis').matchSource, 'keywords');
  assert.equal(findAiMatch(metadata, 'postgresql').matchSource, 'transcript');
  assert.equal(findAiMatch(metadata, 'digital formats').matchSource, 'summary');
});

test('category filter matches the whole standard field value, ignoring case and escaping wildcards', () => {
  const categoryCondition = where => (where[Op.and] || []).find(item => item?.attribute?.val?.includes("->>'category'"));
  assert.equal(categoryCondition(buildAssetSearchWhere({ category: '  Texture & material ' })).logic[Op.iLike], 'Texture & material');
  assert.equal(categoryCondition(buildAssetSearchWhere({ category: '50%_off' })).logic[Op.iLike], '50\\%\\_off');
  assert.equal(categoryCondition(buildAssetSearchWhere({ category: '  ' })), undefined);
});
