import { currentTagToken, earlierTags, withChosenTag } from './tagInput';

test('only the tag after the last comma is looked up; earlier tags are excluded', () => {
  expect(currentTagToken('environment, pix')).toBe('pix');
  expect(currentTagToken('environment, ')).toBe('');
  expect(earlierTags('environment, , pixel, dr')).toEqual(['environment', 'pixel']);
  expect(earlierTags('dr')).toEqual([]);
});

test('choosing a tag replaces the one being typed and adds no comma after it', () => {
  expect(withChosenTag('environment, pix', 'pixel-art')).toBe('environment, pixel-art');
  expect(withChosenTag('pix', 'pixel-art')).toBe('pixel-art');
  expect(withChosenTag('a,b, c', 'cat')).toBe('a,b, cat');
});
