import { getAssetDisplayName } from '../../utils/assetDisplayName';
import { ArrowUpRight, Check } from 'lucide-react';
import { assetType, formatBytes, formatDate } from '../../utils/formatters';
import AssetThumbnail from './AssetThumbnail';
import AssetResultLink from './AssetResultLink';
import AssetMatch from './AssetMatch';
import { spriteConfig } from '../../utils/spriteSheet';
import { isPsdAsset } from '../../utils/psdAssets';
import { VIDEO_MIMES } from '../../utils/videoAssets';
import { pageCountLabel, pdfPageCount, searchCoverage } from '../../utils/pdfAssets';

export default function AssetCard({ asset, showMatches, selection, drag }) {
  const name = getAssetDisplayName(asset);
  const pages = pdfPageCount(asset);
  const coverage = showMatches && searchCoverage(asset);
  const selecting = Boolean(selection?.active);
  const card = (
    <AssetResultLink asset={asset} className={`asset-card group ${selection?.selected ? 'ring-2 ring-violet-400' : ''}`}
      {...(drag?.canDrag(asset) ? { draggable: true, onDragStart: event => drag.onDragStart(event, asset), onDragEnd: drag.onDragEnd } : {})}
      onSelect={selecting ? selection.onToggle : undefined} label={selecting ? `${selection.selected ? 'Deselect' : 'Select'} ${name}` : undefined}>
      <div className="relative flex aspect-video items-center justify-center overflow-hidden border-b border-white/[0.08] bg-zinc-950">
        <AssetThumbnail asset={asset} name={name} />
        {spriteConfig(asset) && <span className="absolute bottom-3 left-3 rounded bg-black/80 px-2 py-1 text-xs text-zinc-200">Sprite sheet</span>}
        {isPsdAsset(asset) && <span className="absolute bottom-3 left-3 rounded bg-black/80 px-2 py-1 text-xs text-zinc-200">PSD · Source artwork</span>}
        {pages && <span className="absolute bottom-3 left-3 rounded bg-black/75 px-2 py-1 text-xs text-zinc-200">PDF · {pageCountLabel(pages)}</span>}
        {VIDEO_MIMES.includes(asset.mimetype) && <span className="absolute bottom-3 left-3 rounded bg-black/70 px-2 py-1 text-xs text-zinc-300">{asset.metadata?.media?.durationSeconds?.toFixed(1)} s · {asset.processingStatus || 'Video'}</span>}
      </div>
      <div className="p-4">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 line-clamp-2 text-sm [overflow-wrap:anywhere] font-semibold text-zinc-100">{name}</h2>
          <ArrowUpRight size={15} className="mt-0.5 shrink-0 text-zinc-400 transition group-hover:text-aether-primary" />
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 flex-wrap font-mono text-xs uppercase tracking-wide text-zinc-400">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-zinc-300">{assetType(asset)}</span><span>{formatBytes(asset.package?.totalSize ?? asset.size)}</span></div>
          <span>{formatDate(asset.uploadedAt)}</span>
        </div>
        {showMatches && asset.matches?.length > 0 && <div className="mt-2"><AssetMatch asset={asset} /></div>}
        {coverage && <p className="mt-1 text-xs text-zinc-500">{coverage}</p>}
      </div>
    </AssetResultLink>
  );
  if (!selecting) return card;
  return <div className="relative">
    {card}
    <span aria-hidden="true" className={`pointer-events-none absolute left-3 top-3 z-10 grid h-6 w-6 place-items-center rounded border ${selection.selected ? 'border-violet-300 bg-violet-500 text-white' : 'border-white/40 bg-black/60'}`}>{selection.selected && <Check size={14} />}</span>
  </div>;
}
