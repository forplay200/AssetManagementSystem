import { useEffect, useRef, useState } from 'react';
import { WandSparkles } from 'lucide-react';
import { analyseSpriteSheet, readImagePixels } from '../../utils/spriteGrid';
import { spriteInput } from '../../utils/spriteSheet';

const fields = [
  ['frameWidth', 'Frame width (px)'], ['frameHeight', 'Frame height (px)'],
  ['startFrame', 'Start frame (starts at 1)'], ['frameCount', 'Frame count', 256], ['fps', 'Frames per second', 60],
];
const SOURCES = { filename: 'from the file name', transparency: 'from the transparent gaps between frames', shape: 'from the image shape' };
const applySize = (value, size) => ({ ...value, frameWidth: String(size.frameWidth), frameHeight: String(size.frameHeight), startFrame: '1', frameCount: String(size.frameCount) });

// The PNG with the current grid drawn over it; cells outside the animation are dimmed.
function GridPreview({ url, width, height, value }) {
  const input = spriteInput(value);
  const valid = Boolean(input) && width % input.frameWidth === 0 && height % input.frameHeight === 0;
  const columns = valid ? width / input.frameWidth : 0, rows = valid ? height / input.frameHeight : 0;
  const dimmed = [];
  if (valid) for (let cell = 0; cell < columns * rows; cell += 1) {
    if (cell >= input.startFrame && cell < input.startFrame + input.frameCount) continue;
    dimmed.push(<rect key={cell} x={(cell % columns) * input.frameWidth} y={Math.floor(cell / columns) * input.frameHeight} width={input.frameWidth} height={input.frameHeight} fill="rgba(9,9,11,0.7)" />);
  }
  return <figure className="min-w-0">
    <div className="asset-thumbnail-checkerboard relative mx-auto overflow-hidden rounded border border-white/10" style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, ${Math.round(240 * width / height)}px)` }}>
      <img src={url} alt="" className="absolute inset-0 h-full w-full [image-rendering:pixelated]" />
      {valid && <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
        {dimmed}
        {Array.from({ length: columns - 1 }, (_, index) => <line key={`c${index}`} x1={(index + 1) * input.frameWidth} y1={0} x2={(index + 1) * input.frameWidth} y2={height} stroke="#a78bfa" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
        {Array.from({ length: rows - 1 }, (_, index) => <line key={`r${index}`} x1={0} y1={(index + 1) * input.frameHeight} x2={width} y2={(index + 1) * input.frameHeight} stroke="#a78bfa" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
      </svg>}
    </div>
    <figcaption className="mt-1 text-center text-[11px] text-zinc-500">{valid ? `${columns} × ${rows} grid · dimmed cells are not part of the animation` : 'Enter a frame size that divides the image to see the grid.'}</figcaption>
  </figure>;
}

export default function SpriteSheetFields({ enabled, onEnabled, value, onChange, disabled, confirmOrdinary = false, image }) {
  const [analysis, setAnalysis] = useState({ status: 'idle' });
  const [grid, setGrid] = useState({ columns: '', rows: '' });
  const [gridError, setGridError] = useState('');
  const [autoFilled, setAutoFilled] = useState('');
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const imageKey = image?.key;

  // Reads the PNG once per file and suggests a grid; an empty form is filled in automatically.
  useEffect(() => {
    if (!enabled || !image?.load) return undefined;
    let active = true;
    let url = '';
    setAnalysis({ status: 'loading' }); setAutoFilled('');
    image.load().then(async blob => {
      const pixels = await readImagePixels(blob);
      if (!active) return;
      url = URL.createObjectURL(blob);
      const result = analyseSpriteSheet(pixels, image.name);
      setAnalysis({ status: 'ready', url, ...result });
      const current = latest.current;
      if (result.suggestion && !current.value.frameWidth && !current.value.frameHeight) {
        current.onChange(applySize(current.value, result.suggestion));
        setAutoFilled(result.suggestion.source);
      }
    }).catch(() => { if (active) setAnalysis({ status: 'failed' }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, imageKey]);

  const applyGrid = () => {
    const columns = Number(grid.columns), rows = Number(grid.rows);
    if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1) { setGridError('Enter whole numbers for columns and rows.'); return; }
    if (analysis.width % columns || analysis.height % rows) { setGridError(`${analysis.width} × ${analysis.height} px can’t be split into ${columns} × ${rows} equal cells.`); return; }
    const frameWidth = analysis.width / columns, frameHeight = analysis.height / rows;
    setGridError('');
    onChange(applySize(value, { frameWidth, frameHeight, frameCount: analysis.frameCountFor(frameWidth, frameHeight) }));
  };
  const suggestion = analysis.status === 'ready' ? analysis.suggestion : null;
  const usingSuggestion = suggestion && value.frameWidth === String(suggestion.frameWidth) && value.frameHeight === String(suggestion.frameHeight) && value.frameCount === String(suggestion.frameCount);

  return <fieldset disabled={disabled} className="space-y-3">
    <label className="flex items-center gap-2 text-sm font-medium text-zinc-200">
      <input type="checkbox" checked={enabled} onChange={event => onEnabled(event.target.checked)} /> Use as spritesheet
    </label>
    {enabled ? <>
      <p className="text-xs leading-5 text-zinc-400">Use equal cells with no gaps. Frames are read left to right, then top to bottom. The grid must fit this PNG exactly.</p>
      {image && <div className="space-y-3 rounded border border-white/[0.08] bg-black/15 p-3 text-xs">
        {analysis.status === 'loading' && <p role="status" className="text-zinc-400">Reading the image to suggest a grid…</p>}
        {analysis.status === 'failed' && <p className="text-zinc-400">The image couldn’t be read here. Enter the frame size below.</p>}
        {analysis.status === 'ready' && <>
          <p className="text-zinc-300">Image size: <span className="font-mono">{analysis.width} × {analysis.height} px</span></p>
          {suggestion ? <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 text-zinc-300"><WandSparkles size={13} className="mr-1 inline text-violet-300" aria-hidden="true" />Suggested: <span className="font-mono">{suggestion.frameWidth} × {suggestion.frameHeight} px</span> cells ({suggestion.columns} × {suggestion.rows}), {suggestion.frameCount} frame{suggestion.frameCount === 1 ? '' : 's'}, {SOURCES[suggestion.source]}.</p>
            {!usingSuggestion && <button type="button" className="secondary-button h-8 px-2.5 text-xs" onClick={() => onChange(applySize(value, suggestion))}>Use suggestion</button>}
          </div> : <p className="text-zinc-400">No grid could be detected. Pick a frame size or enter the grid below.</p>}
          {autoFilled && <p role="status" className="text-violet-200">Filled in from the suggestion. Check the grid preview before saving.</p>}
          {analysis.sizes.length > 0 && <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-zinc-500">Frame size:</span>
            {analysis.sizes.map(size => {
              const selected = value.frameWidth === String(size.frameWidth) && value.frameHeight === String(size.frameHeight);
              return <button key={`${size.frameWidth}x${size.frameHeight}`} type="button" aria-pressed={selected} onClick={() => onChange(applySize(value, size))}
                className={`rounded border px-2 py-0.5 font-mono ${selected ? 'border-violet-400/40 bg-violet-400/15 text-violet-100' : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'}`}>{size.frameWidth}×{size.frameHeight}</button>;
            })}
          </div>}
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-zinc-400">Columns<input className="input mt-1 h-8 w-20" type="number" min={1} step={1} value={grid.columns} onChange={event => setGrid(current => ({ ...current, columns: event.target.value }))} /></label>
            <span className="pb-2 text-zinc-500">×</span>
            <label className="text-zinc-400">Rows<input className="input mt-1 h-8 w-20" type="number" min={1} step={1} value={grid.rows} onChange={event => setGrid(current => ({ ...current, rows: event.target.value }))} /></label>
            <button type="button" className="secondary-button h-8 px-2.5 text-xs" disabled={!grid.columns || !grid.rows} onClick={applyGrid}>Apply grid</button>
          </div>
          {gridError && <p role="alert" className="text-red-200">{gridError}</p>}
          <GridPreview url={analysis.url} width={analysis.width} height={analysis.height} value={value} />
        </>}
      </div>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {fields.map(([key, label, max]) => <label key={key} className="min-w-0 text-xs text-zinc-300">{label}
          <input className="input mt-1 w-full" type="number" min={1} max={max} step={1} value={value[key]} required
            onChange={event => onChange({ ...value, [key]: event.target.value })} />
        </label>)}
      </div>
      <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={value.loop} onChange={event => onChange({ ...value, loop: event.target.checked })} /> Loop by default</label>
    </> : confirmOrdinary && <p className="text-xs text-amber-200">The replacement will be an ordinary image. The previous version will keep its sprite sheet grid.</p>}
  </fieldset>;
}
