import { useId } from 'react';
import { FileText, FolderKanban, Plus, Tags, Trash2 } from 'lucide-react';
import { CUSTOM_LIMITS, STANDARD_FIELDS, newCustomRow } from '../../utils/metadataFields';

const ICONS = { description: FileText, category: Tags, project: FolderKanban };

// Description, Category and Project, with the same labels on Upload and on the asset page.
export function StandardFieldInputs({ values, onChange, disabled = false, layout = 'grid' }) {
  const id = useId();
  const set = (key, value) => onChange({ ...values, [key]: value });
  return <div className={layout === 'grid' ? 'grid gap-4 sm:grid-cols-2' : 'space-y-4'}>
    {STANDARD_FIELDS.map(field => {
      const Icon = ICONS[field.key];
      const inputId = `${id}-${field.key}`;
      const value = values[field.key] || '';
      const control = field.kind === 'longtext'
        ? <textarea id={inputId} className="input mt-2 min-h-24 w-full resize-y py-3" maxLength={field.maxLength} value={value} disabled={disabled} placeholder={field.placeholder} onChange={event => set(field.key, event.target.value)} />
        : field.kind === 'select'
          ? <select id={inputId} className="input mt-2 w-full" value={value} disabled={disabled} onChange={event => set(field.key, event.target.value)}>
            <option value="">Not set</option>
            {field.options.map(option => <option key={option} value={option}>{option}</option>)}
            {/* Values typed before the list existed stay selectable until someone changes them. */}
            {value && !field.options.includes(value) && <option value={value}>{value} (previous value)</option>}
          </select>
          : <input id={inputId} className="input mt-2 w-full" maxLength={field.maxLength} value={value} disabled={disabled} placeholder={field.placeholder} onChange={event => set(field.key, event.target.value)} />;
      return <div key={field.key} className={layout === 'grid' && field.kind === 'longtext' ? 'sm:col-span-2' : ''}>
        <label htmlFor={inputId} className="label flex items-center gap-2"><Icon size={12} aria-hidden="true" />{field.label} <span className="font-normal text-zinc-500">(optional)</span></label>
        {control}
      </div>;
    })}
  </div>;
}

// Free name/value pairs for details the standard fields don't cover.
export function CustomFieldRows({ rows, onChange, disabled = false }) {
  const update = (rowId, key, value) => onChange(rows.map(row => row.id === rowId ? { ...row, [key]: value } : row));
  const full = rows.length >= CUSTOM_LIMITS.count;
  return <div>
    <p className="label">Custom fields <span className="font-normal text-zinc-500">(optional)</span></p>
    <p className="mt-1 text-xs text-zinc-400">For details the fields above don’t cover, such as Poly budget, License or Engine version.</p>
    {rows.length > 0 && <div className="mt-3 space-y-2">
      {rows.map(row => <div key={row.id} className="grid grid-cols-[minmax(0,.8fr)_minmax(0,1fr)_2.25rem] gap-2">
        <input className="input h-9 min-w-0 text-sm" value={row.key} maxLength={CUSTOM_LIMITS.name} disabled={disabled} placeholder="Field name" aria-label="Custom field name" onChange={event => update(row.id, 'key', event.target.value)} />
        <input className="input h-9 min-w-0 text-sm" value={row.value} maxLength={CUSTOM_LIMITS.value} disabled={disabled} placeholder="Value" aria-label="Custom field value" onChange={event => update(row.id, 'value', event.target.value)} />
        <button type="button" className="icon-action h-9 w-9 hover:text-red-300" disabled={disabled} aria-label={`Remove custom field${row.key.trim() ? ` ${row.key.trim()}` : ''}`} onClick={() => onChange(rows.filter(item => item.id !== row.id))}><Trash2 size={14} aria-hidden="true" /></button>
      </div>)}
    </div>}
    <button type="button" className="secondary-button mt-3 h-9" disabled={disabled || full} onClick={() => onChange([...rows, newCustomRow()])}><Plus size={14} aria-hidden="true" />Add custom field</button>
    {full && <p className="mt-2 text-xs text-zinc-400">You can add up to {CUSTOM_LIMITS.count} custom fields.</p>}
  </div>;
}
