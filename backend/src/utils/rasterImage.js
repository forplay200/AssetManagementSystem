const sharp = require('sharp');

// WebP and TIFF are decoded by the libvips build bundled with sharp; browsers cannot
// display TIFF, so inline previews are converted to PNG by the controller.
const RASTER_MIME = Object.freeze({ webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff' });
const SHARP_FORMAT = Object.freeze({ webp: 'webp', tif: 'tiff', tiff: 'tiff' });
const MAX_PIXELS = 16777216;

function invalid(message) { return Object.assign(new Error(message), { status: 400 }); }

async function inspectRaster(file, format) {
  const label = format === 'webp' ? 'WebP' : 'TIFF';
  let info;
  try { info = await sharp(file, { limitInputPixels: MAX_PIXELS, pages: 1 }).metadata(); } catch {
    throw invalid('The ' + label + ' image could not be read.');
  }
  if (info.format !== SHARP_FORMAT[format]) throw invalid('This file is not a ' + label + ' image; renaming a file does not convert it.');
  if (!info.width || !info.height || info.width * info.height > MAX_PIXELS) throw invalid(label + ' images must be at most 16,777,216 pixels (for example 4096 × 4096).');
  // Metadata only reads the header, so decode the first page once to reject truncated or corrupt data.
  try { await sharp(file, { limitInputPixels: MAX_PIXELS, pages: 1 }).resize(8, 8, { fit: 'inside' }).raw().toBuffer(); } catch {
    throw invalid('The ' + label + ' image is damaged or uses an unsupported encoding.');
  }
  return { type: 'image', format, width: info.width, height: info.height, pages: info.pages || 1,
    channels: info.channels, hasAlpha: Boolean(info.hasAlpha), bitDepth: info.depth || null, colorSpace: info.space || null };
}

async function rasterPreview(bytes) {
  return sharp(bytes, { limitInputPixels: MAX_PIXELS, pages: 1 })
    .rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
}

module.exports = { RASTER_MIME, inspectRaster, rasterPreview };
