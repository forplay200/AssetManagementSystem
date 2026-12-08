import { getAssetDisplayName } from '../../utils/assetDisplayName';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AlertCircle, LoaderCircle } from 'lucide-react';
import { assetService } from '../../services/assetService';
import AssetTypeIcon from './AssetTypeIcon';
import PreviewMark from './PreviewMark';
import VideoPreview from './VideoPreview';
import { isWorkbook, MAX_TEXT_BYTES, textFormat } from '../../utils/textAssets';
import WorkbookPreview from './WorkbookPreview';
import { isFontAsset } from '../../utils/fontAssets';
import { spriteConfig } from '../../utils/spriteSheet';
import { VIDEO_MIMES } from '../../utils/videoAssets';
import { isPsdAsset } from '../../utils/psdAssets';
import { isBlendAsset } from '../../utils/blendAssets';

const ThreeModelPreview = lazy(() => import('./ThreeModelPreview'));

const TextAssetPreview = lazy(() => import('./TextAssetPreview'));
const FontPreview = lazy(() => import('./FontPreview'));
const SpriteSheetPreview = lazy(() => import('./SpriteSheetPreview'));
const PdfPreview = lazy(() => import('./PdfPreview'));
const PsdPreview = lazy(() => import('./PsdPreview'));
const textLimit = 'This file exceeds the 2 MiB text preview limit.';
const invalidEncoding = 'This file cannot be previewed as UTF-8.';

export function previewKind(info = {}) {
  const mime = (info.mimetype || '').toLowerCase();
  const extension = (info.originalname || '').split('.').pop()?.toLowerCase();
  if (isPsdAsset(info)) return 'psd';
  if (isWorkbook(info)) return 'workbook';
  if (isBlendAsset(info)) return 'blend';
  if (mime === 'application/pdf' || ((!mime || mime === 'application/octet-stream') && extension === 'pdf')) return 'pdf';
  if (textFormat(info)) return 'text';
  if (isFontAsset(info)) return 'font';
  if (spriteConfig(info)) return 'sprite';
  if (mime.startsWith('image/')) return 'image';
  if ((!mime || mime === 'application/octet-stream') && ['png', 'jpg', 'jpeg', 'gif', 'webp', 'tga', 'tif', 'tiff'].includes(extension)) return 'image';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a'].includes(extension)) return 'audio';
  if (VIDEO_MIMES.includes(mime)) return 'video';
  if (['obj', 'fbx', 'glb'].includes(extension)) return 'model';
  return 'unsupported';
}

