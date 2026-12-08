// Executed in a bounded child process. No font files are installed or rewritten.
const fs = require('node:fs');
const fontkit = require('fontkit');
const { FONT_MAX_BYTES } = require('./fontAsset');
const unsupported = new Set(['fvar', 'gvar', 'avar', 'HVAR', 'VVAR', 'MVAR', 'cvar', 'CFF2', 'COLR', 'CPAL', 'CBDT', 'CBLC', 'sbix', 'SVG ', 'EBDT', 'EBLC', 'EBSC', 'bdat', 'bloc']);

function directory(bytes, extension) {
  if (bytes.length < 12) throw new Error('The font header is truncated.');
  const signature = bytes.toString('latin1', 0, 4);
  if (['ttcf', 'wOFF', 'wOF2'].includes(signature)) throw new Error('Font collections and web fonts are not supported. Use a static TTF or OTF.');
  const format = signature === 'OTTO' ? 'otf' : bytes.readUInt32BE(0) === 0x00010000 || signature === 'true' ? 'ttf' : null;
  if (!format) throw new Error('The file is not a valid single TTF or OTF font.');
  if (!['ttf', 'otf'].includes(extension) || (format === 'otf' && extension !== 'otf')) throw new Error('The file extension does not match the font outlines. Use .otf for CFF outlines.');
  const count = bytes.readUInt16BE(4), end = 12 + count * 16;
  if (!count || count > 128 || end > bytes.length) throw new Error('The font table directory is invalid.');
  const tables = new Map();
  for (let p = 12; p < end; p += 16) {
    const tag = bytes.toString('latin1', p, p + 4), offset = bytes.readUInt32BE(p + 8), length = bytes.readUInt32BE(p + 12);
    if (tables.has(tag) || offset < end || offset % 4 || offset + length > bytes.length) throw new Error('A font table is duplicated or outside the file bounds.');
    tables.set(tag, { offset, length });
  }
  const ordered = [...tables.values()].filter(t => t.length).sort((a, b) => a.offset - b.offset);
  if (ordered.some((t, i) => i && ordered[i - 1].offset + ordered[i - 1].length > t.offset)) throw new Error('The font tables overlap.');
  if ([...tables.keys()].some(tag => unsupported.has(tag))) throw new Error('Variable, color and bitmap fonts are not supported. Use a static outline font.');
  for (const [tag, minimum] of Object.entries({ head: 54, maxp: 6, cmap: 4, hhea: 36, hmtx: 4, name: 6, ...(format === 'ttf' ? { glyf: 1, loca: 4 } : { 'CFF ': 4 }) })) {
    if (!tables.has(tag) || tables.get(tag).length < minimum) throw new Error('A required font table is missing or truncated: ' + tag.trim() + '.');
  }
  const head = tables.get('head').offset, maxp = tables.get('maxp').offset;
  if (bytes.readUInt32BE(head + 12) !== 0x5f0f3cf5) throw new Error('The font header is invalid.');
  const glyphs = bytes.readUInt16BE(maxp + 4);
  const metrics = bytes.readUInt16BE(tables.get('hhea').offset + 34);
  if (!glyphs || !metrics || metrics > glyphs || tables.get('hmtx').length < metrics * 4 + (glyphs - metrics) * 2) throw new Error('The font glyph metrics are invalid.');
  if (format === 'ttf') {
    const mode = bytes.readInt16BE(head + 50), loca = tables.get('loca'), width = mode === 0 ? 2 : 4;
    if (![0, 1].includes(mode) || loca.length < width * (glyphs + 1)) throw new Error('The TrueType glyph offsets are invalid.');
    let last = 0;
    for (let i = 0; i <= glyphs; i++) {
      const p = loca.offset + i * width, next = mode === 0 ? bytes.readUInt16BE(p) * 2 : bytes.readUInt32BE(p);
      if (next < last || next > tables.get('glyf').length) throw new Error('The TrueType glyph offsets are outside the outline table.');
      last = next;
    }
  }
  return { tables, format, glyphs };
}

function inspect(bytes, extension) {
  const { tables, format, glyphs } = directory(bytes, extension);
  const font = fontkit.create(bytes);
  // Read both the Unicode cmap and real outlines so a bad CFF/glyf payload
  // is not accepted solely because its outer table directory looks valid.
  const characters = [...new Set(font.characterSet)].filter(cp => Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)).sort((a, b) => a - b);
  const ranges = [];
  let mapped = 0;
  for (const cp of characters) {
    if (!font.hasGlyphForCodePoint(cp)) continue;
    const glyph = font.glyphForCodePoint(cp);
    if (glyph.id >= glyphs) throw new Error('A Unicode mapping points outside the glyph table.');
    mapped++;
    const last = ranges.at(-1);
    if (last && last[1] + 1 === cp) last[1] = cp;
    else ranges.push([cp, cp]);
    if (ranges.length > 16000) throw new Error('The font Unicode map exceeds the supported range budget.');
  }
  if (!mapped) throw new Error('A usable Unicode character map is required.');
  for (let i = 0; i < glyphs; i++) font.getGlyph(i).path;
  const os2 = tables.get('OS/2');
  const weight = os2?.length >= 6 ? bytes.readUInt16BE(os2.offset + 4) : null;
  const italic = os2?.length >= 64 ? Boolean(bytes.readUInt16BE(os2.offset + 62) & 1) : Boolean(bytes.readUInt16BE(tables.get('head').offset + 44) & 2);
  const name = value => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 200) || null : null;
  return { type: 'font', format: extension, outline: format === 'ttf' ? 'TrueType' : 'CFF', family: name(font.familyName),
    style: name(font.subfamilyName), fullName: name(font.fullName), postScriptName: name(font.postscriptName),
    weightClass: weight >= 1 && weight <= 1000 ? weight : null, italic, glyphCount: glyphs, unicodeCount: mapped, unicodeRanges: ranges };
}

if (require.main === module) {
  let technical;
  try {
    const [, , file, extension] = process.argv;
    if (fs.statSync(file).size > FONT_MAX_BYTES) throw new Error('Font files must be 20 MiB or smaller.');
    technical = inspect(fs.readFileSync(file), extension);
    process.stdout.write(JSON.stringify({ technical }));
  } catch (error) {
    const known = /^(?:The (?:font|file|TrueType)|A (?:font|usable|Unicode|required)|Font (?:collections|files)|Variable)/.test(error.message);
    process.stdout.write(JSON.stringify({ error: known ? error.message : 'The font tables, character map or glyph outlines are invalid.' }));
  }
}
module.exports = { inspect };
