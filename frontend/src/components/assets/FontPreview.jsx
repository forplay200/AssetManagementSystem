import { useEffect, useMemo, useState } from 'react';
import { assetService } from '../../services/assetService';
import { FONT_MAX_BYTES, missingGlyphs } from '../../utils/fontAssets';

const EXAMPLE = 'The quick brown fox jumps over the lazy dog.\nABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz\n0123456789  !?&@#%';
let nextFamily = 0;

export default function FontPreview({ assetId, versionId, recycleCycleId, technical }) {
  const [sample, setSample] = useState(EXAMPLE);
  const [size, setSize] = useState(40);
  const [state, setState] = useState({ loading: true });
  const missing = useMemo(() => missingGlyphs(sample, technical?.unicodeRanges), [sample, technical?.unicodeRanges]);
  useEffect(() => {
    const abort = new AbortController();
    let face;
    let registered = false;
    const family = 'aether_asset_font_' + ++nextFamily;
    const run = async () => {
      try {
        if (typeof FontFace === 'undefined' || !document.fonts) throw new Error('unsupported');
        const blob = versionId ? await assetService.getVersionPreview(assetId, versionId, abort.signal)
          : await assetService.getPreview(assetId, abort.signal, recycleCycleId ? { recycleCycleId } : undefined);
        if (abort.signal.aborted) return;
        if (blob.size > FONT_MAX_BYTES) throw new Error('oversize');
        face = new FontFace(family, await blob.arrayBuffer(), { style: 'normal', weight: '400' });
        await face.load();
        if (abort.signal.aborted) return;
        document.fonts.add(face);
        registered = true;
        setState({ family });
      } catch {
        if (!abort.signal.aborted) setState({ error: 'This browser could not load the uploaded font.' });
      }
    };
    run();
    return () => { abort.abort(); if (registered) document.fonts.delete(face); };
  }, [assetId, versionId, recycleCycleId]);
  if (state.loading) return <p role="status" className="p-6 text-sm text-zinc-300">Loading protected font preview…</p>;
  if (state.error) return <p role="alert" className="p-6 text-sm text-amber-200">{state.error} You can still view its details.</p>;
  return <section aria-label="Font preview" className="min-w-0 space-y-4 bg-zinc-950 p-4 sm:p-5">
    <div className="flex flex-wrap items-end gap-4">
      <label className="min-w-0 flex-1"><span className="label">Sample text</span>
        <textarea rows={3} maxLength={1000} className="input mt-2 w-full" value={sample} onChange={e => setSample([...e.target.value].slice(0, 500).join(''))} /></label>
      <label className="text-xs text-zinc-300">Font size · {size} px <input type="range" aria-label="Font size" min={12} max={96} value={size} onChange={e => setSize(Number(e.target.value))} className="block w-28" /></label>
      <button type="button" className="secondary-button" onClick={() => { setSample(EXAMPLE); setSize(40); }}>Reset sample</button>
    </div>
    <div className="max-h-[26rem] min-h-32 overflow-auto whitespace-pre-wrap rounded border border-white/10 bg-zinc-900/50 p-4 leading-tight text-zinc-100 [overflow-wrap:anywhere]"
      aria-label="Rendered font sample" style={{ fontFamily: state.family + ', sans-serif', fontSize: size, fontSynthesis: 'none' }}>{sample}</div>
    {missing?.length > 0 && <p role="status" className="text-xs leading-5 text-amber-200 [overflow-wrap:anywhere]">{missing.length} {missing.length === 1 ? 'character is' : 'characters are'} missing and may use a fallback font: {missing.slice(0, 12).map(char => 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(', ')}{missing.length > 12 && ' …'}.</p>}
    {missing === null && <p className="text-xs text-zinc-400">Character coverage information is unavailable.</p>}
  </section>;
}
