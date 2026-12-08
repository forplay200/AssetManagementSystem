// Suggests an equal-cell sprite sheet grid for a PNG. Everything runs in the browser; the server still validates the result.
const MIN_CELL = 4;
const MAX_PIXELS = 4096 * 4096;
const MAX_FRAMES = 256;
const SQUARE_SIZES = [8, 16, 24, 32, 48, 64, 96, 128, 192, 256, 512];

const divisorsOf = n => { const out = []; for (let d = 1; d <= n; d += 1) if (n % d === 0) out.push(d); return out; };

// "hero_64x64.png" names the frame size; "hero_8x1.png" names columns x rows.
export function filenameHint(name, width, height) {
  const match = /(\d{1,4})\s*[x×]\s*(\d{1,4})/i.exec(name || '');
  if (!match) return null;
  const a = Number(match[1]), b = Number(match[2]);
  if (a >= 8 && b >= 8 && width % a === 0 && height % b === 0 && (a !== width || b !== height)) return { frameWidth: a, frameHeight: b };
  if (a >= 1 && b >= 1 && a * b >= 2 && width % a === 0 && height % b === 0 && width / a >= MIN_CELL && height / b >= MIN_CELL) return { frameWidth: width / a, frameHeight: height / b };
  return null;
}

function profiles(alpha, width, height) {
  const columns = new Uint32Array(width), rows = new Uint32Array(height);
  for (let y = 0; y < height; y += 1) {
    const offset = y * width;
    for (let x = 0; x < width; x += 1) if (alpha[offset + x] > 8) { columns[x] += 1; rows[y] += 1; }
  }
  return { columns, rows };
}

// How much visible content sits on the cell boundaries for one axis: 0 means every boundary is a transparent gap.
function boundaryCost(profile, size, span) {
  const cells = profile.length / size;
  let total = 0;
  for (let k = 1; k < cells; k += 1) { const at = k * size; total += (profile[at - 1] + profile[at]) / (2 * span); }
  return total / (cells - 1);
}

// The smallest cell whose boundaries are as empty as the best one; larger multiples would merge frames together.
export function bestAxis(profile, span) {
  const options = divisorsOf(profile.length).filter(size => size >= MIN_CELL && size < profile.length).map(size => ({ size, cost: boundaryCost(profile, size, span) }));
  if (!options.length) return null;
  const min = Math.min(...options.map(option => option.cost));
  if (min > 0.02) return null;
  return options.find(option => option.cost <= min + 0.005);
}

export function analyseSpriteSheet({ width, height, alpha }, name) {
  const frameCountFor = (frameWidth, frameHeight) => {
    const columns = width / frameWidth, total = columns * (height / frameHeight);
    if (!alpha) return Math.min(MAX_FRAMES, total);
    const hasContent = cell => {
      const x0 = (cell % columns) * frameWidth, y0 = Math.floor(cell / columns) * frameHeight;
      for (let y = y0; y < y0 + frameHeight; y += 1) {
        const offset = y * width;
        for (let x = x0; x < x0 + frameWidth; x += 1) if (alpha[offset + x] > 8) return true;
      }
      return false;
    };
    // Trailing empty cells are padding at the end of the sheet, not frames.
    let last = total - 1;
    while (last > 0 && !hasContent(last)) last -= 1;
    return Math.min(MAX_FRAMES, last + 1);
  };
  const describe = (frameWidth, frameHeight, source) => ({ frameWidth, frameHeight, columns: width / frameWidth, rows: height / frameHeight, frameCount: frameCountFor(frameWidth, frameHeight), ...(source && { source }) });

  let suggestion = null;
  const hint = filenameHint(name, width, height);
  if (hint) suggestion = describe(hint.frameWidth, hint.frameHeight, 'filename');
  else if (alpha && alpha.some(value => value < 250)) {
    const { columns, rows } = profiles(alpha, width, height);
    const x = bestAxis(columns, height), y = bestAxis(rows, width);
    if ((x || y) && !(x?.size === width && y?.size === height)) suggestion = describe(x ? x.size : width, y ? y.size : height, 'transparency');
  }
  if (!suggestion && width > height && width % height === 0) suggestion = describe(height, height, 'shape');
  if (!suggestion && height > width && height % width === 0) suggestion = describe(width, width, 'shape');

  const squares = SQUARE_SIZES.filter(size => width % size === 0 && height % size === 0 && (width / size) * (height / size) >= 2 && (width / size) * (height / size) <= 1024);
  if (width > height && width % height === 0) squares.push(height);
  if (height > width && height % width === 0) squares.push(width);
  const keys = new Set();
  const sizes = [...(suggestion ? [[suggestion.frameWidth, suggestion.frameHeight]] : []), ...squares.map(size => [size, size])]
    .filter(([w, h]) => { const key = `${w}x${h}`; if (keys.has(key)) return false; keys.add(key); return true; })
    .sort((a, b) => a[0] * a[1] - b[0] * b[1]).slice(0, 8)
    .map(([w, h]) => describe(w, h));
  return { width, height, suggestion, sizes, frameCountFor };
}

// Reads a PNG's alpha channel. Very large images are measured but not scanned.
export async function readImagePixels(blob) {
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  if (width * height > MAX_PIXELS) { bitmap.close?.(); return { width, height, alpha: null }; }
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const { data } = context.getImageData(0, 0, width, height);
  const alpha = new Uint8Array(width * height);
  for (let index = 0; index < alpha.length; index += 1) alpha[index] = data[index * 4 + 3];
  return { width, height, alpha };
}
