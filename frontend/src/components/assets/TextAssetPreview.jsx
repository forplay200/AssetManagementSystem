import { Fragment, createElement, useMemo, useState } from 'react';
import { marked } from 'marked';
import Papa from 'papaparse';
import Prism from 'prismjs';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-gdscript';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-yaml';
import { displaySlice, MAX_TEXT_CHARS } from '../../utils/textAssets';
import './textAssetPreview.css';

const ROWS = 200;
const COLS = 50;
const CELL_CHARS = 2000;
const SOURCE_LINES = 5000;
const grammars = { cs: 'csharp', js: 'javascript', gd: 'gdscript', yaml: 'yaml', yml: 'yaml', json: 'json', xml: 'markup' };

export function parseTable(text, format) {
  if (!text) return { records: [] };
  const { data, errors, meta } = Papa.parse(text, { delimiter: format === 'tsv' ? '\t' : ',', preview: ROWS + 2 });
  const error = errors.find(item => item.type === 'Quotes');
  if (error) return { error: 'Invalid quoting near record ' + ((error.row ?? 0) + 1) + '.' };
  if (!meta.truncated && /[\r\n]$/.test(text) && data.at(-1)?.length === 1 && data.at(-1)[0] === '') data.pop();
  return { records: data, hasMore: meta.truncated };
}

function TablePreview({ result, header, format }) {
  const { records, hasMore } = result;
  if (!records.length) return <p className="p-4 text-sm text-zinc-400">This table is empty.</p>;
  const headings = header ? records[0] : [];
  const rows = header ? records.slice(1) : records;
  const visible = rows.slice(0, ROWS);
  const widths = [headings, ...visible].map(row => row.length);
  const width = Math.max(...widths);
  const columns = Array.from({ length: Math.min(width, COLS) }, (_, index) => index);
  const limitedCells = [headings, ...visible].some(row => row.slice(0, COLS).some(cell => cell.length > CELL_CHARS));
  const duplicateHeadings = header && (headings.some(name => !name.trim()) || new Set(headings).size !== headings.length);
  const uneven = new Set(header ? widths : widths.slice(1)).size > 1;
  const limits = [
    (hasMore || rows.length > ROWS) && 'first 200 data records',
    width > COLS && 'first 50 columns',
    limitedCells && 'first 2,000 characters per cell',
  ].filter(Boolean);
  const renderCell = cell => cell?.length > CELL_CHARS ? displaySlice(cell, CELL_CHARS) + '…' : (cell ?? '');
  return <>
    <p className="px-4 pt-3 text-xs text-zinc-400">{format === 'tsv' ? 'Tab-separated' : 'Comma-separated'} · {visible.length} data {visible.length === 1 ? 'record' : 'records'} shown</p>
    {(duplicateHeadings || uneven) && <p className="px-4 pt-2 text-xs text-amber-200">{[duplicateHeadings && 'Empty or duplicate headings are shown as supplied.', uneven && 'Records have different numbers of columns.'].filter(Boolean).join(' ')}</p>}
    {limits.length > 0 && <p className="px-4 pt-2 text-xs text-amber-200">Preview truncated: {limits.join('; ')}.</p>}
    <div className="text-asset-scroll mt-3" tabIndex={0} aria-label="Table preview">
      <table className="text-asset-table">
        <thead><tr>{columns.map(index => <th scope="col" key={index}>{header && index < headings.length ? renderCell(headings[index]) : 'Column ' + (index + 1)}</th>)}</tr></thead>
        <tbody>{visible.map((row, index) => <tr key={index}>{columns.map(column => <td key={column}>{renderCell(row[column])}</td>)}</tr>)}</tbody>
      </table>
    </div>
  </>;
}

