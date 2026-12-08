const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { needsProtectedPreview, isProtectableImage, protectedImage, watermarkSvg, watermarkLabel, PROTECTED_EDGE } = require('../src/utils/protectedPreview');

const solid = (width, height, channels, background) => sharp({ create: { width, height, channels, background } }).png().toBuffer();

test('only roles that cannot download get protected previews', () => {
  assert.equal(needsProtectedPreview({ user: { teamRole: 'collaborator' } }), true);
  assert.equal(needsProtectedPreview({ user: { teamRole: 'workspaceManager' } }), false);
  assert.equal(needsProtectedPreview({ user: { teamRole: 'workspaceOwner' } }), false);
  assert.equal(isProtectableImage('hero.PNG', 'image/png'), true);
  assert.equal(isProtectableImage('notes.txt', 'text/plain'), false);
});

test('a large still image becomes a smaller JPEG copy with the account name pressed in', async () => {
  const original = await solid(3000, 1000, 3, '#336699');
  const { data, type, watermark } = await protectedImage(original, 'banner.png', 'image/png', { viewer: 'CaraQA' });
  assert.equal(type, 'image/jpeg');
  assert.equal(watermark, 'embedded');
  assert.equal((await sharp(data).metadata()).width, PROTECTED_EDGE);
  assert.ok(!data.equals(original));
});

test('the watermark text is escaped and names the account', () => {
  const svg = watermarkSvg(800, 600, watermarkLabel('A<b>&"x')).toString();
  assert.match(svg, /Aether Preview · A&lt;b&gt;&amp;&quot;x/);
  assert.doesNotMatch(svg, /<b>/);
  assert.match(svg, /opacity="0.24"/);
});

test('small images, long strips and sprite sheets are left for the page to label', async () => {
  const icon = await protectedImage(await solid(64, 64, 4, { r: 255, g: 0, b: 0, alpha: 0.5 }), 'icon.png', 'image/png', { viewer: 'CaraQA' });
  assert.equal(icon.watermark, 'overlay');
  assert.equal(icon.type, 'image/png');
  assert.equal((await sharp(icon.data).metadata()).hasAlpha, true);
  const strip = await protectedImage(await solid(4000, 300, 3, '#222222'), 'strip.png', 'image/png', { viewer: 'CaraQA' });
  assert.equal(strip.watermark, 'overlay');
  const sheet = await protectedImage(await solid(2560, 512, 4, { r: 0, g: 0, b: 0, alpha: 0 }), 'sheet.png', 'image/png', { pixelArt: true, viewer: 'CaraQA' });
  assert.equal(sheet.watermark, 'overlay');
});

test('an opaque image saved with an alpha channel becomes a JPEG copy', async () => {
  const original = await solid(1600, 800, 4, { r: 30, g: 60, b: 140, alpha: 1 });
  const { data, type } = await protectedImage(original, 'export.png', 'image/png');
  assert.equal(type, 'image/jpeg');
  assert.equal((await sharp(data).metadata()).width, 1280);
});
