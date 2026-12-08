const test = require('node:test');
const assert = require('node:assert/strict');
const { withOriginalExtension, downloadName } = require('../src/utils/assetFileName');

test('a display name keeps the file extension whatever is typed', () => {
  assert.equal(withOriginalExtension('crate', 'crate_01.png'), 'crate.png');
  assert.equal(withOriginalExtension('LV1_crate.PNG', 'crate_01.png'), 'LV1_crate.png');
  assert.equal(withOriginalExtension('README notes', 'README'), 'README notes');
});

test('downloads are named after the display name with the downloaded file’s extension', () => {
  assert.equal(downloadName({ id: 1, displayName: 'LV1_ICON_gem.png', originalname: 'gem.png' }), 'LV1_ICON_gem.png');
  assert.equal(downloadName({ id: 1, displayName: 'Hero shield', originalname: 'shield.png' }), 'Hero shield.png');
  assert.equal(downloadName({ id: 1, displayName: null, originalname: 'shield.png' }), 'shield.png');
  assert.equal(downloadName({ id: 1, displayName: 'Shield: final', originalname: 'shield.png' }), 'Shield_ final.png');
  assert.equal(downloadName({ id: 1, displayName: 'Shield.png', originalname: 'shield.png' }, 'shield_v1.jpg'), 'Shield.jpg');
});
