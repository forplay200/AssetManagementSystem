import { useState } from 'react';
import './textAssetPreview.css';

function columnName(number) {
  let label = '';
  for (let n = number; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label;
}

export default function WorkbookPreview({ workbook }) {
  const [index, setIndex] = useState(0);
  const sheet = workbook.sheets[index];
  if (!sheet) return <p className="p-4 text-zinc-400">No visible worksheets to preview.</p>;
  return <section aria-label="Workbook preview" className="min-w-0 p-4">
    <label className="label">Worksheet
      <select value={index} onChange={event => setIndex(Number(event.target.value))} className="input mt-2 block max-w-full">
        {workbook.sheets.map((item, i) => <option key={item.name} value={i}>{item.name}</option>)}
      </select>
    </label>
    <p className="my-2 text-sm text-zinc-400">Formulas show their last saved values. A formula without a saved value appears blank.</p>
    {workbook.visibleSheetCount > workbook.sheets.length && <p className="text-amber-200">Showing the first {workbook.sheets.length} visible worksheets.</p>}
    {sheet.truncated && <p className="text-amber-200">Partial preview. Additional rows, columns or cell text are available in the original workbook.</p>}
    {sheet.rows.length && sheet.columns.length ? <div key={sheet.name} className="text-asset-scroll mt-3" role="region" aria-label={sheet.name} tabIndex={0}>
      <table className="text-asset-table"><caption className="sr-only">{sheet.name}</caption>
        <thead><tr><th scope="col">Row</th>{sheet.columns.map(col => <th key={col} scope="col">{columnName(col)}</th>)}</tr></thead>
        <tbody>{sheet.rows.map(row => <tr key={row.number}><th scope="row">{row.number}</th>
          {sheet.columns.map((col, i) => <td key={col}>{String(row.values[i] ?? '')}</td>)}</tr>)}</tbody>
      </table></div> : <p className="p-3 text-zinc-400">This worksheet has no visible cells in the preview area.</p>}
  </section>;
}
