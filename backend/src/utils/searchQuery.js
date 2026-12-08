const { Op, cast, col, fn, json, literal, where: sqlWhere } = require('sequelize');
const { formats: TEXT_FORMATS, MEDIA_EXTENSIONS, mimeToFormat } = require('./textAssets');

const METADATA_SCALAR_PATH = '$.** ? (@.type() == "string" || @.type() == "number" || @.type() == "boolean")';

const TYPE_MIME_TYPES = {
  image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/tiff', 'image/x-tga', 'image/vnd.adobe.photoshop'],
  audio: ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/mp4'],
  video: ['video/mp4', 'video/webm', 'video/quicktime'],
  model: ['model/obj', 'model/fbx', 'model/gltf-binary', 'application/x-blender']
};
const textCategoryValues = ['documents', 'data', 'scripts', 'text'];
const suffixPattern = extensions => '[.](' + extensions.join('|') + ')$';
const textExtensions = Object.keys(TEXT_FORMATS);
const fontExtensions = ['ttf', 'otf'];
const knownAssetSuffixes = suffixPattern([...textExtensions, ...MEDIA_EXTENSIONS, ...fontExtensions, 'xlsx']);
const originalFilename = fn('coalesce', col('Asset.originalname'), '');
const normalizedMime = fn('lower', fn('trim', fn('split_part', col('Asset.mimetype'), ';', 1)));
function textTypeWhere(type) {
  const all = type === 'text';
  const matches = ext => all || TEXT_FORMATS[ext][0] === type;
  const knownMimes = Object.keys(mimeToFormat).filter(mime => matches(mimeToFormat[mime]));
  const mimeConditions = [sqlWhere(normalizedMime, { [Op.in]: knownMimes })];
  if (all || type === 'documents') {
    mimeConditions.push({ [Op.and]: [
      sqlWhere(normalizedMime, { [Op.like]: 'text/%' }),
      sqlWhere(normalizedMime, { [Op.notIn]: Object.keys(mimeToFormat).filter(mime => TEXT_FORMATS[mimeToFormat[mime]][0] !== 'documents') }),
    ] });
  }
  return { [Op.or]: [
    { originalname: { [Op.iRegexp]: suffixPattern(textExtensions.filter(matches)) } },
    { [Op.and]: [
      sqlWhere(originalFilename, { [Op.notIRegexp]: knownAssetSuffixes }),
      { [Op.or]: mimeConditions },
    ] },
  ] };
}

const AI_FIELDS = [
  ['videoTags', 10],
  ['imageTags', 10],
  ['semanticTags', 10],
  ['modelTags', 9],
  ['audioTags', 9],
  ['keywords', 8],
  ['summary', 5],
  ['transcript', 1]
];

const substringPattern = value => `%${value.trim().replace(/[\\%_]/g, '\\$&')}%`;

const containsText = (expression, value) => sqlWhere(
  cast(expression, 'TEXT'),
  { [Op.iLike]: substringPattern(value) }
);

const metadataValuesExpression = () => fn(
  'jsonb_path_query_array',
  cast(col('Asset.metadata'), 'JSONB'),
  literal(`'${METADATA_SCALAR_PATH}'`)
);

function uploadDateBoundary(value) {
  if (value === undefined) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) {
    const boundary = new Date(value);
    if (Number.isFinite(boundary.getTime()) && boundary.toISOString().slice(0, 19) === value.slice(0, 19)) return boundary;
  }
  throw Object.assign(new Error('Upload date bounds must be valid UTC timestamps.'), { code: 'INVALID_UPLOAD_DATE_RANGE' });
}

// Matches text extracted from the asset's current file version only. The pattern is passed as a replacement.
const DOCUMENT_CONTENT_MATCH = `EXISTS (SELECT 1 FROM "AssetDocumentPages" AS document_page
  WHERE document_page."assetId" = "Asset"."id" AND document_page."contentVersionId" = "Asset"."contentVersionId"
  AND document_page."text" ILIKE :documentContentPattern)`;

