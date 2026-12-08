const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtemp, readFile, rmdir, writeFile, rm } = require('node:fs/promises');
const { Readable } = require('node:stream');
const { tmpdir } = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { decodeTga, tgaImage } = require('../src/utils/tga');
const { inspectGlb } = require('../src/utils/glb');
const { inspectAudio } = require('../src/utils/audioAsset');
const { inspectText, MAX_TEXT_PREVIEW, readTextPreview } = require('../src/utils/textAssets');
const { inspectFont, FONT_MAX_BYTES } = require('../src/utils/fontAsset');
const { inspect } = require('../src/utils/fontInspector');
const { inspectSpriteSource, normalizeSpriteSheet, bindSpriteSheet, currentSpriteSheet, sampleFrames } = require('../src/utils/spriteSheet');

test('font parser validates real TrueType and CFF outlines and reads Unicode coverage without rewriting', async () => {
  const fixture = extension => path.join(__dirname, 'fixtures', 'font-assets', 'Fixture.' + extension.toUpperCase());
  const expected = [[32, 32], [48, 48], [65, 66], [233, 233]];
  for (const [extension, outline] of [['ttf', 'TrueType'], ['otf', 'CFF']]) {
    const file = fixture(extension), source = await readFile(file);
    const font = await inspectFont(file, extension, source.length);
    assert.equal(font.family, 'Aether QA Shape');
    assert.equal(font.outline, outline);
    assert.equal(font.weightClass, 400);
    assert.equal(font.glyphCount, 6);
    assert.deepEqual(font.unicodeRanges, expected);
    assert.deepEqual(await readFile(file), source);
  }
  const truetype = await readFile(fixture('ttf'));
  assert.equal(inspect(truetype, 'otf').outline, 'TrueType');
  assert.throws(() => inspect(Buffer.from('ttcf000000000000000000'), 'ttf'), /collections/);
  assert.throws(() => inspect(Buffer.from('wOF2000000000000000000'), 'ttf'), /web fonts/);
  const variable = Buffer.from(truetype); variable.write('fvar', 12);
  assert.throws(() => inspect(variable, 'ttf'), /Variable/);
  const corrupted = Buffer.from(truetype); corrupted.writeUInt32BE(corrupted.length + 4, 20);
  assert.throws(() => inspect(corrupted, 'ttf'), /outside the file bounds/);
  await assert.rejects(inspectFont(fixture('ttf'), 'ttf', FONT_MAX_BYTES + 1), /20 MiB/);
});

test('sprite sheet validation decodes a PNG, checks exact grid math, and binds snapshots independently', async () => {
  const png = await sharp({ create: { width: 192, height: 128, channels: 4, background: '#ff0000' } }).png().toBuffer();
  const dimensions = await inspectSpriteSource(async () => png);
  const input = { frameWidth: 64, frameHeight: 64, startFrame: 1, frameCount: 5, fps: 12, loop: true };
  const normalized = normalizeSpriteSheet(input, dimensions);
  assert.deepEqual(sampleFrames(normalized), [1, 3, 5]);
  const config = bindSpriteSheet(normalized, 'first-version');
  const asset = { originalname: 'Sheet.PNG', contentVersionId: 'first-version', metadata: { spriteSheet: config } };
  assert.deepEqual(currentSpriteSheet(asset), config);
  assert.equal(currentSpriteSheet({ ...asset, contentVersionId: 'second-version' }), null);
  assert.equal(currentSpriteSheet({ ...asset, metadata: { spriteSheet: { ...config, fps: 13 } } }), null);
  for (const [change, field] of [
    [{ frameWidth: 0 }, 'frameWidth'], [{ frameWidth: 63 }, 'frameWidth'], [{ frameHeight: 1.5 }, 'frameHeight'],
    [{ startFrame: 6 }, 'startFrame'], [{ frameCount: 6 }, 'frameCount'], [{ fps: 61 }, 'fps'],
  ]) assert.throws(() => normalizeSpriteSheet({ ...input, ...change }, dimensions), { code: 'INVALID_SPRITE_SHEET', field });
  assert.throws(() => normalizeSpriteSheet({ ...input, path: 'anywhere' }, dimensions), /Provide only/);
  const apngMarker = Buffer.alloc(12); apngMarker.write('acTL', 4);
  await assert.rejects(inspectSpriteSource(async () => Buffer.concat([png.subarray(0, 33), apngMarker, png.subarray(33)])), /Animated PNG/);
  const tooLarge = Buffer.from(png); tooLarge.writeUInt32BE(1000000, 16);
  await assert.rejects(inspectSpriteSource(async () => tooLarge), /16,777,216/);
  await assert.rejects(inspectSpriteSource(async () => png.subarray(0, -12)), /incomplete/);
});

