const sharp = require('sharp');
const { rolePermissions, effectiveRole } = require('../middleware/rbac');
const { tgaImage, TGA_MIME } = require('./tga');

// Preview protection. P1: members who may not download an asset get a re-encoded copy of an image preview, never the
// original file's bytes (long edge at most 1280 px; animation and transparency stay; sprite sheets keep sharp pixels).
// P2: ordinary still images get a light visible watermark naming the viewing account pressed into that copy ("embedded");
// small images, sprite sheets and animations are left unmarked and the page shows a label over them instead ("overlay").
const PROTECTED_EDGE = 1280;
const MIN_EMBED_EDGE = 256;
const RASTER_NAME = /\.(png|jpe?g|gif|webp|bmp|tiff?|tga)$/i;
const RASTER_MIME = /^image\/(png|jpeg|gif|webp|bmp|tiff)$/i;
const MAX_ACTIVE = 4;
const MAX_WAITING = 64;
let active = 0;
const waiting = [];

// At most four copies are made at once; further requests wait their turn instead of failing (a library page loads many).
async function acquire() {
  if (active < MAX_ACTIVE) { active += 1; return; }
  if (waiting.length >= MAX_WAITING) throw Object.assign(new Error('The preview is busy. Try again.'), { status: 503 });
  await new Promise(resolve => waiting.push(resolve));
  active += 1;
}
function release() {
  active -= 1;
  const next = waiting.shift();
  if (next) next();
}

function needsProtectedPreview(req) {
  return !rolePermissions[effectiveRole(req)]?.includes('downloadAsset');
}

function isProtectableImage(name, mime) {
  return RASTER_NAME.test(name || '') || RASTER_MIME.test(mime || '') || mime === TGA_MIME;
}

const escapeXml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);

// Sparse diagonal text at low opacity, white with a dark outline so it shows on light and dark images, with one copy
// always through the centre of the picture.
function watermarkSvg(width, height, label) {
  const size = Math.max(14, Math.min(30, Math.round(Math.min(width, height) / 22)));
  // Leave a clear gap between copies (about 70% of the label's length) so the marks stay sparse rather than forming lines.
  const labelWidth = Math.round(size * 0.62 * String(label).length);
  const stepX = Math.max(Math.round(labelWidth * 1.7), Math.round(width / 2));
  const stepY = Math.max(size * 9, Math.round(height / 2.5));
  const text = escapeXml(label);
  const marks = [];
  for (let row = 0, y = -height; y <= height * 2; row += 1, y += stepY) {
    const shift = row % 2 ? stepX / 2 : 0;
    for (let x = -width; x <= width * 2; x += stepX) marks.push(`<text x="${Math.round(x + shift)}" y="${Math.round(y)}">${text}</text>`);
  }
  marks.push(`<text x="${Math.round(width / 2)}" y="${Math.round(height / 2)}">${text}</text>`);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`
    + `<g transform="rotate(-30 ${width / 2} ${height / 2})" font-family="DejaVu Sans, WenQuanYi Zen Hei, sans-serif" font-size="${size}" font-weight="600"`
    + ` text-anchor="middle" dominant-baseline="middle" fill="#ffffff" stroke="#000000" stroke-width="${Math.max(1, Math.round(size / 14))}" paint-order="stroke" opacity="0.24">`
    + `${marks.join('')}</g></svg>`);
}

function watermarkLabel(viewer) {
  return viewer ? `Aether Preview · ${viewer}` : 'Aether Preview';
}

async function protectedImage(bytes, name, mime, { pixelArt = false, viewer = '' } = {}) {
  await acquire();
  try {
    const tga = mime === TGA_MIME || /\.tga$/i.test(name || '');
    const animated = !tga && (/\.(gif|webp)$/i.test(name || '') || /^image\/(gif|webp)$/i.test(mime || ''));
    const source = tga ? tgaImage(bytes) : sharp(bytes, { animated, limitInputPixels: 100000000 });
    const meta = await source.metadata();
    const frames = animated ? (meta.pages || 1) : 1;
    const resized = source.clone().rotate().resize({ width: PROTECTED_EDGE, height: PROTECTED_EDGE, fit: 'inside', withoutEnlargement: true, kernel: pixelArt ? 'nearest' : 'lanczos3' });
    if (frames > 1) {
      const webp = /webp/i.test(mime || '') || /\.webp$/i.test(name || '');
      return { data: await (webp ? resized.webp({ quality: 80 }) : resized.gif()).toBuffer(), type: webp ? 'image/webp' : 'image/gif', watermark: 'overlay' };
    }
    // An alpha channel that is fully opaque (common in exported PNGs) does not need PNG: a JPEG copy is far smaller.
    const transparent = (tga || meta.hasAlpha) && !(await source.clone().stats()).isOpaque;
    const { data: pixels, info } = await resized.raw().toBuffer({ resolveWithObject: true });
    // Small copies and sprite sheets stay unmarked so the picture or animation remains usable; the page labels them instead.
    const embedded = !pixelArt && Math.min(info.width, info.height) >= MIN_EMBED_EDGE;
    let copy = sharp(pixels, { raw: { width: info.width, height: info.height, channels: info.channels } });
    if (embedded) copy = sharp(await copy.composite([{ input: watermarkSvg(info.width, info.height, watermarkLabel(viewer)), top: 0, left: 0 }]).png().toBuffer());
    const watermark = embedded ? 'embedded' : 'overlay';
    if (transparent) return { data: await copy.png({ compressionLevel: 9 }).toBuffer(), type: 'image/png', watermark };
    return { data: await copy.flatten({ background: '#ffffff' }).jpeg({ quality: 85, mozjpeg: true }).toBuffer(), type: 'image/jpeg', watermark };
  } finally {
    release();
  }
}

module.exports = { PROTECTED_EDGE, MIN_EMBED_EDGE, needsProtectedPreview, isProtectableImage, protectedImage, watermarkSvg, watermarkLabel };
