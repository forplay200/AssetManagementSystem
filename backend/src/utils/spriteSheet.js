const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const sharp = require('sharp');
const MAX_SHEET_BYTES = 50 * 1024 * 1024;
const MAX_PIXELS = 16_777_216;
const FIELDS = ['frameWidth', 'frameHeight', 'startFrame', 'frameCount', 'fps', 'loop'];
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const isPng = asset => /\.png$/i.test(asset?.originalname || '');
const fail = (message, field, status = 400) => Object.assign(new Error(message), { status, code: 'INVALID_SPRITE_SHEET', field });
let inspecting = 0;

function pngDimensions(bytes) {
  if (!bytes.subarray(0, 8).equals(signature)) throw fail('Sprite sheets must be valid static PNG files.');
  let dimensions, complete = false;
  for (let p = 8; p + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(p), tag = bytes.toString('ascii', p + 4, p + 8), end = p + 12 + length;
    if (end > bytes.length) throw fail('The PNG contains a truncated image chunk.');
    if (p === 8) {
      if (tag !== 'IHDR' || length !== 13) throw fail('The PNG image header is invalid.');
      const width = bytes.readUInt32BE(p + 8), height = bytes.readUInt32BE(p + 12);
      if (!width || !height || width * height > MAX_PIXELS) throw fail('Sprite sheets are limited to 16,777,216 decoded pixels.');
      dimensions = { width, height };
    }
    if (['acTL', 'fcTL', 'fdAT'].includes(tag)) throw fail('Animated PNG (APNG) cannot be used as a sprite sheet. Select a static PNG.');
    if (tag === 'IEND' && !length) { complete = true; break; }
    p = end;
  }
  if (!dimensions || !complete) throw fail('The PNG image is incomplete.');
  return dimensions;
}

async function inspectSpriteSource(readBytes) {
  if (inspecting >= 2) throw fail('Sprite sheet validation is busy. Try again shortly.', undefined, 503);
  inspecting++;
  try {
    const bytes = await readBytes();
    if (bytes.length > MAX_SHEET_BYTES) throw fail('Sprite sheet files must be 50 MiB or smaller.');
    const dimensions = pngDimensions(bytes);
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'warning', sequentialRead: true }).timeout({ seconds: 8 });
    const info = await image.metadata();
    if (info.format !== 'png' || info.width !== dimensions.width || info.height !== dimensions.height || (info.pages || 1) !== 1) throw fail('Sprite sheets must be static PNG files.');
    await image.stats(); // Force decode: a valid header alone does not prove that pixel data can be read.
    return dimensions;
  } catch (error) {
    if (error.status) throw error;
    throw fail('The PNG pixel data could not be decoded.');
  } finally { inspecting--; }
}

function normalizeSpriteSheet(input, dimensions) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !FIELDS.includes(key))) {
    throw fail('Provide only frame width, frame height, start frame, frame count, FPS and loop.');
  }
  const { frameWidth, frameHeight, startFrame, frameCount, fps, loop } = input;
  const { width, height } = dimensions;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS) {
    throw fail('The sprite sheet dimensions exceed the supported pixel budget.');
  }
  const integer = (value, min, max, field, label) => {
    if (!Number.isSafeInteger(value) || value < min || value > max) throw fail(label + ' must be a whole number from ' + min + ' to ' + max + '.', field);
  };
  integer(frameWidth, 1, width, 'frameWidth', 'Frame width');
  integer(frameHeight, 1, height, 'frameHeight', 'Frame height');
  if (width % frameWidth) throw fail('Frame width must divide the PNG width (' + width + ' px) exactly.', 'frameWidth');
  if (height % frameHeight) throw fail('Frame height must divide the PNG height (' + height + ' px) exactly.', 'frameHeight');
  const columns = width / frameWidth, rows = height / frameHeight;
  if (!Number.isSafeInteger(startFrame) || startFrame < 0 || startFrame >= columns * rows) throw fail('Start frame must be within the sheet (1–' + columns * rows + ' in the preview).', 'startFrame');
  integer(frameCount, 1, 256, 'frameCount', 'Frame count');
  if (startFrame + frameCount > columns * rows) throw fail('The selected frames extend beyond the ' + columns * rows + ' available cells.', 'frameCount');
  integer(fps, 1, 60, 'fps', 'FPS');
  if (typeof loop !== 'boolean') throw fail('Loop must be true or false.', 'loop');
  return { schemaVersion: 1, order: 'row-major', width, height, frameWidth, frameHeight, startFrame, frameCount, fps, loop };
}

function bindSpriteSheet(normalized, contentVersionId) {
  const configHash = crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  return { ...normalized, sourceContentVersionId: contentVersionId, configHash };
}
function currentSpriteSheet(asset) {
  const config = asset?.metadata?.spriteSheet;
  if (!isPng(asset) || !asset.contentVersionId || config?.schemaVersion !== 1 || config.sourceContentVersionId !== asset.contentVersionId ||
      !/^[a-f0-9]{64}$/.test(config.configHash)) return null;
  try {
    const verified = bindSpriteSheet(normalizeSpriteSheet(publicSpriteSettings(config), config), asset.contentVersionId);
    return verified.configHash === config.configHash ? verified : null;
  } catch { return null; }
}
function parseSpriteUpload(body) {
  if (!Object.hasOwn(body, 'spriteSheet')) return undefined;
  try { return JSON.parse(body.spriteSheet); } catch { throw fail('Invalid sprite sheet configuration.'); }
}
async function prepareSpriteUpload(format, main, body, currentAsset) {
  const input = parseSpriteUpload(body);
  if (format !== 'png') {
    if (input != null) throw fail('Only PNG files can be configured as sprite sheets.');
    return null;
  }
  if (input === undefined && currentSpriteSheet(currentAsset)) throw fail('Confirm the sprite sheet grid for this PNG version or choose to upload it as an ordinary image.');
  if (input == null) return null;
  return normalizeSpriteSheet(input, await inspectSpriteSource(() => fs.readFile(main.path)));
}
async function boundedPng(stream) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_SHEET_BYTES) throw fail('Sprite sheet files must be 50 MiB or smaller.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
const publicSpriteSettings = config => config ? Object.fromEntries(FIELDS.map(field => [field, config[field]])) : null;
const sampleFrames = config => [...new Set([config.startFrame, config.startFrame + Math.floor((config.frameCount - 1) / 2), config.startFrame + config.frameCount - 1])];
module.exports = { isPng, fail, MAX_SHEET_BYTES, normalizeSpriteSheet, inspectSpriteSource, bindSpriteSheet, currentSpriteSheet,
  prepareSpriteUpload, boundedPng, publicSpriteSettings, sampleFrames };
