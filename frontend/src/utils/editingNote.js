// A reassurance for moving assets that are open in an editing session. Moving only changes where an asset is filed, so it
// never touches the editor's work; saying so stops people from waiting for an edit to finish. locks are { id, own, holderName }.
export function editingNote(locks, total) {
  if (!locks?.length) return '';
  const others = [...new Set(locks.filter(lock => !lock.own).map(lock => lock.holderName || 'another member'))];
  const own = locks.some(lock => lock.own);
  if (total === 1) {
    return others.length
      ? `${others[0].charAt(0).toUpperCase()}${others[0].slice(1)} is editing this asset. Their changes aren’t affected by the move.`
      : 'You have this asset open for editing. Your changes aren’t affected by the move.';
  }
  const who = [...others, ...(own ? ['you'] : [])];
  const names = who.length <= 2 ? who.join(' and ') : `${who.slice(0, 2).join(', ')} and others`;
  return `${locks.length} of these assets ${locks.length === 1 ? 'is' : 'are'} being edited by ${names}. Their changes aren’t affected by the move.`;
}
