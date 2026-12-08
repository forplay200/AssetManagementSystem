export const FONT_MAX_BYTES = 20 * 1024 * 1024;
export const isFontFilename = name => /\.(ttf|otf)$/i.test(name || '');
export const isFontAsset = ({ originalname, mimetype } = {}) => isFontFilename(originalname) || /^font\/(ttf|otf)(?:;|$)/i.test(mimetype || '');

export function missingGlyphs(value, ranges) {
  if (!Array.isArray(ranges)) return null;
  function covered(cp) {
    let low = 0, high = ranges.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1, [start, end] = ranges[mid];
      if (cp < start) high = mid - 1;
      else if (cp > end) low = mid + 1;
      else return true;
    }
    return false;
  }
  return [...new Set([...value].filter(char => {
    const cp = char.codePointAt(0);
    return !/^[\p{White_Space}\p{Cc}\p{Cf}]$/u.test(char) && !(cp >= 0xfe00 && cp <= 0xfe0f) &&
      !(cp >= 0xe0100 && cp <= 0xe01ef) && !covered(cp);
  }))];
}
