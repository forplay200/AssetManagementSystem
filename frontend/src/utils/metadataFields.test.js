import { buildMetadata, splitMetadata, validateCustomFields } from './metadataFields';

const row = (key, value = 'x', extra = {}) => ({ id: key || Math.random().toString(), key, value, originalType: 'string', ...extra });

test('stored metadata splits into standard fields, editable custom fields and data that must be kept', () => {
  const { standard, custom, preserved } = splitMetadata({ description: 'Knight', category: 'env', License: 'CC0', polyBudget: 9800, ai: { tags: ['a'] }, technical: { width: 4 }, videoJobId: 'job-1' });
  expect(standard).toEqual({ description: 'Knight', category: 'env', project: '' });
  expect(custom.map(item => [item.key, item.value, item.originalType])).toEqual([['License', 'CC0', 'string'], ['polyBudget', '9800', 'number']]);
  expect(Object.keys(preserved)).toEqual(['ai', 'technical', 'videoJobId']);
});

test('saving leaves out empty fields, keeps number types and system data', () => {
  const { standard, custom, preserved } = splitMetadata({ description: 'Old', polyBudget: 9800, ai: { tags: ['a'] } });
  const next = buildMetadata({ standard: { ...standard, description: '  ', category: 'Prop' }, custom: [...custom, row('', ''), row('Engine', ' Unity ')], preserved });
  expect(next).toEqual({ ai: { tags: ['a'] }, category: 'Prop', polyBudget: 9800, Engine: 'Unity' });
});

test('custom field problems are explained in plain words; empty rows are ignored', () => {
  expect(validateCustomFields([row('', ''), row('License')])).toBe('');
  expect(validateCustomFields([row('', 'value only')])).toBe('Give every custom field a name, or remove it.');
  expect(validateCustomFields([row('Category')])).toBe('“Category” is a standard field. Use the Category field above.');
  expect(validateCustomFields([row('Technical')])).toBe('“Technical” is used by the system. Choose another name.');
  expect(validateCustomFields([row('License'), row('license')])).toBe('“license” is used twice. Each custom field needs its own name.');
  expect(validateCustomFields([row('x'.repeat(61))])).toMatch(/at most 60 characters/);
  expect(validateCustomFields(Array.from({ length: 31 }, (_, index) => row(`f${index}`)))).toBe('Use at most 30 custom fields.');
});
