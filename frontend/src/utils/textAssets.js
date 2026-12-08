import formats from './textFormats.json';

const mimeFormats = new Map([
  ...Object.entries(formats).map(([ext, [, mime]]) => [mime, ext]),
  ['application/javascript', 'js'], ['text/xml', 'xml'], ['text/yaml', 'yaml'], ['application/x-yaml', 'yaml'],
]);
const categories = [['documents', 'Documents'], ['data', 'Data & Configuration'], ['scripts', 'Scripts']];
export const textExtensions = Object.keys(formats);
// PDF belongs to the Documents filter but is never decoded as UTF-8 text.
const categoryExtras = { documents: ['pdf'], data: ['xlsx'] };
export const isWorkbook = (info = {}) => /\.xlsx$/i.test(info.originalname || '') || info.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const textCategoryOptions = categories.map(([id, label]) => [
  id, label, [...textExtensions.filter(ext => formats[ext][0] === id), ...(categoryExtras[id] || [])],
]);
const mediaOptions = [
  ['image', 'Images', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'tga', 'tif', 'tiff', 'psd']],
  ['audio', 'Audio', ['mp3', 'wav', 'ogg', 'm4a']],
  ['video', 'Videos', ['mp4', 'webm', 'mov']],
  ['model', '3D models', ['obj', 'fbx', 'glb', 'blend']],
  ['fonts', 'Fonts', ['ttf', 'otf']],
];
export const assetTypeOptions = [
  ['', 'All types', []],
  ...mediaOptions,
  ...textCategoryOptions,
];
const mediaExtensions = new Set([...mediaOptions.flatMap(([, , extensions]) => extensions), 'pdf', 'xlsx']);
export const legacyTextOption = ['text', 'All text assets', textExtensions];
const labels = Object.fromEntries(categories);
export const textTypeLabel = format => labels[formats[format]?.[0]];
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const MAX_TEXT_CHARS = 100000;
export function textFormat(info = {}) {
  const ext = (info.originalname || '').match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  const mime = (info.mimetype || '').split(';')[0].trim().toLowerCase();
  if (Object.hasOwn(formats, ext)) return ext;
  if (mediaExtensions.has(ext)) return null;
  return mimeFormats.get(mime) || (mime.startsWith('text/') ? 'txt' : null);
}
export function displaySlice(text, max = MAX_TEXT_CHARS) {
  const end = /[\ud800-\udbff]/.test(text[max - 1] || '') && text.length > max ? max - 1 : max;
  return text.slice(0, end);
}
