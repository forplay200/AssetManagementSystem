const fs = require('node:fs');
const formats = require('./textFormats.json');

const MAX_TEXT_PREVIEW = 2 * 1024 * 1024;
const MEDIA_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'tga', 'tif', 'tiff', 'psd', 'mp3', 'wav', 'ogg', 'm4a', 'mp4', 'webm', 'mov', 'fbx', 'obj', 'glb', 'blend', 'pdf'];
const mediaExtensions = new Set([...MEDIA_EXTENSIONS, 'xlsx', 'ttf', 'otf']);
const MIME_ALIASES = { 'application/javascript': 'js', 'text/xml': 'xml', 'text/yaml': 'yaml', 'application/x-yaml': 'yaml' };
const mimeToFormat = { ...Object.fromEntries(Object.entries(formats).map(([ext, [, mime]]) => [mime, ext])), ...MIME_ALIASES };
const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const extension = name => String(name || '').match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
function textExtension(name) {
  const ext = extension(name);
  return Object.hasOwn(formats, ext) ? ext : null;
}
function textFormat(name, mime) {
  const ext = extension(name);
  if (Object.hasOwn(formats, ext)) return ext;
  if (mediaExtensions.has(ext)) return null;
  const normalized = String(mime || '').split(';')[0].trim().toLowerCase();
  return Object.hasOwn(mimeToFormat, normalized) ? mimeToFormat[normalized] : normalized.startsWith('text/') ? 'txt' : null;
}
async function inspectText(file, extension, size) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const invalid = () => Object.assign(new Error('Text files must be valid UTF-8. Save the file as UTF-8 and try again.'), { status: 400, code: 'INVALID_TEXT_ENCODING' });
  let first = true;
  let bom = false;
  function check(bytes, stream) {
    let decoded;
    try { decoded = decoder.decode(bytes, { stream }); } catch { throw invalid(); }
    if (first && decoded.length) { bom = decoded.startsWith('\ufeff'); first = false; }
    if (invalidText.test(decoded)) throw invalid();
  }
  for await (const chunk of fs.createReadStream(file)) check(chunk, true);
  check(undefined, false);
  return { type: 'text', category: formats[extension][0], format: extension === 'yml' ? 'yaml' : extension, extension, encoding: bom ? 'UTF-8 BOM' : 'UTF-8', byteCount: size };
}

function previewTooLarge() {
  return Object.assign(new Error('This file exceeds the 2 MiB text preview limit.'), { status: 413, code: 'TEXT_PREVIEW_TOO_LARGE' });
}
async function readTextPreview(stream) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > MAX_TEXT_PREVIEW) throw previewTooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

module.exports = { formats, mimeToFormat, MEDIA_EXTENSIONS, textExtension, textFormat, inspectText, MAX_TEXT_PREVIEW, previewTooLarge, readTextPreview };
