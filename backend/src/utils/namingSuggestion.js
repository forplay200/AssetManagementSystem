// AI-assisted naming: the image worker suggests a display name from the asset's game use.
// The suggestion is checked here and kept beside the AI tags, so it never waits for tag review.
const USAGES = ['normal', 'height', 'roughness', 'metallic', 'mask', 'albedo', 'trim', 'ui', 'background', 'sprite', 'icon'];
const SOURCES = ['user', 'filename', 'image'];
const MAX_NAME = 200;

// eslint-disable-next-line no-control-regex
const cleanName = value => (typeof value === 'string' && value.trim() && value.trim().length <= MAX_NAME && !/[\\/\u0000-\u001f]/.test(value) ? value.trim() : null);

// The stored form of a worker's suggestion, or null when it is missing or unusable. usage is null when the
// worker could not tell the use; names then still gives the name for each use the member may pick.
// The upload prefix and suffix go around each suggested name: {prefix}{use prefix}_{name}{suffix}{extension}.
function withUploadAffixes(name, affixes) {
  if (!affixes || (!affixes.prefix && !affixes.suffix)) return name;
  const match = /^(.*?)(\.[A-Za-z0-9]+)?$/.exec(name);
  return `${affixes.prefix || ''}${match[1]}${affixes.suffix || ''}${match[2] || ''}`;
}

function normalizeNamingSuggestion(raw, asset) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const names = {};
  for (const usage of USAGES) {
    const name = typeof raw.names?.[usage] === 'string' ? cleanName(withUploadAffixes(raw.names[usage], asset.metadata?.uploadNaming)) : null;
    if (name) names[usage] = name;
  }
  if (!Object.keys(names).length) return null;
  const usage = USAGES.includes(raw.usage) && names[raw.usage] ? raw.usage : null;
  const confidence = Number(raw.confidence);
  return {
    usage,
    confidence: Number.isFinite(confidence) ? Math.round(Math.min(1, Math.max(0, confidence)) * 1000) / 1000 : 0,
    source: SOURCES.includes(raw.source) ? raw.source : 'image',
    reason: typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 200) : '',
    alternatives: Array.isArray(raw.alternatives) ? [...new Set(raw.alternatives.filter(value => USAGES.includes(value) && value !== usage && names[value]))].slice(0, 3) : [],
    suggestedName: usage ? names[usage] : null,
    names,
    sourceFilename: asset.filename,
    createdAt: new Date().toISOString()
  };
}

module.exports = { USAGES, normalizeNamingSuggestion };
