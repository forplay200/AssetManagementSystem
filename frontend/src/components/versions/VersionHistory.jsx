import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Check, Download, FileUp, Flag, GitBranch, LoaderCircle, Pencil, RotateCcw, UploadCloud, X } from 'lucide-react';
import { getApiError } from '../../services/api';
import { assetService, saveDownload } from '../../services/assetService';
import useConfirmation from '../../hooks/useConfirmation';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import ExpandableText from '../common/ExpandableText';
import ExpandableList from '../common/ExpandableList';
import AssetPreview, { previewKind } from '../assets/AssetPreview';
import AssetFormatOptions, { acceptedAssetExtensions as acceptedExtensions } from '../assets/AssetFormatOptions';
import { FONT_MAX_BYTES, isFontFilename } from '../../utils/fontAssets';
import { isPngFilename, spriteConfig, spriteDraft, spriteInput } from '../../utils/spriteSheet';
import LocalGlbPreview from '../assets/LocalGlbPreview';
import ModelPackageEditor from '../assets/ModelPackageEditor';
import VideoPreview from '../assets/VideoPreview';
import VideoTechnicalInfo from '../metadata/VideoTechnicalInfo';
import AssetTechnicalInfo from '../metadata/AssetTechnicalInfo';
import PdfDocumentPanel from '../metadata/PdfDocumentPanel';
import { formatBytes, formatDateTime } from '../../utils/formatters';
import { aiProcessingMessage } from '../../utils/aiProcessingMessage';

const ThreeModelPreview = lazy(() => import('../assets/ThreeModelPreview'));

function Attribution({ label, username, date }) {
  return <p className="mt-1 break-words text-xs text-zinc-400">
    {label} by <span className="font-medium text-zinc-200">{username || 'Unknown'}</span>
    {date && <> · <time dateTime={date}>{formatDateTime(date, 'medium')}</time></>}
  </p>;
}

function MilestoneChip({ label }) {
  return <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-amber-400/25 bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-200 [overflow-wrap:anywhere]"><Flag size={11} aria-hidden="true" />{label}</span>;
}

// Edits the note and milestone label of one version in place; nothing is copied.
function VersionNoteForm({ initialNote, initialMilestone, onSave, onCancel }) {
  const [note, setNote] = useState(initialNote || '');
  const [milestone, setMilestone] = useState(initialMilestone || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault();
    setSaving(true); setError('');
    try { await onSave({ note: note.trim(), milestone: milestone.trim() }); }
    catch (requestError) { setError(getApiError(requestError, 'The note could not be saved.')); setSaving(false); }
  };
  return <form className="mt-3 rounded border border-white/[0.08] bg-black/20 p-3" onSubmit={submit}><fieldset disabled={saving} className="space-y-3">
    <label className="block"><span className="label">Milestone (optional)</span><input className="input mt-2 w-full" value={milestone} maxLength={60} onChange={event => setMilestone(event.target.value)} placeholder="e.g. Approved for Build 1.2" /></label>
    <label className="block"><span className="label">Version note (optional)</span><textarea className="input mt-2 min-h-20 w-full resize-y py-2" value={note} maxLength={500} onChange={event => setNote(event.target.value)} placeholder="What this version is for, or what changed" /></label>
    {error && <p role="alert" className="text-xs text-red-200">{error}</p>}
    <div className="flex justify-end gap-2"><button type="button" className="secondary-button h-9" onClick={onCancel}>Cancel</button><button className="success-button h-9">{saving ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />}Save note</button></div>
  </fieldset></form>;
}