test('text upload validates streamed UTF-8 without changing the source and treats structure errors as text', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'aether-text-'));
  const file = path.join(directory, 'fixture.csv');
  try {
    // The first byte of the emoji is exactly at the end of a 64 KiB stream chunk.
    const valid = Buffer.from('\ufeff' + 'a'.repeat(65532) + '😀\r\n\t"中文');
    await writeFile(file, valid);
    assert.deepEqual(await inspectText(file, 'csv', valid.length), {
      type: 'text', category: 'data', format: 'csv', extension: 'csv', encoding: 'UTF-8 BOM', byteCount: valid.length,
    });
    assert.deepEqual(await readFile(file), valid);
    for (const bytes of [Buffer.from([0xff, 0xfe, 0x61, 0]), Buffer.from('text\0binary'), Buffer.from([0xe2, 0x82])]) {
      await writeFile(file, bytes);
      await assert.rejects(inspectText(file, 'csv', bytes.length), { status: 400, code: 'INVALID_TEXT_ENCODING' });
    }
  } finally { await rm(file, { force: true }); await rmdir(directory); }
});

test('inline text preview checks actual bytes and stops consuming the object once over budget', async () => {
  const max = Buffer.alloc(MAX_TEXT_PREVIEW);
  assert.equal((await readTextPreview(Readable.from([max]))).length, max.length);
  async function* oversized() {
    yield max;
    yield Buffer.from('x');
    assert.fail('preview should stop at the first over-budget chunk');
  }
  await assert.rejects(readTextPreview(Readable.from(oversized(), { highWaterMark: 0 })), { status: 413, code: 'TEXT_PREVIEW_TOO_LARGE' });
});

function tga(type, depth, origin, pixels, width = 2, height = 2) {
  const header = Buffer.alloc(18);
  header[2] = type; header[16] = depth; header[17] = origin;
  header.writeUInt16LE(width, 12); header.writeUInt16LE(height, 14);
  return Buffer.concat([header, Buffer.from(pixels)]);
}

test('TGA decoding preserves color, alpha, orientation and RLE packet boundaries', async () => {
  const bytes = tga(10, 32, 0x18, [0x81, 0, 0, 255, 100, 1, 0, 255, 0, 255, 255, 0, 0, 128]);
  const rgba = [0, 0, 255, 128, 0, 255, 0, 255, 255, 0, 0, 100, 255, 0, 0, 100];
  assert.deepEqual([...decodeTga(bytes).pixels], rgba);
  const png = await tgaImage(bytes).png().toBuffer();
  assert.deepEqual([...(await sharp(png).raw().toBuffer())], rgba);
  assert.deepEqual([...decodeTga(tga(3, 8, 32, [64], 1, 1)).pixels], [64, 64, 64, 255]);
  assert.deepEqual([...decodeTga(tga(2, 24, 32, [0, 0, 255], 1, 1)).pixels], [255, 0, 0, 255]);
  assert.throws(() => decodeTga(bytes.subarray(0, -1)), /Invalid TGA/);
  assert.throws(() => decodeTga(tga(2, 24, 0, [], 4097, 4096)), /pixel limit/);
});

function makeGlb(change = () => {}, image) {
  const payload = Buffer.alloc(76 + (image ? (image.length + 3) & ~3 : 0));
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => payload.writeFloatLE(value, index * 4));
  [0, 1, 2].forEach((value, index) => payload.writeUInt16LE(value, 36 + index * 2));
  payload.writeFloatLE(1, 48);
  payload.writeFloatLE(2, 68);
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 0, translation: [3, 0, 0] }],
    buffers: [{ byteLength: payload.length }],
    bufferViews: [{ buffer: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 6, target: 34963 },
      { buffer: 0, byteOffset: 44, byteLength: 8 }, { buffer: 0, byteOffset: 52, byteLength: 24 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
      { bufferView: 2, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 3, componentType: 5126, count: 2, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    animations: [{ name: 'Move', samplers: [{ input: 2, output: 3 }], channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }],
  };
  if (image) {
    image.copy(payload, 76);
    doc.bufferViews.push({ buffer: 0, byteOffset: 76, byteLength: image.length });
    doc.images = [{ mimeType: 'image/png', bufferView: 4 }];
  }
  change(doc);
  const json = Buffer.from(JSON.stringify(doc));
  const padded = Buffer.alloc((json.length + 3) & ~3, 0x20);
  json.copy(padded);
  const header = Buffer.alloc(20);
  header.write('glTF'); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + padded.length + payload.length, 8);
  header.writeUInt32LE(padded.length, 12); header.write('JSON', 16);
  const bin = Buffer.alloc(8);
  bin.writeUInt32LE(payload.length); bin.write('BIN', 4);
  return Buffer.concat([header, padded, bin, payload]);
}