function httpLink(href) {
  try {
    const url = new URL(href);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function MarkdownPreview({ text }) {
  const tokens = useMemo(() => {
    try { return marked.lexer(text, { gfm: true }); } catch { return null; }
  }, [text]);
  if (!tokens) return <p className="p-4 text-sm text-amber-200">The reading view could not be displayed. Use Source to read the original text.</p>;
  let remaining = 10000;
  function render(items, depth = 0) {
    if (depth >= 24) { remaining = 0; return null; }
    return items?.map((token, index) => {
      if (--remaining < 0) return null;
      const children = () => token.tokens ? render(token.tokens, depth + 1) : token.text;
      const node = (() => {
        switch (token.type) {
          case 'heading': return createElement('h' + Math.min(6, Math.max(2, token.depth + 1)), {}, children());
          case 'paragraph': return <p>{children()}</p>;
          case 'blockquote': return <blockquote>{children()}</blockquote>;
          case 'list': {
            const List = token.ordered ? 'ol' : 'ul';
            return <List start={token.ordered ? token.start : undefined}>{token.items.map((item, key) => {
              if (--remaining < 0) return null;
              return <li key={key}>{item.task && <span aria-label={item.checked ? 'Complete' : 'Incomplete'}>{item.checked ? '☑ ' : '☐ '}</span>}{render(item.tokens, depth + 1)}</li>;
            })}</List>;
          }
          case 'table': return <div className="max-w-full overflow-x-auto"><table className="text-asset-table">
            <thead><tr>{token.header.map((cell, key) => remaining > 0 && <th key={key} scope="col">{render(cell.tokens, depth + 1)}</th>)}</tr></thead>
            <tbody>{token.rows.map((row, key) => remaining > 0 && <tr key={key}>{row.map((cell, column) => remaining > 0 && <td key={column}>{render(cell.tokens, depth + 1)}</td>)}</tr>)}</tbody>
          </table></div>;
          case 'link': {
            const href = httpLink(token.href);
            return href ? <a href={href} target="_blank" rel="noopener noreferrer">{children()}</a> : <span>{children()}</span>;
          }
          case 'image': return <span className="text-zinc-400">[Image{token.text ? ': ' + token.text : ''}]</span>;
          case 'code': return <pre><code>{token.text}</code></pre>;
          case 'codespan': return <code>{token.text}</code>;
          case 'strong': return <strong>{children()}</strong>;
          case 'em': return <em>{children()}</em>;
          case 'del': return <del>{children()}</del>;
          case 'br': return <br />;
          case 'hr': return <hr />;
          case 'html': case 'space': return null;
          default: return children();
        }
      })();
      return <Fragment key={index}>{node}</Fragment>;
    });
  }
  const reading = render(tokens);
  return <article className="text-asset-scroll text-asset-markdown p-4 sm:p-5" tabIndex={0} aria-label="Markdown reading view">{reading}{remaining <= 0 && <p className="text-amber-200">Preview truncated: reading view limit reached.</p>}</article>;
}

function sourceLines(text, format) {
  const plain = text.split(/\r\n|\r|\n/, SOURCE_LINES + 1);
  const capped = plain.length > SOURCE_LINES;
  const language = grammars[format];
  if (!language || !Prism.languages[language] || text.length > 50000 || capped) return { lines: plain.slice(0, SOURCE_LINES), capped };
  try {
    const lines = [[]];
    const visit = (token, type) => {
      if (Array.isArray(token)) return token.forEach(child => visit(child, type));
      if (typeof token !== 'string') return visit(token.content, token.type);
      token.split(/(\r\n|\r|\n)/).forEach(part => {
        if (/^\r|^\n/.test(part)) lines.push([]);
        else if (part) lines.at(-1).push({ type, text: part });
      });
    };
    visit(Prism.tokenize(text, Prism.languages[language]));
    return { lines, capped };
  } catch { return { lines: plain, capped }; }
}

function SourcePreview({ text, format, wrap }) {
  const { lines, capped } = useMemo(() => sourceLines(text, format), [text, format]);
  if (!text) return <p className="p-4 text-sm text-zinc-400">This file is empty.</p>;
  return <>
    {capped && <p className="px-4 py-2 text-xs text-amber-200">Preview truncated: first 5,000 source lines.</p>}
    <div className="text-asset-scroll p-4" tabIndex={0} aria-label="Source preview">
      <pre className={'text-asset-source' + (wrap ? ' is-wrapped' : '')}>{lines.map((line, index) => <span className="text-asset-line" key={index}>
        <span className="text-asset-line-number" aria-hidden="true">{index + 1}</span>
        <span>{typeof line === 'string' ? line : line.map(({ type, text: segment }, key) => <span key={key} className={type ? 'token ' + type : undefined}>{segment}</span>)}{'\n'}</span>
      </span>)}</pre>
    </div>
  </>;
}

export default function TextAssetPreview({ text, format }) {
  const isTable = format === 'csv' || format === 'tsv';
  const primary = isTable ? 'Table' : format === 'md' ? 'Read' : null;
  const [view, setView] = useState(primary || 'Source');
  const [header, setHeader] = useState(true);
  const [wrap, setWrap] = useState(false);
  const result = useMemo(() => isTable ? parseTable(text, format) : null, [isTable, text, format]);
  const shown = displaySlice(text);
  const visibleView = result?.error ? 'Source' : view;
  return <div className="min-w-0 max-w-full bg-zinc-950">
    <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] px-4 py-2">
      {primary && <div className="flex gap-1" role="group" aria-label="Text preview mode">
        <button type="button" className="secondary-button" aria-pressed={visibleView === primary} disabled={Boolean(result?.error)} onClick={() => setView(primary)}>{primary}</button>
        <button type="button" className="secondary-button" aria-pressed={visibleView === 'Source'} onClick={() => setView('Source')}>Source</button>
      </div>}
      {!primary && <span className="text-sm text-zinc-300">Read-only source</span>}
      {visibleView === 'Source' && <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={wrap} onChange={event => setWrap(event.target.checked)} /> Wrap lines</label>}
      {visibleView === 'Table' && <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)} /> First row is header</label>}
    </div>
    {result?.error && <p className="px-4 py-2 text-xs text-amber-200">{result.error} Showing Source instead.</p>}
    {visibleView !== 'Table' && shown.length < text.length && <p className="px-4 py-2 text-xs text-amber-200">Preview truncated: first {MAX_TEXT_CHARS.toLocaleString('en')} characters.</p>}
    {visibleView === 'Table' ? <TablePreview result={result} header={header} format={format} /> :
      visibleView === 'Read' ? <MarkdownPreview text={shown} /> : <SourcePreview text={shown} format={format} wrap={wrap} />}
  </div>;
}
