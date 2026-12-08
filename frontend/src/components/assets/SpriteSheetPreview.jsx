import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { assetService } from '../../services/assetService';
import { spriteFrameAt, spriteFrameRect } from '../../utils/spriteSheet';
import PreviewMark from './PreviewMark';

export default function SpriteSheetPreview({ assetId, versionId, recycleCycleId, config }) {
  const [state, setState] = useState({ loading: true });
  const [view, setView] = useState('Animation');
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(config.loop);
  const [speed, setSpeed] = useState(1);
  const frameRef = useRef(0);
  const canvas = useRef(null);
  const seek = useCallback(index => { frameRef.current = index; setFrame(index); }, []);
  const count = config.frameCount;
  const { width: sheetWidth, height: sheetHeight, frameWidth, frameHeight, startFrame, fps } = config;

  useEffect(() => {
    const abort = new AbortController();
    let url, image;
    const load = async () => {
      try {
        const blob = versionId ? await assetService.getVersionPreview(assetId, versionId, abort.signal)
          : await assetService.getPreview(assetId, abort.signal, recycleCycleId ? { recycleCycleId } : undefined);
        if (abort.signal.aborted) return;
        url = URL.createObjectURL(blob);
        image = new Image();
        image.src = url;
        await image.decode();
        if (abort.signal.aborted) return;
        // A member who may not download receives a scaled copy (the long edge at most 1280 px): the grid is scaled to match.
        const scaleX = image.naturalWidth / sheetWidth, scaleY = image.naturalHeight / sheetHeight;
        const sameShape = scaleX > 0 && scaleX <= 1 && scaleY <= 1 && Math.abs(scaleX - scaleY) <= 2 / Math.min(sheetWidth, sheetHeight) + 0.001;
        const valid = sameShape &&
          Number.isSafeInteger(count) && count >= 1 && count <= 256 && frameWidth > 0 && frameHeight > 0 &&
          Number.isSafeInteger(fps) && fps >= 1 && fps <= 60 && Number.isSafeInteger(startFrame) && startFrame >= 0 &&
          sheetWidth % frameWidth === 0 && sheetHeight % frameHeight === 0 &&
          startFrame + count <= (sheetWidth / frameWidth) * (sheetHeight / frameHeight);
        setState({ url, image, valid, scaleX, scaleY, scaled: scaleX < 1, watermark: blob.previewWatermark || null });
      } catch {
        if (!abort.signal.aborted) setState({ error: 'The protected sprite sheet preview could not be loaded.' });
      }
    };
    load();
    return () => { abort.abort(); if (image) image.removeAttribute('src'); if (url) URL.revokeObjectURL(url); };
  }, [assetId, versionId, recycleCycleId, sheetWidth, sheetHeight, frameWidth, frameHeight, startFrame, fps, count]);

  useEffect(() => {
    const hide = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  useEffect(() => {
    if (!playing || view !== 'Animation' || !state.valid || count < 2) return undefined;
    const initial = frameRef.current;
    let start, id;
    const tick = timestamp => {
      start ??= timestamp;
      const { frame: next, done } = spriteFrameAt(initial, timestamp - start, config.fps, speed, count, loop);
      if (next !== frameRef.current) seek(next);
      if (done) setPlaying(false);
      else id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, view, state.valid, count, config.fps, speed, loop, seek]);

  const scale = Math.min(720 / config.frameWidth, 480 / config.frameHeight);
  const width = Math.max(1, Math.round(config.frameWidth * scale)), height = Math.max(1, Math.round(config.frameHeight * scale));
  useEffect(() => {
    if (view !== 'Animation' || !state.valid || !canvas.current) return;
    const context = canvas.current.getContext('2d');
    if (!context) return;
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, width, height);
    const [x, y, w, h] = spriteFrameRect(config, frame);
    context.drawImage(state.image, x * state.scaleX, y * state.scaleY, w * state.scaleX, h * state.scaleY, 0, 0, width, height);
  }, [view, state, config, frame, width, height]);

  if (state.loading) return <p role="status" className="p-6 text-sm text-zinc-300">Loading protected sprite sheet preview…</p>;
  if (state.error) return <p role="alert" className="p-6 text-sm text-amber-200">{state.error}</p>;
  const animation = view === 'Animation' && state.valid;
  return <section aria-label="Sprite sheet preview" className="min-w-0 bg-zinc-950">
    <div role="group" aria-label="Sprite sheet preview mode" className="flex flex-wrap items-center gap-2 border-b border-white/10 p-3">
      <button type="button" className="secondary-button" disabled={!state.valid} aria-pressed={animation} onClick={() => setView('Animation')}>Animation</button>
      <button type="button" className="secondary-button" aria-pressed={!animation} onClick={() => { setPlaying(false); setView('Sheet'); }}>Sheet</button>
      {state.scaled && <span className="text-xs text-zinc-400">Reduced preview · download access shows the full size</span>}
    </div>
    {!state.valid && <p role="alert" className="p-3 text-xs text-amber-200">The saved grid does not match this PNG. Showing the whole sheet.</p>}
    <div className="asset-thumbnail-checkerboard relative grid min-w-0 place-items-center overflow-hidden p-3 sm:p-5">
      <PreviewMark mode={state.watermark} />
      {animation ? <canvas ref={canvas} width={width} height={height} aria-label="Sprite animation frame" role="img" className="h-auto max-h-[30rem] max-w-full object-contain [image-rendering:pixelated]" />
        : <img src={state.url} alt="Sprite sheet" className="max-h-[34rem] max-w-full object-contain [image-rendering:pixelated]" />}
    </div>
    {animation && <div className="space-y-3 border-t border-white/10 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="secondary-button" disabled={count < 2} onClick={() => {
          if (!playing && !loop && frameRef.current === count - 1) seek(0);
          setPlaying(value => !value);
        }}>{playing ? <Pause size={15} /> : <Play size={15} />}{playing ? 'Pause' : 'Play'}</button>
        <button type="button" className="secondary-button" disabled={count < 2} onClick={() => { setPlaying(false); seek(0); }}><RotateCcw size={15} />Reset</button>
        <label className="flex items-center gap-1.5 text-xs text-zinc-300"><input type="checkbox" checked={loop} onChange={event => setLoop(event.target.checked)} /> Loop</label>
        <label className="flex items-center gap-1.5 text-xs text-zinc-300">Speed
          <select className="input h-8" value={speed} disabled={count < 2} onChange={event => setSpeed(Number(event.target.value))}><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option></select>
        </label>
      </div>
      <label className="grid gap-1 text-xs text-zinc-300">Frame {frame + 1} of {count} · {config.fps} FPS
        <input type="range" aria-label="Animation frame" min={1} max={count} value={frame + 1} disabled={count < 2} onChange={event => { setPlaying(false); seek(Number(event.target.value) - 1); }} />
      </label>
    </div>}
  </section>;
}
