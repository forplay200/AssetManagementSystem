import { analyseSpriteSheet, filenameHint } from './spriteGrid';

// Draws opaque squares into an otherwise transparent alpha channel.
function sheet(width, height, boxes) {
  const alpha = new Uint8Array(width * height);
  for (const [x0, y0, size] of boxes) for (let y = y0; y < y0 + size; y += 1) for (let x = x0; x < x0 + size; x += 1) alpha[y * width + x] = 255;
  return { width, height, alpha };
}

test('transparent gaps reveal a 64 px strip and the empty last cell is not counted', () => {
  const pixels = sheet(256, 64, [[16, 16, 32], [80, 16, 32], [144, 16, 32]]);
  const { suggestion } = analyseSpriteSheet(pixels, 'walk.png');
  expect(suggestion).toMatchObject({ frameWidth: 64, frameHeight: 64, columns: 4, rows: 1, frameCount: 3, source: 'transparency' });
});

test('a two-dimensional grid is found on both axes', () => {
  const boxes = [];
  for (let row = 0; row < 2; row += 1) for (let column = 0; column < 4; column += 1) boxes.push([column * 32 + 8, row * 32 + 8, 16]);
  const { suggestion } = analyseSpriteSheet(sheet(128, 64, boxes), 'idle.png');
  expect(suggestion).toMatchObject({ frameWidth: 32, frameHeight: 32, columns: 4, rows: 2, frameCount: 8 });
});

test('the file name wins: frame size or columns x rows', () => {
  expect(filenameHint('hero_64x64.png', 512, 64)).toEqual({ frameWidth: 64, frameHeight: 64 });
  expect(filenameHint('hero_8x1.png', 512, 64)).toEqual({ frameWidth: 64, frameHeight: 64 });
  expect(filenameHint('hero_v2.png', 512, 64)).toBeNull();
  expect(analyseSpriteSheet({ width: 512, height: 64, alpha: null }, 'hero_8x1.png').suggestion).toMatchObject({ frameCount: 8, source: 'filename' });
});

test('an opaque strip falls back to square frames along its length', () => {
  const pixels = { width: 512, height: 64, alpha: new Uint8Array(512 * 64).fill(255) };
  expect(analyseSpriteSheet(pixels, 'run.png').suggestion).toMatchObject({ frameWidth: 64, frameHeight: 64, frameCount: 8, source: 'shape' });
});

test('no suggestion when nothing points to a grid, but frame sizes that fit are still offered', () => {
  const pixels = { width: 96, height: 64, alpha: new Uint8Array(96 * 64).fill(255) };
  const result = analyseSpriteSheet(pixels, 'portrait.png');
  expect(result.suggestion).toBeNull();
  expect(result.sizes.map(size => size.frameWidth)).toEqual([8, 16, 32]);
});