test('GLB validation accepts an animated multi-instance model and rejects unsupported or corrupt input', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'aether-glb-'));
  const file = path.join(folder, 'model.glb');
  try {
    const image = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#ff006680' } }).png().toBuffer();
    await writeFile(file, makeGlb(undefined, image));
    const info = await inspectGlb(file);
    assert.deepEqual([info.meshCount, info.vertexCount, info.triangleCount], [2, 6, 2]);
    assert.deepEqual(info.animations, [{ name: 'Move', durationSeconds: 1 }]);
    for (const [modify, message] of [
      [doc => { doc.buffers[0].uri = 'https://example.test/model.bin'; }, /self-contained/],
      [doc => { doc.extensionsRequired = ['KHR_draco_mesh_compression']; }, /Unsupported GLB extension/],
      [doc => { doc.accessors[0].count = 4; }, /Invalid GLB/],
      [doc => { doc.accessors[0].count = 7000000; }, /accessor-element limit/],
    ]) {
      await writeFile(file, makeGlb(modify));
      await assert.rejects(inspectGlb(file), message);
    }
    await writeFile(file, makeGlb().subarray(0, -1));
    await assert.rejects(inspectGlb(file), /header/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
test('Ogg Vorbis accepts mono and stereo audio and rejects Opus and spoofed bytes', { skip: !hasFfmpeg }, async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'aether-ogg-'));
  try {
    for (const channels of [1, 2]) {
      const file = path.join(folder, `vorbis-${channels}.ogg`);
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=420:duration=1', '-ac', String(channels), '-c:a', 'libvorbis', file]);
      const info = await inspectAudio(file, 'ogg', 'music');
      assert.equal(info.codec, 'vorbis');
      assert.equal(info.channels, channels);
    }
    const opus = path.join(folder, 'opus.ogg');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=420:duration=1', '-c:a', 'libopus', opus]);
    await assert.rejects(inspectAudio(opus, 'ogg'), /Vorbis/);
    const fake = path.join(folder, 'fake.ogg');
    await writeFile(fake, 'not an audio file');
    await assert.rejects(inspectAudio(fake, 'ogg'), /could not be decoded/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('WebP and TIFF uploads are content-checked, pixel-bounded and previewable', async () => {
  const { inspectRaster, rasterPreview } = require('../src/utils/rasterImage');
  const { isThumbnailImage, renderThumbnail } = require('../src/utils/assetThumbnail');
  const folder = await mkdtemp(path.join(tmpdir(), 'aether-raster-'));
  try {
    const webp = path.join(folder, 'art.webp');
    await sharp({ create: { width: 64, height: 32, channels: 4, background: { r: 40, g: 90, b: 160, alpha: 0.5 } } }).webp().toFile(webp);
    const tiff = path.join(folder, 'texture.tiff');
    await sharp({ create: { width: 48, height: 24, channels: 3, background: '#336699' } }).tiff({ compression: 'lzw' }).toFile(tiff);

    const art = await inspectRaster(webp, 'webp');
    assert.deepEqual([art.type, art.format, art.width, art.height, art.hasAlpha], ['image', 'webp', 64, 32, true]);
    const texture = await inspectRaster(tiff, 'tif');
    assert.deepEqual([texture.format, texture.width, texture.height, texture.pages], ['tif', 48, 24, 1]);
    assert.equal(texture.bitDepth, 'uchar');

    await assert.rejects(inspectRaster(webp, 'tiff'), /renaming a file does not convert it/);
    await assert.rejects(inspectRaster(tiff, 'webp'), /renaming a file does not convert it/);
    const truncated = path.join(folder, 'broken.tiff');
    await writeFile(truncated, (await readFile(tiff)).subarray(0, 40));
    await assert.rejects(inspectRaster(truncated, 'tiff'), error => error.status === 400 && /TIFF image/.test(error.message));
    const huge = path.join(folder, 'huge.tiff');
    await sharp({ create: { width: 4097, height: 4097, channels: 3, background: '#000000' } }).tiff({ compression: 'deflate' }).toFile(huge);
    await assert.rejects(inspectRaster(huge, 'tiff'), error => error.status === 400);

    const png = await sharp(await rasterPreview(await readFile(tiff))).metadata();
    assert.deepEqual([png.format, png.width, png.height], ['png', 48, 24]);
    assert.equal(isThumbnailImage({ mimetype: 'image/tiff' }), true);
    const thumbnail = await renderThumbnail('tiff-test', async () => Readable.from([await readFile(tiff)]), { signal: new AbortController().signal });
    assert.equal((await sharp(thumbnail).metadata()).format, 'webp');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('M4A accepts AAC audio and rejects ALAC, video tracks and spoofed bytes', { skip: !hasFfmpeg }, async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'aether-m4a-'));
  try {
    const tone = ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1'];
    const aac = path.join(folder, 'voice.m4a');
    execFileSync('ffmpeg', [...tone, '-c:a', 'aac', aac]);
    const info = await inspectAudio(aac, 'm4a', 'speech');
    assert.deepEqual([info.type, info.format, info.codec, info.channels], ['audio', 'm4a', 'aac', 1]);
    const alac = path.join(folder, 'lossless.m4a');
    execFileSync('ffmpeg', [...tone, '-c:a', 'alac', alac]);
    await assert.rejects(inspectAudio(alac, 'm4a'), /AAC/);
    const withVideo = path.join(folder, 'clip.m4a');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=32x32:d=1', ...tone.slice(2), '-c:v', 'libx264', '-c:a', 'aac', '-shortest', '-f', 'mp4', withVideo]);
    await assert.rejects(inspectAudio(withVideo, 'm4a'), /AAC/);
    const fake = path.join(folder, 'fake.m4a');
    await writeFile(fake, 'not an audio file');
    await assert.rejects(inspectAudio(fake, 'm4a'), /could not be decoded/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
