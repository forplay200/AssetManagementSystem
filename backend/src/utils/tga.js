const sharp = require('sharp');

const MAX_TEXTURE_PIXELS = 16777216;
const TGA_MIME = 'image/x-tga';
const TECHNICAL_TEXTURES = ['normal', 'roughness', 'metallic', 'mask'];

function decodeTga(bytes) {
  const invalid = () => { throw new Error('Invalid TGA. Use 8-bit grayscale, 24-bit RGB, or 32-bit RGBA, with optional RLE.'); };
  if (bytes.length < 18) invalid();
  const type = bytes[2];
  const width = bytes.readUInt16LE(12);
  const height = bytes.readUInt16LE(14);
  const depth = bytes[16];
  const descriptor = bytes[17];
  const gray = type === 3 || type === 11;
  const rle = type === 10 || type === 11;
  if (bytes[1] || ![2, 3, 10, 11].includes(type) || (descriptor & 192)
      || !(gray ? depth === 8 : depth === 24 || depth === 32) || !width || !height) invalid();
  const count = width * height;
  if (count > MAX_TEXTURE_PIXELS) throw new Error('TGA exceeds the 16,777,216 pixel limit.');
  const channels = depth / 8;
  let offset = 18 + bytes[0];
  if (offset >= bytes.length || (!rle && offset + count * channels > bytes.length)) invalid();
  const pixels = Buffer.allocUnsafe(count * 4);
  let written = 0;
  while (written < count) {
    const packet = rle ? bytes[offset++] : 0;
    if (packet === undefined) invalid();
    const repeated = Boolean(packet & 128);
    const size = rle ? (packet & 127) + 1 : count;
    if (written + size > count || offset + (repeated ? 1 : size) * channels > bytes.length) invalid();
    for (let i = 0; i < size; i++, written++) {
      const x = written % width;
      const y = Math.floor(written / width);
      const output = ((descriptor & 32 ? y : height - 1 - y) * width + (descriptor & 16 ? width - 1 - x : x)) * 4;
      pixels[output] = bytes[offset + (gray ? 0 : 2)];
      pixels[output + 1] = bytes[offset + (gray ? 0 : 1)];
      pixels[output + 2] = bytes[offset];
      pixels[output + 3] = channels === 4 ? bytes[offset + 3] : 255;
      if (!repeated) offset += channels;
    }
    if (repeated) offset += channels;
  }
  return { pixels, width, height, depth, rle };
}

function tgaImage(bytes) {
  const { pixels, width, height } = decodeTga(bytes);
  return sharp(pixels, { raw: { width, height, channels: 4 } });
}

module.exports = { TGA_MIME, TECHNICAL_TEXTURES, decodeTga, tgaImage };
