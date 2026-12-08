const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const sharp = require('sharp');
const blend = require('../src/utils/blendAsset');

// A tiny .blend: header, a REND block, an optional 2 x 2 thumbnail (bottom row red, top row blue), GLOB and ENDB.
function blendBytes({ header = 'BLENDER-v402', preview = true, large = false } = {}) {
  const block = (code, data) => {
    const head = Buffer.alloc(large ? 32 : 24);
    head.write(code, 0, 'latin1');
    if (large) { head.writeBigUInt64LE(1n, 8); head.writeBigInt64LE(BigInt(data.length), 16); head.writeBigInt64LE(1n, 24); }
    else { head.writeInt32LE(data.length, 4); head.writeBigUInt64LE(1n, 8); head.writeInt32LE(1, 20); }
    return Buffer.concat([head, data]);
  };
  const parts = [Buffer.from(header, 'latin1'), block('REND', Buffer.alloc(16))];
  if (preview) {
    const data = Buffer.alloc(8 + 2 * 2 * 4);
    data.writeInt32LE(2, 0); data.writeInt32LE(2, 4);
    for (let y = 0; y < 2; y += 1) for (let x = 0; x < 2; x += 1) { const at = 8 + (y * 2 + x) * 4; data[at + (y === 0 ? 0 : 2)] = 255; data[at + 3] = 255; }
    parts.push(block('TEST', data));
  }
  parts.push(block('GLOB', Buffer.alloc(8)), block('ENDB', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

function tempFile(t, bytes) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-blend-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'scene.blend');
  fs.writeFileSync(file, bytes);
  return file;
}

async function firstPixel(file) {
  const { data } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  return [...data.subarray(0, 4)];
}

test('the saved thumbnail of an uncompressed .blend becomes an upright PNG preview', async t => {
  const result = await blend.inspectBlend(tempFile(t, blendBytes()));
  assert.deepEqual(result.technical, { type: 'blend', blenderVersion: '4.2', compression: 'none', preview: { status: 'ready', width: 2, height: 2 } });
  assert.equal(result.derivatives.length, 1);
  assert.equal(result.derivatives[0].kind, 'preview');
  assert.deepEqual(await firstPixel(result.derivatives[0].file), [0, 0, 255, 255]);
});

test('gzip-compressed .blend files are read without decompressing everything', async t => {
  const result = await blend.inspectBlend(tempFile(t, zlib.gzipSync(blendBytes())));
  assert.equal(result.technical.compression, 'gzip');
  assert.equal(result.technical.preview.status, 'ready');
});

test('zstd-compressed .blend files are read when the runtime supports zstd', { skip: typeof zlib.zstdCompressSync !== 'function' }, async t => {
  const result = await blend.inspectBlend(tempFile(t, zlib.zstdCompressSync(blendBytes())));
  assert.equal(result.technical.compression, 'zstd');
  assert.equal(result.technical.preview.status, 'ready');
});

test('Blender 5 files with the large block header are understood', async t => {
  const result = await blend.inspectBlend(tempFile(t, blendBytes({ header: 'BLENDER17-01v0500', large: true })));
  assert.equal(result.technical.blenderVersion, '5.0');
  assert.equal(result.technical.preview.status, 'ready');
});

test('a .blend saved without a thumbnail is accepted with no preview', async t => {
  const result = await blend.inspectBlend(tempFile(t, blendBytes({ preview: false })));
  assert.equal(result.technical.preview.status, 'missing');
  assert.deepEqual(result.derivatives, []);
});

test('a file that is not a Blender file is rejected', async t => {
  await assert.rejects(blend.inspectBlend(tempFile(t, Buffer.from('not a blender file at all'))), error => error.status === 400 && error.code === 'INVALID_BLEND');
});

test('preview storage keys are derived from the stored source key and map back to it', () => {
  const filename = '0b0c1d2e-3f40-4152-8364-758697a8b9ca.blend';
  const record = { filename, mimetype: blend.BLEND_MIME, metadata: { technical: { type: 'blend', preview: { status: 'ready' } } } };
  assert.deepEqual(blend.derivedKeys(record), [`blend-derived/${filename}/preview.png`]);
  assert.equal(blend.derivedSource(`blend-derived/${filename}/preview.png`), filename);
  assert.deepEqual(blend.derivedKeys({ ...record, metadata: { technical: { type: 'blend', preview: { status: 'missing' } } } }), []);
});