function documentContentReplacements(documentContent) {
  return documentContent?.trim() ? { documentContentPattern: substringPattern(documentContent) } : {};
}

function buildAssetSearchWhere({ filename, metadata, category, aiTag, q, type, date, uploadedFrom, uploadedBefore, documentContent } = {}) {
  const conditions = [];
  if (documentContent?.trim()) conditions.push(literal(DOCUMENT_CONTENT_MATCH));

  if (filename?.trim()) {
    const pattern = substringPattern(filename);
    conditions.push({
      [Op.or]: [
        { displayName: { [Op.iLike]: pattern } },
        { originalname: { [Op.iLike]: pattern } },
        { filename: { [Op.iLike]: pattern } }
      ]
    });
  }

  if (metadata?.trim()) conditions.push(containsText(metadataValuesExpression(), metadata));
  // Category is one standard metadata field; match the whole value, ignoring case.
  if (category?.trim()) conditions.push(sqlWhere(literal(`("Asset"."metadata"::jsonb->>'category')`), { [Op.iLike]: category.trim().replace(/[\\%_]/g, '\\$&') }));

  [...new Set([aiTag, q].filter(value => value?.trim()).map(value => value.trim()))]
    .forEach(value => conditions.push(containsText(json('metadata.ai'), value)));

  if (type === 'documents') conditions.push({ [Op.or]: [textTypeWhere(type), { mimetype: 'application/pdf' }, { originalname: { [Op.iRegexp]: suffixPattern(['pdf']) } }] });
  else if (type === 'data') conditions.push({ [Op.or]: [textTypeWhere(type), { originalname: { [Op.iRegexp]: suffixPattern(['xlsx']) } }] });
  else if (textCategoryValues.includes(type)) conditions.push(textTypeWhere(type));
  else if (type === 'fonts') conditions.push({ [Op.or]: [
    { originalname: { [Op.iRegexp]: suffixPattern(fontExtensions) } },
    { [Op.and]: [sqlWhere(originalFilename, { [Op.notIRegexp]: knownAssetSuffixes }),
      sqlWhere(normalizedMime, { [Op.in]: ['font/ttf', 'font/otf'] })] },
  ] });
  else if (Object.hasOwn(TYPE_MIME_TYPES, type)) conditions.push({ [Op.and]: [
    { mimetype: { [Op.in]: TYPE_MIME_TYPES[type] } },
    sqlWhere(originalFilename, { [Op.notIRegexp]: suffixPattern([...textExtensions, ...fontExtensions]) }),
  ] });

  const from = uploadDateBoundary(uploadedFrom);
  const before = uploadDateBoundary(uploadedBefore);
  if (from && before && from >= before) {
    throw Object.assign(new Error('The upload date range must end after it starts.'), { code: 'INVALID_UPLOAD_DATE_RANGE' });
  }
  if (from || before) {
    conditions.push({ uploadedAt: { ...(from && { [Op.gte]: from }), ...(before && { [Op.lt]: before }) } });
  } else if (date) {
    const start = new Date(`${date}T00:00:00.000Z`);
    const end = new Date(`${date}T23:59:59.999Z`);
    if (!Number.isNaN(start.getTime())) conditions.push({ uploadedAt: { [Op.between]: [start, end] } });
  }

  return conditions.length ? { [Op.and]: conditions } : {};
}

function assetSearchOrder(sort, direction) {
  const byId = ['id', 'DESC'];
  const order = direction === 'asc' ? 'ASC' : direction === 'desc' ? 'DESC' : null;
  if (sort === 'newest') return [['uploadedAt', order || 'DESC'], byId];
  if (sort === 'size') {
    const size = literal(`coalesce(CASE WHEN jsonb_typeof("Asset"."packageManifest"->'totalSize') = 'number'
      THEN ("Asset"."packageManifest"->>'totalSize')::numeric END, "Asset"."size")`);
    return [[size, order || 'DESC'], byId];
  }
  if (sort === 'name') {
    const displayName = fn('coalesce',
      fn('nullif', col('Asset.displayName'), ''),
      fn('nullif', col('Asset.originalname'), ''),
      col('Asset.filename'));
    return [[fn('lower', displayName), order || 'ASC'], byId];
  }
  return null;
}

