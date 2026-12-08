const path = require('path');

// A display name always ends with the file's own extension, so a renamed or downloaded file still opens:
// "crate" and "crate.PNG" both become "crate.png" for a PNG. A file without an extension is left as typed.
function withOriginalExtension(name, originalname) {
  const extension = path.extname(originalname || '');
  if (!extension) return name;
  const own = path.extname(name);
  const base = own && own.toLowerCase() === extension.toLowerCase() ? name.slice(0, -own.length) : name;
  return base + extension;
}

// The file name a download gets: the asset's display name with the extension of the file being downloaded (the current
// file, or an older version's file), with characters that file systems refuse replaced.
function downloadName(asset, sourceName = asset.originalname) {
  const extension = path.extname(sourceName || '');
  let base = String(asset.displayName || sourceName || `asset-${asset.id}`);
  const own = path.extname(base);
  if (own && [extension, path.extname(asset.originalname || '')].some(value => value && value.toLowerCase() === own.toLowerCase())) base = base.slice(0, -own.length);
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || `asset-${asset.id}`;
  return base + extension;
}

module.exports = { withOriginalExtension, downloadName };
