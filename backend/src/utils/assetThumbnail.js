const { addAbortSignal } = require('node:stream');
const sharp = require('sharp');
const { TGA_MIME, tgaImage } = require('./tga');

const IMAGE_BYTES = 50 * 1024 * 1024;
const FRAME_BYTES = 1024 * 1024;
const CACHE_LIMIT = 48;
const MAX_CONCURRENT = 3;
const cache = new Map();
let active = 0;

function thumbnailError(message, status) {
  return Object.assign(new Error(message), { status });
}

function isThumbnailImage(asset) {
  const mime = asset.mimetype?.toLowerCase();
  return ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/tiff', TGA_MIME].includes(mime)
    || ((!mime || mime === 'application/octet-stream') && /\.(png|jpe?g|gif|webp)$/i.test(asset.originalname || ''));
}

function hasRasterSignature(bytes) {
  return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    || bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    || ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))
    || (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    || ['II*\0', 'MM\0*'].includes(bytes.toString('latin1', 0, 4));
}

async function readThumbnailSource(open, limit, signal) {
  const source = addAbortSignal(signal, await open());
  const chunks = [];
  let size = 0;
  for await (const chunk of source) {
    size += chunk.length;
    if (size > limit) throw thumbnailError('The thumbnail source is too large.', 422);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function renderThumbnail(cacheKey, open, { video, tga, signal }) {
  signal.throwIfAborted();
  const cached = cache.get(cacheKey);
  if (cached) {
    cache.delete(cacheKey);
    cache.set(cacheKey, cached);
    return cached;
  }
  if (active >= MAX_CONCURRENT) throw thumbnailError('Thumbnail generation is busy.', 503);
  active++;
  try {
    const bytes = await readThumbnailSource(open, video ? FRAME_BYTES : IMAGE_BYTES, signal);
    if (!tga && !hasRasterSignature(bytes)) throw thumbnailError('This file does not have a supported thumbnail.', 422);
    let thumbnail;
    try {
      thumbnail = await (tga ? tgaImage(bytes) : sharp(bytes, { limitInputPixels: 16777216, pages: 1 }))
        .rotate()
        .resize({ width: 320, height: 192, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
    } catch {
      throw thumbnailError('This file could not be resized for a thumbnail.', 422);
    }
    signal.throwIfAborted();
    if (cache.size >= CACHE_LIMIT && !cache.has(cacheKey)) cache.delete(cache.keys().next().value);
    cache.set(cacheKey, thumbnail);
    return thumbnail;
  } finally {
    active--;
  }
}

module.exports = { isThumbnailImage, renderThumbnail };
