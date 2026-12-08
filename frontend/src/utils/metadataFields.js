// One definition of asset metadata, shared by Upload, the asset Metadata panel and Search.
// Standard fields always appear with these labels; custom fields are free name/value pairs.
// Every field is optional.
export const CATEGORY_OPTIONS = [
  'Character', 'Creature', 'Environment', 'Prop', 'Weapon', 'Vehicle', 'UI', 'VFX',
  'Animation', 'Audio', 'Texture & material', 'Concept art', 'Data & config', 'Other'
];

export const STANDARD_FIELDS = [
  { key: 'description', label: 'Description', kind: 'longtext', maxLength: 1000, placeholder: 'Purpose, visual style, or usage notes…' },
  { key: 'category', label: 'Category', kind: 'select', options: CATEGORY_OPTIONS },
  { key: 'project', label: 'Project', kind: 'text', maxLength: 120, placeholder: 'e.g. Project Aether' }
];
export const STANDARD_KEYS = STANDARD_FIELDS.map(field => field.key);
export const emptyStandard = () => Object.fromEntries(STANDARD_KEYS.map(key => [key, '']));

// Names the server keeps for its own data; a custom field with one of these names would be lost.
export const SYSTEM_KEYS = ['ai', 'media', 'technical', 'textAnalysis', 'spriteSheet', 'spriteSheetAnalysis', 'videoJobId', 'currentAiJobId', 'pdf'];
export const CUSTOM_LIMITS = { count: 30, name: 60, value: 2000 };

const lower = value => String(value).trim().toLowerCase();
const isScalar = value => value !== null && value !== undefined && ['string', 'number', 'boolean'].includes(typeof value);
let rowSequence = 0;
export const newCustomRow = () => ({ id: `custom-${Date.now()}-${rowSequence++}`, key: '', value: '', originalType: 'string' });

// Splits stored metadata into standard values, editable custom rows and data to keep untouched.
export function splitMetadata(metadata = {}) {
  const standard = emptyStandard();
  const custom = [];
  const preserved = {};
  Object.entries(metadata || {}).forEach(([key, value], index) => {
    if (STANDARD_KEYS.includes(key) && isScalar(value)) standard[key] = String(value);
    else if (SYSTEM_KEYS.includes(key) || !isScalar(value)) preserved[key] = value;
    else custom.push({ id: `${key}-${index}`, key, value: String(value), originalType: typeof value });
  });
  return { standard, custom, preserved };
}

const restoreType = row => {
  if (row.originalType === 'number' && row.value.trim() !== '' && Number.isFinite(Number(row.value))) return Number(row.value);
  if (row.originalType === 'boolean') return row.value.trim().toLowerCase() === 'true';
  return row.value.trim();
};
const filledRows = rows => rows.filter(row => row.key.trim() || row.value.trim());

// Returns a message for the first problem in the custom fields, or '' when they can be saved.
export function validateCustomFields(rows) {
  const filled = filledRows(rows);
  if (filled.length > CUSTOM_LIMITS.count) return `Use at most ${CUSTOM_LIMITS.count} custom fields.`;
  const seen = new Set();
  for (const row of filled) {
    const name = row.key.trim();
    if (!name) return 'Give every custom field a name, or remove it.';
    if (name.length > CUSTOM_LIMITS.name) return `Field names can be at most ${CUSTOM_LIMITS.name} characters.`;
    if (row.value.trim().length > CUSTOM_LIMITS.value) return `“${name}” is longer than ${CUSTOM_LIMITS.value} characters.`;
    const standard = STANDARD_FIELDS.find(field => field.key === lower(name));
    if (standard) return `“${name}” is a standard field. Use the ${standard.label} field above.`;
    if (SYSTEM_KEYS.some(key => key.toLowerCase() === lower(name))) return `“${name}” is used by the system. Choose another name.`;
    if (seen.has(lower(name))) return `“${name}” is used twice. Each custom field needs its own name.`;
    seen.add(lower(name));
  }
  return '';
}

// Builds the metadata object to store. Empty standard values and empty custom rows are left out.
export function buildMetadata({ standard, custom, preserved = {} }) {
  const values = Object.fromEntries(STANDARD_KEYS.map(key => [key, (standard[key] || '').trim()]).filter(([, value]) => value));
  const extra = Object.fromEntries(filledRows(custom).map(row => [row.key.trim(), restoreType(row)]));
  return { ...preserved, ...values, ...extra };
}
