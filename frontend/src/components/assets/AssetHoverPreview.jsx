import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle } from 'lucide-react';
import { assetService } from '../../services/assetService';
import { getAssetDisplayName } from '../../utils/assetDisplayName';
import { formatDateTime } from '../../utils/formatters';
import { VIDEO_MIMES } from '../../utils/videoAssets';

export function supportsHoverPreview(asset) {
  const mime = asset.mimetype?.toLowerCase();
  if (VIDEO_MIMES.includes(mime)) {
    return Boolean(asset.currentAiJobId && (!asset.processingStatus || asset.processingStatus === 'succeeded'));
  }
  return ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/tiff', 'image/x-tga', 'application/pdf'].includes(mime)
    || ((!mime || mime === 'application/octet-stream') && /\.(png|jpe?g|gif|webp)$/i.test(asset.originalname || ''));
}

export default function AssetHoverPreview({ asset, anchor, onUnavailable }) {
  const [url, setUrl] = useState('');
  const panel = useRef(null);

  useLayoutEffect(() => {
    const popup = panel.current;
    const rect = anchor.getBoundingClientRect();
    const { width, height } = popup.getBoundingClientRect();
    const viewport = document.documentElement;
    const margin = 8;
    const above = rect.top - height - margin;
    const top = above >= margin ? above : rect.bottom + margin;
    popup.style.left = Math.max(margin, Math.min(rect.left + margin, viewport.clientWidth - width - margin)) + 'px';
    popup.style.top = Math.max(margin, Math.min(top, viewport.clientHeight - height - margin)) + 'px';
  }, [anchor]);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl;
    assetService.getThumbnail(asset.id, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {
      if (!controller.signal.aborted) onUnavailable(anchor);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [anchor, asset.id, onUnavailable]);

  return createPortal(
    <div ref={panel} className="asset-hover-preview" aria-hidden="true">
      <div className="asset-hover-preview-media asset-thumbnail-checkerboard">
        {url ? <img src={url} alt="" onError={() => onUnavailable(anchor)} />
          : <LoaderCircle size={19} className="animate-spin text-zinc-400" />}
      </div>
      <div className="asset-hover-preview-name">
        {getAssetDisplayName(asset)}
        {asset.uploadedAt && <div className="text-zinc-400">{formatDateTime(asset.uploadedAt)}</div>}
      </div>
    </div>,
    document.body,
  );
}
