import { useEffect, useRef, useState } from 'react';
import { ImageOff, LoaderCircle } from 'lucide-react';
import { assetService } from '../../services/assetService';
import AssetTypeIcon from './AssetTypeIcon';
import { VIDEO_MIMES } from '../../utils/videoAssets';
import { isPdfAsset } from '../../utils/pdfAssets';
import { isPsdAsset } from '../../utils/psdAssets';
import { isBlendAsset } from '../../utils/blendAssets';
import { useAuth } from '../../context/AuthContext';
import { canDownloadAsset } from '../../auth/assetPermissions';

export function supportsImageThumbnail(mime = '') {
  return mime.toLowerCase().startsWith('image/');
}

// Thumbnails (PDF pages, and image cards for members who cannot download) are rendered on demand with a small server
// concurrency limit; a busy (503) reply is retried briefly.
async function retryBusy(load, stillActive, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try { return await load(); } catch (error) {
      if (error?.response?.status !== 503 || attempt >= attempts || !stillActive()) throw error;
      await new Promise(resolve => setTimeout(resolve, 700 * attempt));
    }
  }
}

export default function AssetThumbnail({ asset, name }) {
  const containerRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [state, setState] = useState({ loading: false, url: '', failed: false });
  const { user } = useAuth();
  // Cards for members who cannot download use the small cached thumbnail; a stable flag keeps the image from reloading.
  const thumbnailOnly = !canDownloadAsset(user, asset);
  const video = VIDEO_MIMES.includes(asset.mimetype);
  const image = supportsImageThumbnail(asset.mimetype);
  // PDF cards show a server-rendered picture of page 1; a failed render falls back to the document icon.
  const pdf = isPdfAsset(asset);
  const psd = isPsdAsset(asset);
  // A Blender card shows the thumbnail saved in the file, when there is one.
  const blend = isBlendAsset(asset);
  const savedPreview = asset.metadata?.technical?.preview?.status === 'ready';
  const supported = (image && (!psd || savedPreview)) || (blend && savedPreview) || video || pdf;

  useEffect(() => {
    if (!supported) return undefined;
    if (!('IntersectionObserver' in window)) { setVisible(true); return undefined; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '160px' });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [supported]);

  useEffect(() => {
    if (!supported || !visible) return undefined;
    let active = true;
    let objectUrl = '';
    setState({ loading: true, url: '', failed: false });
    const load = video ? assetService.getVideoJob(asset.id).then(({ job }) => {
      const frame = job?.frames?.[0];
      if (!frame) return null;
      return assetService.getVideoFrame(asset.id, job.id, frame.id);
    }) : pdf ? retryBusy(() => assetService.getThumbnail(asset.id), () => active) : psd || blend ? assetService.getThumbnail(asset.id)
      // Members who cannot download see the small cached thumbnail on cards, not a full protected preview per card.
      // A busy thumbnail service (503) is retried; only a type without thumbnails (404) falls back to the protected preview.
      : thumbnailOnly ? retryBusy(() => assetService.getThumbnail(asset.id), () => active, 6)
        .catch(error => (error?.response?.status === 404 ? assetService.getPreview(asset.id) : Promise.reject(error)))
        : assetService.getPreview(asset.id);
    load.then((blob) => {
      if (!active) return;
      if (!blob) { setState({ loading: false, url: '', failed: false }); return; }
      objectUrl = URL.createObjectURL(blob);
      setState({ loading: false, url: objectUrl, failed: false });
    }).catch(() => {
      if (active) setState({ loading: false, url: '', failed: !pdf && !psd && !blend });
    });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [asset.id, asset.filename, asset.currentAiJobId, asset.processingStatus, thumbnailOnly, supported, visible, video, pdf, psd, blend]);

  return (
    <div ref={containerRef} className={`absolute inset-0 flex items-center justify-center bg-zinc-950 ${image && state.url ? 'asset-thumbnail-checkerboard' : ''}`}>
      {state.url ? <img src={state.url} alt={`Preview of ${name}`} loading="lazy"
        className={image || pdf ? 'h-full w-full object-contain p-2' : 'h-full w-full object-cover transition duration-300 group-hover:scale-[1.025]'} /> : <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(139,92,246,.13),transparent_55%)]" />}
      {!state.url && <div className="relative grid h-14 w-14 place-items-center rounded-lg border border-white/[0.08] bg-zinc-900 text-zinc-400 transition group-hover:border-violet-400/30 group-hover:text-aether-primary">{state.loading ? <LoaderCircle size={22} className="animate-spin" /> : state.failed ? <ImageOff size={25} /> : <AssetTypeIcon asset={asset} />}</div>}
      {video && state.url && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/45 to-transparent" />}
    </div>
  );
}