function aiRelevanceOrder() {
  // The controller passes the search text as a Sequelize replacement. Only
  // fixed field names and weights are interpolated into this expression.
  const conditions = AI_FIELDS.map(([field, score]) => {
    const value = `("Asset"."metadata"::jsonb->'ai'->'${field}')`;
    return `WHEN EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(${value}) = 'array'
        THEN ${value} ELSE jsonb_build_array(${value}) END) AS match_value(value)
      WHERE strpos(lower(match_value.value), lower(:assetAiRelevance)) > 0
    ) THEN ${score}`;
  });
  return [[literal(`CASE ${conditions.join(' ')} ELSE 0 END`), 'DESC'], ...assetSearchOrder('newest')];
}

function matchingSnippet(value, needle) {
  if (value == null || typeof value === 'object') return '';
  const text = String(value);
  const index = text.toLowerCase().indexOf(needle);
  if (index < 0) return '';
  const start = Math.max(0, index - 24);
  const end = Math.min(text.length, Math.max(index + needle.length + 30, start + 84), start + 120);
  return `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function findAiMatch(metadata, query) {
  const needle = query?.trim().toLowerCase();
  const matches = [];
  let matchSource = '';
  let score = 0;
  if (needle) {
    for (const [field, weight] of AI_FIELDS) {
      const values = [metadata?.ai?.[field]].flat();
      for (const value of values) {
        const snippet = matchingSnippet(value, needle);
        if (!snippet) continue;
        if (!matchSource) { matchSource = field; score = weight; }
        matches.push({ kind: 'ai', field, value: snippet });
      }
    }
  }
  return { matchSource, score, matches };
}

function* metadataScalars(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) yield* metadataScalars(child);
  } else if (value != null) {
    yield value;
  }
}

function findAssetMatches(asset, { filename, metadata, q, aiTag, tags }) {
  const { matches, ...ai } = findAiMatch(asset.metadata, q);
  for (const term of new Set([q, aiTag].map(value => value?.trim()).filter(Boolean))) {
    const aiMatches = term === q?.trim() ? matches : findAiMatch(asset.metadata, term).matches;
    if (!aiMatches.length) matches.push({ kind: 'ai' });
    else if (aiMatches !== matches) matches.push(...aiMatches);
  }
  if (filename?.trim()) {
    const needle = filename.trim().toLowerCase();
    const name = [asset.displayName, asset.originalname].find(value => matchingSnippet(value, needle));
    matches.push({ kind: 'name', value: name });
  }
  if (metadata?.trim()) {
    const needle = metadata.trim().toLowerCase();
    const values = [...metadataScalars(asset.metadata)].map(value => matchingSnippet(value, needle)).filter(Boolean);
    matches.push(...(values.length ? values.map(value => ({ kind: 'metadata', value })) : [{ kind: 'metadata' }]));
  }
  if (tags.length) {
    const values = (asset.tags || []).map(tag => tag.name);
    matches.push(...(values.length ? values.map(value => ({ kind: 'tag', value })) : [{ kind: 'tag' }]));
  }
  const seen = new Set();
  const unique = matches.filter(match => {
    const key = `${match.kind}:${match.value?.toLowerCase() || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { ...(q?.trim() ? ai : {}), matches: unique.slice(0, 5), matchCount: unique.length };
}

const SNIPPET_LEAD = 60;
const SNIPPET_LENGTH = 200;
// Bounded page/snippet lookup for assets already selected by the scoped, paginated search query.
async function findDocumentMatches(sequelize, assetIds, documentContent) {
  const needle = documentContent?.trim();
  if (!needle || !assetIds.length) return new Map();
  const rows = await sequelize.query(`SELECT ranked."assetId", ranked."pageNumber", ranked.snippet, ranked."snippetStart", ranked."textLength", ranked."matchedPages"
    FROM (SELECT page."assetId", page."pageNumber",
        substring(page."text" FROM greatest(strpos(lower(page."text"), lower(:needle)) - ${SNIPPET_LEAD}, 1) FOR ${SNIPPET_LENGTH}) AS snippet,
        greatest(strpos(lower(page."text"), lower(:needle)) - ${SNIPPET_LEAD}, 1) AS "snippetStart", length(page."text") AS "textLength",
        count(*) OVER (PARTITION BY page."assetId") AS "matchedPages",
        row_number() OVER (PARTITION BY page."assetId" ORDER BY page."pageNumber") AS position
      FROM "AssetDocumentPages" AS page
      JOIN "Assets" AS asset ON asset."id" = page."assetId" AND asset."contentVersionId" = page."contentVersionId"
      WHERE page."assetId" IN (:assetIds) AND page."text" ILIKE :pattern) AS ranked
    WHERE ranked.position <= 3 ORDER BY ranked."assetId", ranked."pageNumber"`,
  { replacements: { needle, pattern: substringPattern(needle), assetIds }, type: sequelize.QueryTypes.SELECT });
  const matches = new Map();
  for (const row of rows) {
    const entry = matches.get(row.assetId) || { pages: [], matchedPages: Number(row.matchedPages) };
    entry.pages.push(snippetEntry(row, needle));
    matches.set(row.assetId, entry);
  }
  return matches;
}

function snippetEntry(row, needle) {
  const start = Number(row.snippetStart);
  const snippet = String(row.snippet || '').replace(/\s+/g, ' ').trim();
  const text = `${start > 1 ? '…' : ''}${snippet}${start - 1 + SNIPPET_LENGTH < Number(row.textLength) ? '…' : ''}`;
  // Offsets let the UI highlight the hit as plain text; omitted when case folding changes string length.
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  const highlight = index >= 0 && text.slice(index, index + needle.length).toLowerCase() === needle.toLowerCase() ? [index, needle.length] : undefined;
  return { pageNumber: row.pageNumber, snippet: text, ...(highlight && { highlight }) };
}

// Find within one file version's extracted pages (current file or a history version).
async function findDocumentPages(sequelize, { assetId, contentVersionId }, value, limit = 50) {
  const needle = value?.trim();
  if (!needle || !contentVersionId) return { matches: [], matchedPages: 0 };
  const rows = await sequelize.query(`SELECT page."pageNumber",
      substring(page."text" FROM greatest(strpos(lower(page."text"), lower(:needle)) - ${SNIPPET_LEAD}, 1) FOR ${SNIPPET_LENGTH}) AS snippet,
      greatest(strpos(lower(page."text"), lower(:needle)) - ${SNIPPET_LEAD}, 1) AS "snippetStart", length(page."text") AS "textLength",
      count(*) OVER () AS "matchedPages"
    FROM "AssetDocumentPages" AS page
    WHERE page."assetId" = :assetId AND page."contentVersionId" = :contentVersionId AND page."text" ILIKE :pattern
    ORDER BY page."pageNumber" LIMIT :limit`,
  { replacements: { needle, pattern: substringPattern(needle), assetId, contentVersionId, limit }, type: sequelize.QueryTypes.SELECT });
  return { matches: rows.map(row => snippetEntry(row, needle)), matchedPages: Number(rows[0]?.matchedPages || 0) };
}

module.exports = {
  documentContentReplacements, findDocumentMatches, findDocumentPages,
  aiRelevanceOrder, assetSearchOrder, buildAssetSearchWhere, findAiMatch, findAssetMatches, substringPattern,
  TYPE_MIME_TYPES, METADATA_SCALAR_PATH
};