export default function AssetPreview({ assetId, info, versionId, recycleCycleId, canDownload = false, auditDownloads = false, pdfPage, onPdfPageChange }) {
  const kind = previewKind(info);
  const { filename, originalname, mimetype, size } = info;
  const identity = JSON.stringify([assetId, filename, versionId, recycleCycleId, originalname, mimetype, size, kind, info.contentVersionId]);
  const [result, setResult] = useState(null);
  // When the file's details say there is no saved thumbnail, a Blender file is not requested at all.
  const blendWithoutPreview = kind === 'blend' && Boolean(info.technical) && info.technical.preview?.status !== 'ready';
  const state = result?.identity === identity ? result : { loading: !['unsupported', 'model'].includes(kind) && !blendWithoutPreview };

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    const setState = next => { if (active) setResult({ ...next, identity }); };

    if (['unsupported', 'model', 'video', 'font', 'sprite', 'psd'].includes(kind) || blendWithoutPreview) return () => { active = false; };
    setResult(null);
    if (kind === 'text' && Number(size) > MAX_TEXT_BYTES) {
      setState({ error: textLimit });
      return () => { active = false; };
    }

    const controller = new AbortController();
    const preview = versionId
      ? assetService.getVersionPreview(assetId, versionId, controller.signal)
      : recycleCycleId
        ? assetService.getPreview(assetId, controller.signal, { recycleCycleId })
        : ['text', 'workbook'].includes(kind) ? assetService.getPreview(assetId, controller.signal) : assetService.getPreview(assetId);
    preview.then(async (blob) => {
      if (!active) return;
      if (kind === 'workbook') {
        setState({ workbook: JSON.parse(await blob.text()) });
      } else if (kind === 'text') {
        if (blob.size > MAX_TEXT_BYTES) return setState({ error: textLimit });
        const bytes = await blob.arrayBuffer();
        let text;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return setState({ error: invalidEncoding }); }
        // These control bytes indicate an old binary file stored as text.
        // eslint-disable-next-line no-control-regex
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(text)) return setState({ error: invalidEncoding });
        setState({ text });
      } else if (kind === 'pdf') {
        setState({ blob });
      } else {
        objectUrl = URL.createObjectURL(blob);
        setState({ url: objectUrl, watermark: blob.previewWatermark || null });
      }
    }).catch(error => {
      setState({ error: error.response?.status === 413 && kind === 'text' ? textLimit : 'The protected preview could not be loaded.' });
    });

    return () => { active = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [assetId, identity, kind, recycleCycleId, size, versionId, blendWithoutPreview]);
  const showError = error => setResult(current => current?.identity === identity ? { identity, error } : current);
  if (kind === 'workbook' && state.workbook) return <WorkbookPreview key={identity} workbook={state.workbook} />;
  if (kind === 'psd') return <Suspense fallback={<p className="p-4 text-sm text-zinc-300">Preparing PSD preview…</p>}>
    <PsdPreview key={identity} assetId={assetId} versionId={versionId} recycleCycleId={recycleCycleId} contentVersionId={info.contentVersionId} technical={info.technical} />
  </Suspense>;
  if (kind === 'font') return <Suspense fallback={<p className="p-4 text-sm text-zinc-300">Preparing font preview…</p>}>
    <FontPreview key={identity} assetId={assetId} versionId={versionId} recycleCycleId={recycleCycleId} technical={info.technical} />
  </Suspense>;
  if (kind === 'sprite') {
    const config = spriteConfig(info);
    return <Suspense fallback={<p className="p-4 text-sm text-zinc-300">Preparing sprite sheet preview…</p>}>
      <SpriteSheetPreview key={identity + config.configHash} assetId={assetId} versionId={versionId} recycleCycleId={recycleCycleId} config={config} />
    </Suspense>;
  }

  if (kind === 'pdf' && state.blob) return <Suspense fallback={<p className="p-4 text-sm text-zinc-300">Preparing PDF viewer…</p>}>
    <PdfPreview key={identity} blob={state.blob} name={getAssetDisplayName(info)} page={pdfPage} onPageChange={onPdfPageChange} compact={Boolean(versionId)} />
  </Suspense>;
  if (kind === 'video') return <VideoPreview assetId={assetId} sourceFilename={info.filename} recycleCycleId={recycleCycleId} canDownload={canDownload} auditDownloads={auditDownloads} />;
  if (state.loading) return <div className="flex min-h-[360px] items-center justify-center bg-zinc-950 sm:min-h-[460px]"><div className="text-center"><LoaderCircle className="mx-auto animate-spin text-aether-primary" size={22} /><p className="mt-3 text-xs text-zinc-400">Loading protected preview…</p></div></div>;
  if (kind === 'blend') {
    const thumbnail = state.url && !blendWithoutPreview;
    const version = info.technical?.blenderVersion;
    return <div className={`flex flex-col items-center justify-center gap-4 bg-zinc-950 p-6 text-center ${versionId ? 'min-h-40' : 'min-h-[360px] sm:min-h-[460px]'}`}>
      {thumbnail
        ? <img src={state.url} alt={`Thumbnail saved in ${getAssetDisplayName(info)}`} className="h-48 w-48 rounded border border-white/10 object-contain sm:h-64 sm:w-64" onError={() => showError('The saved thumbnail could not be displayed.')} />
        : <div className="grid h-24 w-24 place-items-center rounded-xl border border-white/[0.08] bg-zinc-900 text-zinc-400"><AssetTypeIcon asset={info} size={40} /></div>}
      <div className="max-w-md text-sm text-zinc-400">
        <p className="font-medium text-zinc-200">Blender source file{version ? ` · saved in Blender ${version}` : ''}</p>
        <p className="mt-1 leading-6">{thumbnail
          ? 'This is the thumbnail Blender saved in the file. A 3D preview isn’t available for .blend files; upload a GLB export as well to view the model in 3D.'
          : 'This file has no saved thumbnail. In Blender, keep Save Preview Images on (Preferences › Save & Load) when saving, or upload a GLB export to view the model in 3D.'}</p>
      </div>
    </div>;
  }
  if (kind === 'image' && state.url) return <div className={`relative flex items-center justify-center bg-zinc-950 p-6 ${versionId || ['image/x-tga', 'image/tiff', 'image/webp'].includes(mimetype) ? 'asset-thumbnail-checkerboard' : ''} ${versionId ? 'min-h-40' : 'min-h-[360px] sm:min-h-[460px]'}`}><img src={state.url} alt={`Preview of ${getAssetDisplayName(info)}`} className="max-h-[560px] max-w-full rounded object-contain" onError={() => showError('This image could not be displayed.')} /><PreviewMark mode={state.watermark} /></div>;
  if (kind === 'audio' && state.url) return <div className="flex min-h-[220px] items-center justify-center bg-zinc-950 p-6"><div className="w-full max-w-lg text-center"><div className="mx-auto mb-6 grid h-24 w-24 place-items-center rounded-xl border border-violet-400/20 bg-violet-400/10 text-aether-primary"><AssetTypeIcon asset={info} size={42} /></div><audio aria-label="Audio preview" controls controlsList={canDownload && !auditDownloads ? undefined : 'nodownload'} className="w-full" src={state.url} onError={() => showError('This browser could not play the audio. Try a browser that supports this format.')}>Your browser does not support audio preview.</audio></div></div>;
  if (kind === 'model') return <Suspense fallback={<div className="flex min-h-[360px] items-center justify-center bg-zinc-950 sm:min-h-[460px]"><div className="text-center"><LoaderCircle className="mx-auto animate-spin text-aether-primary" size={22} /><p className="mt-3 text-xs text-zinc-400">Preparing 3D viewer…</p></div></div>}><ThreeModelPreview assetId={assetId} info={info} recycleCycleId={recycleCycleId} /></Suspense>;
  if (kind === 'text' && !state.error) return <Suspense fallback={<p className="p-4 text-sm text-zinc-400">Preparing text preview…</p>}><TextAssetPreview key={identity} text={state.text} format={textFormat(info)} /></Suspense>;
  return <div className="flex min-h-[360px] items-center justify-center bg-zinc-950 p-6 sm:min-h-[460px]"><div className="max-w-sm text-center text-zinc-400"><div className="mx-auto mb-5 grid h-24 w-24 place-items-center rounded-xl border border-white/[0.08] bg-zinc-900"><AssetTypeIcon asset={info} size={40} /></div>{state.error && <AlertCircle className="mx-auto mb-2 text-amber-300/70" size={17} />}<p className="text-sm text-zinc-400">{state.error || 'Preview is not available for this file type.'}</p></div></div>;
}
