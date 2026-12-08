import { spriteConfig, spriteDraft, spriteFrameAt, spriteFrameRect, spriteInput } from './spriteSheet';

const grid = { width: 192, frameWidth: 64, frameHeight: 64, startFrame: 2, frameCount: 4, fps: 12, loop: false };

test('row-major cells wrap into the next row and the form converts from one-based frames', () => {
  expect(spriteFrameRect(grid, 0)).toEqual([128, 0, 64, 64]);
  expect(spriteFrameRect(grid, 1)).toEqual([0, 64, 64, 64]);
  expect(spriteFrameRect(grid, 3)).toEqual([128, 64, 64, 64]);
  expect(spriteDraft(grid).startFrame).toBe('3');
  expect(spriteInput(spriteDraft(grid)).startFrame).toBe(2);
  expect(spriteInput({ ...spriteDraft(grid), frameWidth: '2.5' })).toBeNull();
});
test('playback uses elapsed time and stops at the last frame unless loop is enabled', () => {
  expect(spriteFrameAt(0, 125, 8, 1, 4, false)).toEqual({ frame: 1, done: false });
  expect(spriteFrameAt(0, 900, 8, 1, 4, false)).toEqual({ frame: 3, done: true });
  expect(spriteFrameAt(0, 900, 8, 1, 4, true)).toEqual({ frame: 3, done: false });
  expect(spriteFrameAt(2, 125, 8, 2, 4, true)).toEqual({ frame: 0, done: false });
});
test('a snapshot cannot use a grid from a different file version', () => {
  const spriteSheet = { ...grid, schemaVersion: 1, order: 'row-major', sourceContentVersionId: 'v1', configHash: 'b'.repeat(64) };
  expect(spriteConfig({ originalname: 'sheet.png', contentVersionId: 'v1', spriteSheet })).toBe(spriteSheet);
  expect(spriteConfig({ originalname: 'sheet.png', contentVersionId: 'v2', spriteSheet })).toBeNull();
});
