import { useEffect, useState } from 'react';
import { assetService } from '../../services/assetService';

export default function PsdPreview({ assetId, versionId, recycleCycleId, contentVersionId, technical }) {
  const preview = technical?.preview;
  const ready = preview?.status === 'ready';
  const [image, setImage] = useState({ loading: ready });
  const [zoom, setZoom] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [layers, setLayers] = useState(null);
  useEffect(() => {
    if (!ready) return undefined;
    const abort = new AbortController();
    let url;
    const options = { recycleCycleId, contentVersionId };
    const pending = versionId ? assetService.getVersionPreview(assetId, versionId, abort.signal, options)
      : assetService.getPreview(assetId, abort.signal, options);
    pending.then(blob => {
      if (abort.signal.aborted) return;
      if (blob.type !== 'image/png') throw new Error('Unexpected preview format');
      url = URL.createObjectURL(blob);
      setImage({ url });
    }).catch(() => { if (!abort.signal.aborted) setImage({ error: true }); });
    return () => { abort.abort(); if (url) URL.revokeObjectURL(url); };
  }, [assetId, versionId, recycleCycleId, contentVersionId, ready]);

  useEffect(() => {
    if (!expanded) return undefined;
    const abort = new AbortController();
    setLayers(null);
    assetService.getPsdLayers(assetId, { versionId, recycleCycleId, contentVersionId, signal: abort.signal })
      .then(data => { if (!abort.signal.aborted) setLayers(data); })
      .catch(() => { if (!abort.signal.aborted) setLayers({ error: true }); });
    return () => abort.abort();
  }, [assetId, versionId, recycleCycleId, contentVersionId, expanded]);

  const message = preview?.status === 'failed'
    ? 'The saved preview could not be processed. You can still manage the original PSD and view its layers.'
    : 'This PSD has no saved composite preview. Save it with a compatibility preview in your editor to see the artwork here.';
  const origin = preview?.source === 'embedded_thumbnail' ? 'Embedded thumbnail only' : 'Saved composite preview';
  return <section aria-label="PSD preview" className="min-w-0 bg-zinc-950">
    {ready ? <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
        <p className="text-sm font-medium text-zinc-200">{origin}</p>
        <button type="button" className="secondary-button" disabled={!image.url} onClick={() => setZoom(value => !value)}>{zoom ? 'Fit to view' : '100% preview'}</button>
      </div>
      {image.loading && <p role="status" className="p-5 text-sm text-zinc-300">Loading protected PSD preview…</p>}
      {image.error && <p role="alert" className="p-5 text-sm text-amber-200">The protected PSD preview could not be loaded.</p>}
      {image.url && <div className="asset-thumbnail-checkerboard max-h-[32rem] overflow-auto p-3" tabIndex={0} aria-label="PSD artwork">
        <img src={image.url} alt={origin} className={zoom ? 'max-w-none' : 'mx-auto max-h-[30rem] max-w-full object-contain'} onError={() => setImage({ error: true })} />
      </div>}
      {preview?.source === 'embedded_thumbnail' && <p className="px-4 pb-3 pt-2 text-xs text-zinc-400">The file has no full saved composite. This image is the thumbnail embedded in the original.</p>}
    </> : <p className="p-5 text-sm text-zinc-300">{message}</p>}
    <details className="border-t border-white/10 p-4" onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-semibold text-zinc-200">Layers{technical ? ` · ${technical.layerCount} ${technical.layerCount === 1 ? 'layer' : 'layers'}, ${technical.groupCount} ${technical.groupCount === 1 ? 'group' : 'groups'}` : ''}</summary>
      {expanded && <div className="mt-3 space-y-2">
        <p className="text-xs text-zinc-400">Read only. Visibility shows each layer’s own saved setting.</p>
        {!layers ? <p role="status" className="text-xs text-zinc-400">Loading layers…</p> : layers.error ?
          <p role="alert" className="text-xs text-amber-200">Layer information could not be loaded.</p> :
          layers.layers.length ? <ul className="max-h-64 overflow-auto divide-y divide-white/10 text-xs" aria-label="Saved layer list">
            {layers.layers.map(layer => <li key={layer.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 pr-1"
              style={{ paddingLeft: Math.min(layer.depth, 10) * 9 }}>
              <span className="min-w-0 flex-1 break-words text-zinc-200">{layer.name || 'Unnamed layer'}</span>
              <span className="text-zinc-400">{layer.group ? 'Group' : layer.kind}</span>
              <span className="text-zinc-400">{layer.visible ? 'Visible' : 'Hidden'}</span>
            </li>)}
          </ul> : <p className="text-xs text-zinc-400">No layers are listed in this file.</p>}
      </div>}
    </details>
  </section>;
}
