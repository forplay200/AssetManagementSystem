const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeNamingSuggestion } = require('../src/utils/namingSuggestion');

const asset = { filename: 'stored-1.png' };

test('a naming suggestion keeps valid names, ties itself to the current file and drops unknown uses', () => {
  const stored = normalizeNamingSuggestion({
    usage: 'normal', confidence: 1.7, source: 'image', reason: 'The colours match a normal map.', alternatives: ['ui', 'bogus', 'normal'],
    suggestedName: 'ignored.png', names: { normal: '3D_NORMAL_crate.png', ui: 'UI_crate.png', bogus: 'X.png', icon: 'bad/name.png' }
  }, asset);
  assert.equal(stored.usage, 'normal');
  assert.equal(stored.suggestedName, '3D_NORMAL_crate.png');
  assert.equal(stored.confidence, 1);
  assert.deepEqual(stored.alternatives, ['ui']);
  assert.deepEqual(Object.keys(stored.names).sort(), ['normal', 'ui']);
  assert.equal(stored.sourceFilename, 'stored-1.png');
});

test('an undecided suggestion keeps the names so a member can pick a use', () => {
  const stored = normalizeNamingSuggestion({ usage: null, confidence: 0.4, source: 'image', names: { mask: '3D_MASK_a.png', height: '3D_HEIGHT_a.png' } }, asset);
  assert.equal(stored.usage, null);
  assert.equal(stored.suggestedName, null);
  assert.equal(stored.names.mask, '3D_MASK_a.png');
});

test('a suggestion without any usable name is not stored', () => {
  assert.equal(normalizeNamingSuggestion({ usage: 'ui', names: { ui: '' } }, asset), null);
  assert.equal(normalizeNamingSuggestion('nope', asset), null);
});

test('suggested names keep the prefix and suffix chosen at upload around the use prefix', () => {
  const stored = normalizeNamingSuggestion({ usage: 'normal', confidence: 0.9, source: 'filename', names: { normal: '3D_NORMAL_crate_01.png', ui: 'UI_crate_01.png' } },
    { filename: 'stored-2.png', metadata: { uploadNaming: { prefix: 'LV1_', suffix: '_snow' } } });
  assert.equal(stored.suggestedName, 'LV1_3D_NORMAL_crate_01_snow.png');
  assert.equal(stored.names.ui, 'LV1_UI_crate_01_snow.png');
});
