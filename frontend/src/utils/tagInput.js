// The Tags field holds comma-separated tags; suggestions are for the one being typed after the last comma.
export const tagTokens = text => String(text || '').split(',').map(tag => tag.trim());
export const currentTagToken = text => tagTokens(text).pop() || '';
export const earlierTags = text => tagTokens(text).slice(0, -1).filter(Boolean);

// Replaces the tag being typed with the chosen one. No comma is added after it; typing one starts the next tag.
export function withChosenTag(text, tag) {
  const value = String(text || '');
  const head = value.slice(0, value.lastIndexOf(',') + 1);
  return `${head ? `${head.trimEnd()} ` : ''}${tag}`;
}
