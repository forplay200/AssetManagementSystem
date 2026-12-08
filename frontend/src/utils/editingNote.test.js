import { editingNote } from './editingNote';

test('the note names who is editing and says their changes are safe', () => {
  expect(editingNote([], 1)).toBe('');
  expect(editingNote([{ id: 1, own: false, holderName: 'Aria' }], 1)).toBe('Aria is editing this asset. Their changes aren’t affected by the move.');
  expect(editingNote([{ id: 1, own: true }], 1)).toBe('You have this asset open for editing. Your changes aren’t affected by the move.');
  expect(editingNote([{ id: 1, own: false, holderName: 'Aria' }, { id: 2, own: true }], 5)).toBe('2 of these assets are being edited by Aria and you. Their changes aren’t affected by the move.');
});
