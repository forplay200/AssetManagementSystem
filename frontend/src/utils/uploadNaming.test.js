import { affixProblem, affixedName, numberedName } from './uploadNaming';

test('the prefix and suffix go around the name, before the extension', () => {
  expect(affixedName('crate.png', 'LV1_', '_snow')).toBe('LV1_crate_snow.png');
  expect(affixedName('README', 'LV1_')).toBe('LV1_README');
});

test('a numbered name skips numbers already in use', () => {
  expect(numberedName('icon.png', new Set(['icon.png', 'icon_02.png']))).toBe('icon_03.png');
});

test('slashes and very long affixes are refused', () => {
  expect(affixProblem('LV1/')).toMatch(/slashes/);
  expect(affixProblem('x'.repeat(41))).toMatch(/at most 40/);
  expect(affixProblem('LV1_')).toBe('');
});
