// Display names chosen at upload: the original name with a shared prefix and suffix (for example a level code LV1_ or
// a variant _snow). The original file name itself never changes.
export const AFFIX_MAX = 40;

export function affixProblem(value) {
  if (!value) return '';
  // eslint-disable-next-line no-control-regex
  if (/[\\/\u0000-\u001f]/.test(value)) return 'The name prefix and suffix cannot contain slashes.';
  if (value.length > AFFIX_MAX) return `Use at most ${AFFIX_MAX} characters for the name prefix and suffix.`;
  return '';
}

export function splitName(name) {
  const match = /^(.*?)(\.[A-Za-z0-9]+)?$/.exec(name);
  return [match[1], match[2] || ''];
}

export function affixedName(filename, prefix = '', suffix = '') {
  const [base, extension] = splitName(filename);
  return `${prefix}${base}${suffix}${extension}`;
}

// The first free "name_02.ext", "name_03.ext"… given the names (in lower case) already used.
export function numberedName(name, used) {
  const [base, extension] = splitName(name);
  for (let number = 2; number < 1000; number += 1) {
    const candidate = `${base}_${String(number).padStart(2, '0')}${extension}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return name;
}
