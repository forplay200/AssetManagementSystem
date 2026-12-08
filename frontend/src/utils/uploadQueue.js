import { assetTypeOptions } from './textAssets';
import { FONT_MAX_BYTES, isFontFilename } from './fontAssets';

const MiB = 1024 * 1024;
const ACCEPTED = new Set(assetTypeOptions.flatMap(([, , extensions]) => extensions));
const SYSTEM_FILES = new Set(['thumbs.db', 'desktop.ini']);
const isVideo = name => /\.(mp4|webm|mov)$/i.test(name);
const isModelPackageFile = name => /\.(obj|fbx)$/i.test(name);
const isCompanionFile = name => /\.(mtl|png|jpe?g|tga)$/i.test(name);
const extensionOf = name => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');
const pathOf = file => file.relativePath || file.webkitRelativePath || file.name;
const fileKey = file => `${pathOf(file)}:${file.size}:${file.lastModified}`;
let nextId = 0;

// Hidden and operating-system files that come along with folders; they are left out without being listed.
export function isIgnoredFile(path) {
  const name = path.split('/').pop();
  return name.startsWith('.') || SYSTEM_FILES.has(name.toLowerCase());
}

// Why a file cannot be uploaded as part of a batch, or '' when it can. Mirrors the single-file checks.
export function batchSkipReason(file) {
  const extension = extensionOf(file.name);
  if (extension === 'mtl') return 'Add an MTL file together with its OBJ model, or in the model’s Settings.';
  if (!ACCEPTED.has(extension)) return `.${extension || 'unknown'} files are not supported.`;
  if (isFontFilename(file.name) && file.size > FONT_MAX_BYTES) return 'Font files must be 20 MiB or smaller.';
  if (isVideo(file.name) && file.size > 100 * MiB) return 'Video files must be 100 MiB or smaller.';
  if (!isVideo(file.name) && file.size > 50 * MiB) return 'Files other than video must be 50 MiB or smaller.';
  return '';
}

// One file keeps the single-asset flow, and one OBJ/FBX with only its companion files stays a model package.
// Anything else becomes a batch where every file is uploaded as its own asset.
export function classifySelection(files) {
  const candidates = files.filter(file => !isIgnoredFile(pathOf(file)));
  if (!candidates.length) return { mode: 'none' };
  if (candidates.length === 1) return { mode: 'single', main: candidates[0], companions: [] };
  const models = candidates.filter(file => isModelPackageFile(file.name));
  if (models.length === 1 && candidates.every(file => file === models[0] || isCompanionFile(file.name))) {
    return { mode: 'package', main: models[0], companions: candidates.filter(file => file !== models[0]) };
  }
  return { mode: 'batch', files: candidates };
}

// Turns chosen files into batch rows, leaving out system files and exact duplicates of rows already listed.
// settingsFor can give a file its own upload settings, for example ones chosen before it joined the list.
export function queueItems(files, existing = [], settingsFor = () => undefined) {
  const seen = new Set(existing.map(item => fileKey(item.file)));
  const items = [];
  for (const file of files) {
    const path = pathOf(file);
    if (isIgnoredFile(path) || seen.has(fileKey(file))) continue;
    seen.add(fileKey(file));
    const reason = batchSkipReason(file);
    nextId += 1;
    items.push({ id: `upload-${nextId}`, file, path, status: reason ? 'skipped' : 'ready', reason, progress: 0, settings: settingsFor(file) || {} });
  }
  return items;
}

const folderOf = file => { const path = pathOf(file); return path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''; };
const baseOf = name => name.replace(/\.[^.]+$/, '').toLowerCase();
const nameOf = path => path.split(/[\\/]/).pop().toLowerCase();
const TEXTURE_LINE = /^\s*(?:map_\w+|bump|disp|decal|refl|norm)\s+(.+?)\s*$/i;
const readText = file => (typeof file.text === 'function' ? file.text() : new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsText(file);
}));
let companionId = 0;

// When files arrive together, an OBJ takes its MTL (same folder; same name, or the folder's only MTL) and the
// textures that MTL names, so they become one model package instead of separate assets. FBX textures are usually
// embedded, so FBX files are left for their Settings.
export async function pairModelCompanions(files) {
  const taken = new Set();
  const companions = new Map();
  for (const model of files.filter(file => /\.obj$/i.test(file.name))) {
    const folder = folderOf(model);
    const materials = files.filter(file => !taken.has(file) && /\.mtl$/i.test(file.name) && folderOf(file) === folder);
    const material = materials.find(file => baseOf(file.name) === baseOf(model.name)) || (materials.length === 1 ? materials[0] : null);
    if (!material) continue;
    taken.add(material);
    const attached = [material];
    let text = '';
    try { text = await readText(material); } catch { /* the MTL is still attached; textures can be added in Settings */ }
    const wanted = new Set(text.split(/\r?\n/).map(line => TEXTURE_LINE.exec(line)?.[1]).filter(Boolean).map(value => nameOf(value.split(/\s+/).pop())));
    for (const image of files) {
      if (taken.has(image) || !/\.(png|jpe?g|tga)$/i.test(image.name) || !wanted.has(image.name.toLowerCase())) continue;
      taken.add(image);
      attached.push(image);
    }
    const resources = [];
    for (const file of attached) {
      companionId += 1;
      const path = pathOf(file);
      resources.push({ id: `companion-${companionId}`, path: path.startsWith(folder) && path.length > folder.length ? path.slice(folder.length) : file.name, kind: /\.mtl$/i.test(file.name) ? 'material' : 'texture', file });
    }
    companions.set(model, resources);
  }
  return { files: files.filter(file => !taken.has(file)), companions };
}

// Errors that would fail every remaining file the same way (signed out, no permission, allowance used up).
export const stopsBatch = error => [401, 403, 429].includes(error?.response?.status);

// The entries in a drop when it contains a folder, read while the drop event is still active; null when only files were dropped.
export function droppedEntries(dataTransfer) {
  const entries = Array.from(dataTransfer?.items || []).map(item => item.webkitGetAsEntry?.()).filter(Boolean);
  return entries.some(entry => entry.isDirectory) ? entries : null;
}

const withPath = (file, path) => {
  try { Object.defineProperty(file, 'relativePath', { value: path, configurable: true }); } catch { /* the bare file name is shown instead */ }
  return file;
};
const call = (target, method) => new Promise((resolve, reject) => target[method](resolve, reject));

// Reads every file inside dropped folders, keeping each file's path inside its folder.
export async function filesFromEntries(entries) {
  const files = [];
  const walk = async entry => {
    if (entry.isFile) {
      files.push(withPath(await call(entry, 'file'), entry.fullPath.replace(/^\//, '')));
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    // readEntries returns large folders in chunks, so keep reading until it returns nothing.
    for (let chunk = await call(reader, 'readEntries'); chunk.length; chunk = await call(reader, 'readEntries')) {
      for (const child of chunk) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry);
  return files;
}