export default function VersionHistory({ assetId, assetName, canCreate = false, canDownload = false, onCurrentVersionChanged, assetInfo, initialMode, modeRequest = 0, active = true, onCancelEditing, focusedVersion }) {
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [formMode, setFormMode] = useState(null);
  const [changeLog, setChangeLog] = useState('');
  const [replacementFile, setReplacementFile] = useState(null);
  const [audioContentMode, setAudioContentMode] = useState('auto');
  const [textureUsage, setTextureUsage] = useState('unspecified');
  const [spriteEnabled, setSpriteEnabled] = useState(false);
  const [sprite, setSprite] = useState(() => spriteDraft());
  const previousGrid = spriteConfig(assetInfo);
  const grid = spriteEnabled ? spriteInput(sprite) : null;
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [modelBundle, setModelBundle] = useState(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [existingCompanions, setExistingCompanions] = useState([]);
  const [existingBindings, setExistingBindings] = useState({});
  const [previewVersion, setPreviewVersion] = useState(null);
  const [editingNote, setEditingNote] = useState(null);
  const [currentNote, setCurrentNote] = useState({ note: assetInfo?.versionNote ?? null, milestone: assetInfo?.versionMilestone ?? null });
  // Every refreshed asset (after an upload or restore) replaces the note shown for the file in use.
  useEffect(() => { setCurrentNote({ note: assetInfo?.versionNote ?? null, milestone: assetInfo?.versionMilestone ?? null }); }, [assetInfo]);
  // The file in use is numbered after the newest earlier version, so the list reads v3 (current), v2, v1.
  const currentNumber = versions.reduce((highest, version) => Math.max(highest, Number(version.versionNumber) || 0), 0) + 1;
  useEffect(() => { if (active && focusedVersion) document.getElementById(`version-${focusedVersion}`)?.scrollIntoView?.({ block: 'center' }); }, [active, focusedVersion, versions]);
  const appliedModeRequest = useRef(null);
  const { confirm, confirmation } = useConfirmation();
  const [downloading, setDownloading] = useState(null);
  const dirty = Boolean(formMode && (changeLog.trim() || replacementFile));
  useUnsavedChanges(dirty, "Version draft", creating || sourceLoading);
  const isCurrentModel = /\.(obj|fbx)$/i.test(assetName || '');
  const replacementIsModel = /\.(obj|fbx)$/i.test(replacementFile?.name || '');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setVersions(await assetService.getVersions(assetId));
    } catch (requestError) {
      setError(getApiError(requestError, 'Version history could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [assetId]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeForm = () => { setFormMode(null); setChangeLog(''); setReplacementFile(null); setProgress(0); setModelBundle(null); setExistingCompanions([]); setExistingBindings({}); };
  const discardDraft = () => !dirty ? Promise.resolve(true) : confirm({ title: 'Discard version draft?', description: 'Your selected files, attachment changes and version note will be lost.', confirmLabel: 'Discard draft', cancelLabel: 'Keep editing' });
  const changeMode = async mode => { if (await discardDraft()) { closeForm(); setFormMode(formMode === mode ? null : mode); } };
  const cancelForm = async () => { if (onCancelEditing) return onCancelEditing(); if (await discardDraft()) closeForm(); };
  const openCompanions = async () => {
    if (!canCreate || !await discardDraft()) return;
    closeForm(); setFormMode('companions'); setSourceLoading(true); setError(''); setSuccess('');
    try {
      const manifest = await assetService.getPackage(assetId);
      const source = manifest?.files.find(resource => resource.kind === 'source');
      const mainBlob = source ? await assetService.getResource(assetId, source.id, { packageId: manifest.packageId }) : await assetService.getPreview(assetId);
      const companions = [];
      const resources = manifest?.files.filter(resource => resource.kind !== 'source') || [];
      for (let start = 0; start < resources.length; start += 4) {
        companions.push(...await Promise.all(resources.slice(start, start + 4).map(async resource => {
          const blob = await assetService.getResource(assetId, resource.id, { packageId: manifest.packageId });
          return { id: resource.id, path: resource.path, kind: resource.kind, file: new File([blob], resource.path.split('/').pop(), { type: resource.mime }) };
        })));
      }
      setExistingCompanions(companions); setExistingBindings(manifest?.bindings || {});
      setReplacementFile(new File([mainBlob], assetName, { type: assetInfo?.mimetype || mainBlob.type }));
    } catch (requestError) { setError(getApiError(requestError, 'The current model files could not be loaded.')); }
    finally { setSourceLoading(false); }
  };
  useEffect(() => {
    const request = `${initialMode}:${modeRequest}`;
    if (!canCreate || initialMode !== 'companions' || appliedModeRequest.current === request) return;
    appliedModeRequest.current = request;
    openCompanions();
  }, [initialMode, modeRequest, canCreate]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveNote = async (target, values) => {
    const response = await assetService.updateVersionNote(assetId, target, values);
    if (target === 'current') setCurrentNote({ note: response.versionNote ?? null, milestone: response.versionMilestone ?? null });
    else setVersions(current => current.map(version => (version.id === target ? { ...version, ...response.version } : version)));
    setEditingNote(null); setError('');
    setSuccess(target === 'current' ? 'The note for the current version was saved.' : `The note for v${response.version?.versionNumber} was saved.`);
  };

  // The file in use is kept in history first, so restoring never loses anything.
  const restore = async (version) => {
    if (!canCreate || creating) return;
    if (!await confirm({ title: `Restore v${version.versionNumber} as the current file?`, description: `The current file (v${currentNumber}) stays in version history first, so nothing is lost. Metadata and repository tags stay as they are; file details and AI results come from v${version.versionNumber}.`, details: <div className="space-y-1"><p>Restore: {version.originalName || assetName}</p><p>Current: {assetName}</p></div>, confirmLabel: `Restore v${version.versionNumber}`, danger: false })) return;
    setCreating(true); setError(''); setSuccess('');
    try {
      const response = await assetService.restoreVersion(assetId, version.id);
      load();
      setSuccess(`v${version.versionNumber} is now the current file. The previous file was kept as v${response.version.versionNumber}.`);
      await onCurrentVersionChanged?.(response.asset);
    } catch (requestError) {
      setError(getApiError(requestError, 'This version could not be restored.'));
    } finally { setCreating(false); }
  };

  const upload = async (event) => {
    event.preventDefault();
    if (!canCreate || creating || !replacementFile || (replacementIsModel && !modelBundle?.canUpload) || (isPngFilename(replacementFile.name) && spriteEnabled && !grid)) return;
    const note = changeLog.trim();
    const nextAttachments = modelBundle?.attachments || [];
    const removed = existingCompanions.filter(item => !nextAttachments.some(next => next.id === item.id));
    if (!await confirm({ title: formMode === 'companions' ? 'Save material and texture changes?' : 'Replace the current asset file?', description: `The current file stays in version history as v${currentNumber}, where it can be restored. Existing AI results will be cleared. Eligible formats are analyzed after saving. Repository tags are kept; check whether they still suit the new content.`, details: <div className="space-y-2"><p>Current: {assetName}</p><p>New: {replacementFile.name} · {formatBytes(replacementFile.size)}</p><p>{nextAttachments.length} companion files in the new package.{formMode === 'companions' ? ` ${removed.length} removed from the current package.` : ' Only the selected files will be included.'}</p>{modelBundle?.geometryOnly && <p className="text-amber-200">Geometry only: materials and textures will not be displayed.</p>}{note && <p>Version note: {note}</p>}</div>, confirmLabel: 'Save new version', danger: false })) return;
    setCreating(true); setError(''); setSuccess(''); setProgress(0);
    try {
      const response = await assetService.uploadVersion(assetId, replacementFile, note, (uploadEvent) => {
        if (uploadEvent.total) setProgress(Math.round((uploadEvent.loaded * 100) / uploadEvent.total));
      }, { ...modelBundle, audioContentMode, textureUsage, reuseSource: formMode === 'companions', expectedFilename: assetInfo?.filename,
        ...(isPngFilename(replacementFile.name) && { spriteSheet: grid }) });
      // Reload so the kept version shows who replaced it and who submitted it.
      load();
      setSuccess(`The new version was saved. The previous file was kept as v${response.version.versionNumber}. ${aiProcessingMessage(response.processing)}`.trim());
      closeForm();
      await onCurrentVersionChanged?.(response.asset);
    } catch (requestError) {
      setError(getApiError(requestError, 'The replacement file could not be uploaded.'));
    } finally { setCreating(false); }
  };

  const selectReplacement = (file) => {
    setAudioContentMode('auto');
    setTextureUsage('unspecified');
    if (!file) return;
    if (isFontFilename(file.name) && file.size > FONT_MAX_BYTES) { setError('Font files must be 20 MiB or smaller.'); return; }
    if (file.size > (/\.(mp4|webm|mov)$/i.test(file.name) ? 100 : 50) * 1024 * 1024) { setError('Video files allow up to 100 MiB; other main files allow 50 MiB.'); return; }
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (!acceptedExtensions.includes(extension)) { setError(`.${extension || 'unknown'} files are not supported. Your previous selection has been kept.`); return; }
    const prefilled = isPngFilename(file.name) ? previousGrid : null;
    setSpriteEnabled(Boolean(prefilled)); setSprite(spriteDraft(prefilled));
    setError(''); setReplacementFile(file); setProgress(0); setModelBundle(null); setExistingCompanions([]); setExistingBindings({});
  };

  const download = async (version) => {
    if (!canDownload || downloading) return;
    setDownloading(version.id); setError('');
    try {
      saveDownload(await assetService.downloadVersion(assetId, version.id, { filename: version.originalName || assetName }));
    } catch (requestError) {
      setError(getApiError(requestError, 'This version could not be downloaded.'));
    } finally { setDownloading(null); }
  };

  return (
    <section className="panel overflow-hidden" aria-labelledby="version-heading">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
        <div>
          <h2 id="version-heading" className="flex items-center gap-2 font-display text-sm font-semibold text-zinc-100"><GitBranch size={16} className="text-aether-success" /> Version history</h2>
          <p className="mt-1 text-xs text-zinc-400">The file in use and the earlier versions it replaced. Any earlier version can be restored.</p>
        </div>
        {canCreate && <div className="flex flex-wrap gap-2"><button className="success-button" disabled={creating || sourceLoading} onClick={() => changeMode('upload')}><UploadCloud size={16} /> Upload new version</button>{isCurrentModel && <button className="secondary-button" disabled={creating || sourceLoading} onClick={openCompanions}><FileUp size={16} /> Update materials / textures</button>}</div>}
      </div>

      {assetInfo && <div className="m-5 rounded border border-violet-400/20 bg-violet-400/5 p-4">
        <div className="flex flex-wrap items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded border border-violet-400/30 bg-violet-400/10 font-mono text-xs text-violet-200">v{currentNumber}</span>
          <div className="min-w-0 flex-1 basis-48">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-violet-200">Current file <span className="status-chip">In use</span>{currentNote.milestone && <MilestoneChip label={currentNote.milestone} />}</h3>
            <p className="mt-1 break-words text-sm">{assetName}</p>
            {currentNote.note && <ExpandableText value={currentNote.note} label="Version note" lines={4} className="mt-2" />}
            <Attribution label="File submitted" username={assetInfo.fileSubmittedByName} date={assetInfo.fileSubmittedAt} />
          </div>
          {canCreate && editingNote !== 'current' && <button type="button" className="secondary-button h-9 shrink-0 px-3 text-xs" disabled={creating} onClick={() => setEditingNote('current')}><Pencil size={13} /> {currentNote.note || currentNote.milestone ? 'Edit note' : 'Add note or milestone'}</button>}
        </div>
        {editingNote === 'current' && <VersionNoteForm initialNote={currentNote.note} initialMilestone={currentNote.milestone} onSave={values => saveNote('current', values)} onCancel={() => setEditingNote(null)} />}
      </div>}
      {formMode && (
        <form className="border-b border-white/[0.08] bg-black/15 p-5" onSubmit={upload}><fieldset disabled={creating || sourceLoading || !canCreate}>
          <div className="mb-4"><h3 className="font-display text-sm font-semibold text-zinc-200">{formMode === 'companions' ? 'Update model materials / textures' : 'Replace current asset file'}</h3><p className="mt-1 text-xs text-zinc-400">{formMode === 'companions' ? 'Reuse the current model. Keep, replace or add companion files; the full previous package stays in version history.' : `The current file stays in version history as v${currentNumber}, where it can be restored.`}</p></div>
          {formMode === 'upload' && <p className="mb-3 text-xs text-zinc-400">Video: MP4 (8-bit H.264 + AAC-LC) or WebM (VP8 / 8-bit VP9 profile 0 + Opus / Vorbis); audio optional, at most stereo. ≤ 100 MiB, 180 s, 1080p in either orientation, 60 fps; no HDR or transparency. Same limits as a new upload.</p>}
          {formMode === 'upload' && <label className="mb-4 block"><span className="label">Replacement file</span><input type="file" className="input mt-2 h-auto w-full cursor-pointer py-2 file:mr-3 file:rounded file:border-0 file:bg-violet-400/10 file:px-3 file:py-1.5 file:text-xs file:text-violet-200" accept={acceptedExtensions.map((extension) => `.${extension}`).join(',')} onChange={(event) => selectReplacement(event.target.files?.[0])} required /></label>}
          {sourceLoading && <p className="mb-4 flex items-center gap-2 text-xs text-zinc-400"><LoaderCircle size={14} className="animate-spin" /> Loading current model files…</p>}
          {replacementIsModel && <ModelPackageEditor key={replacementFile.name + replacementFile.lastModified} file={replacementFile} initialAttachments={existingCompanions} initialBindings={existingBindings} onChange={setModelBundle} disabled={creating || sourceLoading} />}
          {formMode === 'upload' && /\.glb$/i.test(replacementFile?.name || '') && <LocalGlbPreview key={replacementFile.name + replacementFile.lastModified} file={replacementFile} disabled={creating} />}
          {formMode === 'upload' && replacementFile && <AssetFormatOptions filename={replacementFile.name} file={replacementFile} audioContentMode={audioContentMode} setAudioContentMode={setAudioContentMode}
            textureUsage={textureUsage} setTextureUsage={setTextureUsage} disabled={creating}
            sprite={{ enabled: spriteEnabled, onEnabled: setSpriteEnabled, value: sprite, onChange: setSprite, confirmOrdinary: Boolean(previousGrid) }} />}
          <label className="mt-4 block"><span className="label">Version note (optional)</span><textarea className="input mt-2 min-h-24 w-full resize-y py-3" value={changeLog} onChange={(event) => setChangeLog(event.target.value)} maxLength={500} placeholder="Briefly describe what changed, if needed." /></label>
          {creating && <div className="mt-4"><div className="mb-2 flex justify-between font-mono text-xs uppercase text-zinc-400"><span>{progress === 100 ? 'Saving files…' : 'Uploading replacement'}</span><span>{progress}%</span></div><div className="h-1.5 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-aether-success transition-all" style={{ width: `${progress}%` }} /></div></div>}
          <div className="editor-actions items-center justify-between"><span className="font-mono text-xs text-zinc-400">{changeLog.length}/500</span><div className="flex gap-2"><button type="button" className="secondary-button" onClick={cancelForm} disabled={creating || sourceLoading}><X size={15} /> Cancel</button><button className="success-button" disabled={creating || !replacementFile || sourceLoading || (replacementIsModel && !modelBundle?.canUpload) || (isPngFilename(replacementFile?.name) && spriteEnabled && !grid)}>{creating ? <LoaderCircle size={15} className="animate-spin" /> : <FileUp size={15} />}{creating ? 'Working…' : 'Save version'}</button></div></div>
        </fieldset></form>
      )}

      {formMode && !canCreate && <div className="m-5 rounded border border-amber-400/20 p-3 text-xs text-amber-200">Your permissions changed. This draft is preserved, but you cannot save it.<button type="button" className="secondary-button ml-3" onClick={cancelForm} disabled={creating || sourceLoading}>Discard draft</button></div>}
      {error && <div className="m-5 rounded border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200" role="alert">{error}</div>}
      {success && <div role="status" className="m-5 rounded border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">{success}</div>}

      {loading ? <div className="grid min-h-40 place-items-center"><LoaderCircle className="animate-spin text-aether-primary" size={20} /></div> : versions.length ? (
        <ExpandableList items={[...versions].reverse()} limit={10} label="versions" className="divide-y divide-white/[0.06]" renderItem={(version, index) => {
          const info = { originalname: version.originalName, mimetype: version.mimeType, filename: version.fileName, size: version.size, package: version.package,
            contentVersionId: version.contentVersionId, spriteSheet: version.metadata?.spriteSheet, technical: version.metadata?.technical };
          const kind = previewKind(info);
          const canPreview = ['image', 'audio', 'video', 'model', 'text', 'font', 'sprite', 'pdf', 'psd', 'workbook'].includes(kind);
          const expanded = previewVersion === version.id;
          return (
            <article key={version.id} id={`version-${version.id}`} className={`grid gap-4 px-5 py-4 sm:grid-cols-[48px_minmax(0,1fr)_auto] sm:items-center ${String(focusedVersion) === String(version.id) ? "bg-violet-500/10 ring-1 ring-inset ring-violet-400/30" : ""}`}>
              <span className="grid h-10 w-10 place-items-center rounded border border-emerald-400/20 bg-emerald-400/[0.07] font-mono text-xs text-emerald-300">v{version.versionNumber}</span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-medium text-zinc-200 [overflow-wrap:anywhere]">{version.originalName || assetName}</p>{version.milestone && <MilestoneChip label={version.milestone} />}</div>
                {version.changeLog?.trim() && <ExpandableText value={version.changeLog} label="Version note" lines={4} className="mt-2" />}
                <div className="mt-2">
                  <Attribution label="Replaced" username={version.createdByName} date={version.createdAt} />
                  <Attribution label="File submitted" username={version.submittedByName} date={version.submittedAt} />
                </div>
                <div className="mt-2 flex flex-wrap gap-3 font-mono text-xs uppercase tracking-wide text-zinc-400"><span>{formatBytes(version.package?.totalSize || version.size)}</span>{version.package && <span>{version.package.fileCount} package files</span>}</div>
                {editingNote === version.id && <VersionNoteForm initialNote={version.changeLog} initialMilestone={version.milestone} onSave={values => saveNote(version.id, values)} onCancel={() => setEditingNote(null)} />}
              </div>
              {(canDownload || canPreview || canCreate) && <div className="flex flex-wrap items-center gap-2">
                {canCreate && <button type="button" className="secondary-button" disabled={creating} onClick={() => restore(version)}><RotateCcw size={15} /> Restore</button>}
                {canPreview && <button className="secondary-button" aria-expanded={expanded} onClick={() => setPreviewVersion(expanded ? null : version.id)}>{expanded ? 'Hide preview' : 'Preview'}</button>}
                {canDownload && <button className="secondary-button w-fit" disabled={Boolean(downloading)} onClick={() => download(version)}><Download size={15} /> {downloading === version.id ? 'Preparing…' : version.package ? 'Download ZIP' : 'Download'}</button>}
                {canCreate && editingNote !== version.id && <button type="button" className="icon-action" aria-label={`Edit note for v${version.versionNumber}`} title="Edit note or milestone" disabled={creating} onClick={() => setEditingNote(version.id)}><Pencil size={15} aria-hidden="true" /></button>}
              </div>}
              {active && expanded && canPreview && <div className="overflow-hidden rounded border border-white/[0.08] sm:col-span-3">
                <AssetTechnicalInfo technical={version.metadata?.technical} />
                {['image', 'audio', 'text', 'font', 'sprite', 'pdf', 'psd', 'workbook'].includes(kind) && <AssetPreview assetId={assetId} versionId={version.id} info={info} canDownload={canDownload} auditDownloads />}
                {/* A history version shows its own PDF results, bound to its content version, never the current file's. */}
                {kind === 'pdf' && <PdfDocumentPanel assetId={assetId} versionId={version.id} technical={version.metadata?.technical} pdf={version.metadata?.pdf?.contentVersionId === version.contentVersionId ? version.metadata.pdf : null} />}
                {kind === 'video' && <>
                  <VideoPreview auditDownloads={assetInfo?.governanceEnabled} assetId={assetId} versionId={version.id} sourceFilename={version.fileName} canDownload={canDownload} />
                  <VideoTechnicalInfo media={version.metadata?.media} />
                  <p className="p-4 text-xs text-zinc-400">{version.metadata?.ai?.videoTags?.length ? `Confirmed at snapshot: ${version.metadata.ai.videoTags.join(', ')}` : 'No confirmed video tags at snapshot.'}</p>
                </>}
                {kind === 'model' && <Suspense fallback={<div className="grid min-h-40 place-items-center"><LoaderCircle className="animate-spin" size={18} /></div>}>
                  <ThreeModelPreview assetId={assetId} versionId={version.id} info={info} />
                </Suspense>}
              </div>}
            </article>
          );
        }} />
      ) : !error && <div className="px-6 py-12 text-center"><GitBranch className="mx-auto text-zinc-700" size={27} /><p className="mt-3 text-sm font-medium text-zinc-300">No earlier versions yet</p><p className="mt-1 text-xs text-zinc-400">When you upload a new version, the current file is kept here and can be restored.</p></div>}
      {confirmation}
    </section>
  );
}
