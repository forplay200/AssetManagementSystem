const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const sharp = require('sharp');

// Blender source files are stored as they are. The only preview is the small thumbnail Blender writes near the start
// of the file (the TEST block), which can be read without running Blender. There is no 3D preview or AI analysis.
const BLEND_MIME = 'application/x-blender';
// The thumbnail sits near the start, so compressed files are never decompressed in full.
const SCAN_LIMIT = 16 * 1024 * 1024;
const MAX_PREVIEW_SIDE = 1024;

const isBlendAsset = asset => asset?.mimetype === BLEND_MIME || asset?.mimeType === BLEND_MIME ||
  /\.blend$/i.test(asset?.originalname || asset?.originalName || '');
const sourceOf = record => record.filename || record.fileName;
const validKey = key => typeof key === 'string' && /^[a-f0-9-]{36}\.blend$/i.test(key);
const derivedKey = key => (validKey(key) ? `blend-derived/${key}/preview.png` : null);
const derivedSource = key => /^blend-derived\/([a-f0-9-]{36}\.blend)\/preview\.png$/i.exec(key)?.[1] || key;
const technicalOf = record => {
  const technical = record?.metadata?.technical;
  return isBlendAsset(record) && technical?.type === 'blend' ? technical : null;
};
const previewKey = record => (technicalOf(record)?.preview?.status === 'ready' ? derivedKey(sourceOf(record)) : null);
const derivedKeys = record => { const key = previewKey(record); return key ? [key] : []; };
const fail = message => Object.assign(new Error(message), { status: 400, code: 'INVALID_BLEND' });

async function readMagic(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0);
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

function compressionOf(magic) {
  if (magic.length >= 2 && magic[0] === 0x1f && magic[1] === 0x8b) return 'gzip';
  if (magic.length >= 4 && magic.readUInt32LE(0) === 0xfd2fb528) return 'zstd';
  return 'none';
}

// The first SCAN_LIMIT bytes of the file after decompression.
function readStart(file, compression) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const source = fs.createReadStream(file);
    const stream = compression === 'gzip' ? source.pipe(zlib.createGunzip())
      : compression === 'zstd' ? source.pipe(zlib.createZstdDecompress()) : source;
    const stop = () => { source.destroy(); if (stream !== source) stream.destroy(); };
    const finish = () => { if (settled) return; settled = true; stop(); resolve(Buffer.concat(chunks, total)); };
    const failed = error => { if (settled) return; settled = true; stop(); reject(error); };
    stream.on('data', chunk => { chunks.push(chunk); total += chunk.length; if (total >= SCAN_LIMIT) finish(); });
    stream.on('end', finish);
    stream.on('error', failed);
    source.on('error', failed);
  });
}

// "BLENDER-v402": pointer size (_ = 4 bytes, - = 8), endianness (v little, V big) and version 4.2.
// Blender 5.0 and later write "BLENDER17-01v0500" and use 32-byte block headers with 64-bit lengths.
function parseHeader(bytes) {
  if (bytes.length < 12 || bytes.toString('latin1', 0, 7) !== 'BLENDER') return null;
  if (bytes.toString('latin1', 7, 9) === '17' && bytes[9] === 0x2d && bytes.length >= 17) {
    const endian = bytes.toString('latin1', 12, 13);
    if (!['v', 'V'].includes(endian)) return null;
    return { headerSize: 17, blockHeader: 32, large: true, littleEndian: endian === 'v', version: bytes.toString('latin1', 13, 17) };
  }
  const pointer = bytes.toString('latin1', 7, 8), endian = bytes.toString('latin1', 8, 9);
  if (!['_', '-'].includes(pointer) || !['v', 'V'].includes(endian)) return null;
  return { headerSize: 12, blockHeader: pointer === '-' ? 24 : 20, large: false, littleEndian: endian === 'v', version: bytes.toString('latin1', 9, 12) };
}

const versionLabel = raw => {
  const number = Number(raw);
  return Number.isInteger(number) && number > 0 ? `${Math.floor(number / 100)}.${number % 100}` : null;
};

// Walks the file blocks until the thumbnail (TEST) or the end of the scanned bytes.
function findPreview(bytes, header) {
  const int32 = at => (header.littleEndian ? bytes.readInt32LE(at) : bytes.readInt32BE(at));
  const int64 = at => Number(header.littleEndian ? bytes.readBigInt64LE(at) : bytes.readBigInt64BE(at));
  let offset = header.headerSize;
  while (offset + header.blockHeader <= bytes.length) {
    const code = bytes.toString('latin1', offset, offset + 4);
    const length = header.large ? int64(offset + 16) : int32(offset + 4);
    const data = offset + header.blockHeader;
    if (!Number.isSafeInteger(length) || length < 0) return { status: 'unreadable' };
    if (code === 'TEST') {
      if (data + 8 > bytes.length) return { status: 'unreadable' };
      const width = int32(data), height = int32(data + 4);
      const size = width * height * 4;
      if (width < 1 || height < 1 || width > MAX_PREVIEW_SIDE || height > MAX_PREVIEW_SIDE || length < 8 + size || data + 8 + size > bytes.length) return { status: 'unreadable' };
      return { status: 'ready', width, height, pixels: bytes.subarray(data + 8, data + 8 + size) };
    }
    if (code === 'ENDB' || code === 'DNA1') return { status: 'missing' };
    offset = data + length;
  }
  return { status: 'missing' };
}

// Reads the Blender version and saved thumbnail. The thumbnail is written next to the upload as a PNG derivative.
async function inspectBlend(source) {
  const compression = compressionOf(await readMagic(source));
  if (compression === 'zstd' && typeof zlib.createZstdDecompress !== 'function') {
    return { technical: { type: 'blend', compression, preview: { status: 'unreadable' } }, derivatives: [] };
  }
  let bytes;
  try { bytes = await readStart(source, compression); } catch { throw fail('This Blender file could not be read.'); }
  const header = parseHeader(bytes);
  if (!header) throw fail('This is not a Blender (.blend) file.');
  const found = findPreview(bytes, header);
  const technical = { type: 'blend', blenderVersion: versionLabel(header.version), compression, preview: { status: found.status } };
  if (found.status !== 'ready') return { technical, derivatives: [] };
  // Blender stores the image bottom row first.
  const row = found.width * 4;
  const flipped = Buffer.alloc(found.pixels.length);
  for (let y = 0; y < found.height; y += 1) found.pixels.copy(flipped, (found.height - 1 - y) * row, y * row, (y + 1) * row);
  const file = path.join(path.dirname(source), `blend-preview-${crypto.randomUUID()}.png`);
  await sharp(flipped, { raw: { width: found.width, height: found.height, channels: 4 } }).png().toFile(file);
  technical.preview = { status: 'ready', width: found.width, height: found.height };
  return { technical, derivatives: [{ kind: 'preview', file, mime: 'image/png', size: (await fs.promises.stat(file)).size }] };
}

module.exports = { BLEND_MIME, isBlendAsset, sourceOf, derivedKey, derivedSource, derivedKeys, previewKey, technicalOf, inspectBlend };
