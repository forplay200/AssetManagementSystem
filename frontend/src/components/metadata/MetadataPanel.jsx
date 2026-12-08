import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCircle2, Edit3, FileText, Hash, LoaderCircle, Plus, RefreshCw, Save, Sparkles, Tag, X } from 'lucide-react';
import { getApiError } from '../../services/api';
import { assetService } from '../../services/assetService';
import VisualVocabulary from './VisualVocabulary';
import VideoSuggestions from './VideoSuggestions';
import AssetTechnicalInfo from './AssetTechnicalInfo';
import { AudioContentSelect, isAudioFilename } from '../assets/AssetFormatOptions';
import VideoTechnicalInfo from './VideoTechnicalInfo';
import ExpandableText from '../common/ExpandableText';
import ExpandableList from '../common/ExpandableList';
import useConfirmation from '../../hooks/useConfirmation';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { isWorkbook, textFormat } from '../../utils/textAssets';
import { isFontFilename } from '../../utils/fontAssets';
import { isPdfAsset, pageRanges } from '../../utils/pdfAssets';
import { isPsdAsset, psdAnalysisAvailability } from '../../utils/psdAssets';
import PdfDocumentPanel from './PdfDocumentPanel';
import { CollapseToggle, useCollapsed } from './CollapseToggle';
import { CustomFieldRows, StandardFieldInputs } from './MetadataFieldInputs';
import { STANDARD_FIELDS, buildMetadata, splitMetadata, validateCustomFields } from '../../utils/metadataFields';

const SHOW_VISUAL_VOCABULARY = false;

const textAnalysisMessages = {
  skipped_empty: 'There was no usable text for keyword suggestions.',
  skipped_limit: 'This file exceeds the text analysis limits. You can still add tags manually.',
  skipped_unsupported_language: 'AI keyword suggestions are available for English text. You can still preview this file and add tags manually.',
  skipped_invalid_encoding: 'AI could not read this file as UTF-8.',
  skipped_invalid_structure: 'AI could not safely parse this format. You can still read the source and add tags manually.',
  failed: 'Text analysis failed. You can request suggestions again.',
};
const sheetAnalysisMessages = {
  needs_regeneration: 'The grid changed. Regenerate tags to analyze the new settings.',
  no_visible_frames: 'The sampled frames are fully transparent. No tags were suggested.',
  failed: 'Sprite sheet analysis failed. You can regenerate tags.',
  completed: 'Suggestions describe what is visible in the sampled frames.',
};

const getVisualType = (filename, aiType) => {
  if (/\.(mp4|webm|mov)$/i.test(filename || '')) return 'image';
  // Sampled PDF pages are rendered images and use the image vocabulary.
  if (/\.(png|jpe?g|gif|webp|tga|tiff?|pdf|psd)$/i.test(filename || '')) return 'image';
  if (/\.(obj|fbx|glb)$/i.test(filename || '')) return '3d';
  return ['image', '3d'].includes(aiType) ? aiType : null;
};


const editableFields = draft => JSON.stringify({ standard: draft.standard, custom: draft.custom.map(({ key, value }) => ({ key, value })) });

export default function MetadataPanel({ assetId, assetFilename, sourceFilename = assetFilename, metadata, repositoryTags, canEdit, canManageVocabulary = false, canDownload = false, active = true, onMetadataChange, onTagsChange, onCancelEditing, governanceEnabled = false, onRefreshAsset, canRequestEditing = false, readOnlyReason, aiProcessing, pendingAiResult, spriteSheetAnalysis, onPdfPageSelect }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => splitMetadata(metadata));
  const [saving, setSaving] = useState(false);
  const [tagsLocked, setTagsLocked] = useState(false);
  const [metadataCollapsed, toggleMetadata] = useCollapsed('metadata');
  const showMetadata = !metadataCollapsed || editing;
  const inspector = useRef(null);
  const [message, setMessage] = useState({ type: '', text: '' });
  const { confirm, confirmation } = useConfirmation();
  const dirty = editing && editableFields(draft) !== editableFields(splitMetadata(metadata));
  useUnsavedChanges(dirty, 'Metadata fields', saving);

  useEffect(() => { if (!editing) setDraft(splitMetadata(metadata)); }, [metadata, editing]);
  useEffect(() => {
    if (!active) return undefined;
    // Leave room for the title and tabs on the first screen, even before sticky positioning starts.
    const measure = () => {
      if (!inspector.current || !inspector.current.getBoundingClientRect().width) return;
      const top = inspector.current.parentElement.getBoundingClientRect().top + window.scrollY;
      inspector.current.style.setProperty('--inspector-offset', `${Math.max(88, Math.min(top, window.innerHeight - 256))}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [assetId, active]);

  const save = async () => {
    if (saving || !canEdit) return;
    const problem = validateCustomFields(draft.custom);
    if (problem) { setMessage({ type: 'error', text: problem }); return; }
    // Only custom fields need a confirmation when removed; clearing a standard field is explicit.
    const keptNames = draft.custom.filter(row => row.key.trim()).map(row => row.key.trim());
    const deleted = splitMetadata(metadata).custom.filter(row => !keptNames.includes(row.key));
    if (deleted.length && !await confirm({ title: 'Remove custom fields?', description: `${deleted.length} custom field${deleted.length === 1 ? '' : 's'} will be removed when you save.`, details: deleted.map(row => row.key).join(', '), confirmLabel: 'Save changes' })) return;
    const nextMetadata = buildMetadata({ ...draft, preserved: splitMetadata(metadata).preserved });
    setSaving(true);
    setMessage({ type: '', text: '' });
    try {
      const response = await assetService.updateMetadata(assetId, nextMetadata);
      onMetadataChange(response.metadata);
      setEditing(false);
      setMessage({ type: 'success', text: 'Metadata saved successfully.' });
    } catch (error) {
      setMessage({ type: 'error', text: getApiError(error, 'Metadata could not be saved.') });
    } finally { setSaving(false); }
  };

  const cancel = async () => {
    if (onCancelEditing) return onCancelEditing();
    if (dirty && !await confirm({ title: 'Discard metadata changes?', description: 'Your unsaved field changes will be lost.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })) return;
    setDraft(splitMetadata(metadata)); setEditing(false); setMessage({ type: '', text: '' });
  };

  return (
    <aside ref={inspector} className="metadata-inspector" aria-label="Asset information"><div className="inspector-scroll space-y-5" tabIndex={0} role="region" aria-label="Metadata and AI results">
      {metadata?.media?.type === 'video' && <VideoTechnicalInfo media={metadata.media} />}
      <AssetTechnicalInfo technical={metadata?.technical} />
      {isPdfAsset({ filename: assetFilename, technical: metadata?.technical }) && <PdfDocumentPanel assetId={assetId} technical={metadata?.technical} pdf={metadata?.pdf} aiProcessing={aiProcessing} onSelectPage={onPdfPageSelect} />}
      <section className="panel p-5">
        <div className={`section-title ${showMetadata ? '' : 'border-b-0 pb-0'}`}><FileText size={16} /> Metadata<div className="ml-auto flex gap-2">{canEdit && !editing && <button className="icon-action" onClick={() => setEditing(true)} disabled={tagsLocked} aria-label="Edit metadata" title="Edit metadata"><Edit3 size={14} /></button>}{editing && <><button className="icon-action" onClick={cancel} disabled={saving} aria-label="Cancel metadata changes"><X size={14} /></button><button className="icon-action icon-action-primary" onClick={save} disabled={saving || !canEdit} aria-label="Save metadata">{saving ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}</button></>}<CollapseToggle collapsed={!showMetadata} onToggle={toggleMetadata} label="metadata" controls="asset-metadata-body" disabled={editing} /></div></div>
        <div id="asset-metadata-body" hidden={!showMetadata}>
        {tagsLocked && !editing && <p className="mt-3 text-xs text-zinc-400">Finish your tag changes before editing metadata fields.</p>}
        {message.text && <div role={message.type === "error" ? "alert" : "status"} className={`mt-4 rounded border px-3 py-2 text-xs ${message.type === 'error' ? 'border-red-400/20 bg-red-400/10 text-red-200' : 'border-emerald-400/20 bg-emerald-400/10 text-emerald-200'}`}>{message.text}</div>}
        {editing ? <fieldset disabled={saving || !canEdit} className="mt-4 space-y-5">
          <StandardFieldInputs layout="stack" values={draft.standard} disabled={saving || !canEdit} onChange={standard => setDraft(current => ({ ...current, standard }))} />
          <div className="border-t border-white/[0.06] pt-4"><CustomFieldRows rows={draft.custom} disabled={saving || !canEdit} onChange={custom => setDraft(current => ({ ...current, custom }))} /></div>
          <div className="editor-actions"><button type="button" className="secondary-button" onClick={cancel}>Cancel</button><button type="button" className="primary-button" onClick={save} disabled={saving}><Save size={15} />{saving ? "Saving…" : "Save changes"}</button></div>
        </fieldset> : <MetadataReadout draft={draft} />}
        {!canEdit && <p className="mt-4 border-t border-white/[0.06] pt-3 text-xs text-zinc-400">{governanceEnabled && canRequestEditing ? 'Start an editing session above to modify this asset.' : (readOnlyReason || 'Only the uploader or a workspace owner can change this asset.')}</p>}
        </div>
      </section>
      <AiEnrichment canSeeSuggestions={canEdit || canRequestEditing} sourceFilename={sourceFilename} active={active} videoEditHint={!canEdit && governanceEnabled && canRequestEditing ? 'Start editing above to review these suggestions.' : ''} governanceEnabled={governanceEnabled} aiProcessing={aiProcessing} pendingAiResult={pendingAiResult} spriteSheetAnalysis={spriteSheetAnalysis} onRefreshAsset={onRefreshAsset} onCancelEditing={onCancelEditing} assetId={assetId} assetFilename={assetFilename} metadata={metadata} repositoryTags={repositoryTags} canDownload={canDownload} canEdit={canEdit && !editing} canManageVocabulary={canManageVocabulary && !editing && !saving} locked={editing || saving} onEditingChange={setTagsLocked} onMetadataChange={onMetadataChange} onTagsChange={onTagsChange} />
    </div>{confirmation}</aside>
  );
}

function MetadataReadout({ draft }) {
  const field = (key, label, value) => <dl key={key} className="grid grid-cols-[minmax(0,.7fr)_minmax(0,1fr)] gap-4 py-3 text-sm"><dt className="break-words text-sm font-medium text-zinc-400">{label}</dt><dd className="min-w-0">{value ? <ExpandableText value={value} label={label} lines={4} /> : <span className="text-zinc-500">Not set</span>}</dd></dl>;
  const custom = draft.custom.filter(row => row.key.trim());
  return <div className="mt-4">
    <div className="divide-y divide-white/[0.06]">{STANDARD_FIELDS.map(item => field(item.key, item.label, draft.standard[item.key]))}</div>
    <div className="mt-2 border-t border-white/[0.06] pt-3">
      <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">Custom fields</p>
      {custom.length ? <ExpandableList items={custom} label="fields" className="divide-y divide-white/[0.06]" renderItem={row => field(row.id, row.key, row.value)} /> : <p className="mt-2 text-sm text-zinc-500">No custom fields.</p>}
    </div>
  </div>;
}

function AiEnrichment({ assetId, assetFilename, canSeeSuggestions = true, sourceFilename = assetFilename, active = true, videoEditHint = '', metadata, repositoryTags, canEdit, canDownload, canManageVocabulary, locked, onEditingChange, onMetadataChange, onTagsChange, onCancelEditing, governanceEnabled, onRefreshAsset, aiProcessing, pendingAiResult, spriteSheetAnalysis }) {
  const fontAsset = isFontFilename(assetFilename) || metadata?.technical?.type === 'font';
  const blendAsset = /\.blend$/i.test(assetFilename || '') || metadata?.technical?.type === 'blend';
  // Fonts and Blender files have no AI analysis, so the section is a plain "Tagging" area.
  const noAi = fontAsset || blendAsset;
  const videoAsset = /\.(mp4|webm|mov)$/i.test(assetFilename || '');
  const sheetStatus = spriteSheetAnalysis?.status;
  const ai = useMemo(() => metadata?.ai || {}, [metadata]);
  const currentResult = pendingAiResult?.stale ? null : pendingAiResult;
  // An edited audio transcript is saved in the asset's metadata, so it wins over the copy kept with the pending suggestions.
  // A current analysis that found no speech still hides any earlier transcript.
  const savedAudioTranscript = ai.type === 'audio' && typeof ai.transcript === 'string' && ai.transcript.trim() ? ai.transcript : undefined;
  const transcript = currentResult?.audio
    ? (currentResult.transcript ? (savedAudioTranscript ?? currentResult.transcript) : undefined)
    : (currentResult?.transcript ?? ai.transcript);
  const summary = currentResult?.audio ? currentResult.summary : currentResult?.summary ?? ai.summary;
  const modelStats = currentResult?.modelStats ?? (ai.type === '3d' ? ai : null);
  const visualAssetType = getVisualType(assetFilename, ai.type);
  const audioAsset = isAudioFilename(assetFilename) || ai.type === 'audio';
  const textAsset = isWorkbook({ originalname: assetFilename }) || Boolean(textFormat({ originalname: assetFilename })) || ai.type === 'text';
  const pdfAsset = isPdfAsset({ filename: assetFilename, technical: metadata?.technical });
  const psdAsset = isPsdAsset({ filename: assetFilename, technical: metadata?.technical });
  const psdUnavailable = psdAsset ? psdAnalysisAvailability(metadata?.technical) : '';
  const pdfSources = currentResult?.pdf?.sources || {};
  const textAnalysis = currentResult?.text || metadata?.textAnalysis;
  const audio = currentResult?.audio || ai;
  const savedAudioMode = metadata?.technical?.audioContentMode || 'auto';
  const [audioMode, setAudioMode] = useState(savedAudioMode);
  useEffect(() => { setAudioMode(savedAudioMode); }, [savedAudioMode]);
  const audioReasons = {
    pending: 'Checking for speech…',
    skipped_user_choice: 'Transcription skipped for music / sound effects.',
    skipped_no_speech: 'No reliable speech detected.',
    failed: 'Transcription failed. You can run audio analysis again.',
  };
  const collections = useMemo(() => [
    ['imageTags', 'Generated image tags', Tag],
    ['modelTags', 'Generated Model Tags', Tag],
    ['semanticTags', 'CLIP Semantic Tags', Sparkles],
    ['audioTags', 'Generated audio tags', Tag],
    ['tags', 'Generated tags', Tag],
    ['keywords', 'AI keywords', Hash],
  ].filter(([key]) => !(audioAsset && key === 'keywords') && Array.isArray(ai[key]) && ai[key].length), [ai, audioAsset]);
  const [busy, setBusy] = useState('');
  const [editingTag, setEditingTag] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [editingTranscript, setEditingTranscript] = useState(null);
  const [newTag, setNewTag] = useState('');
  const [message, setMessage] = useState({ type: '', text: '' });
  const [aiCollapsed, toggleAi] = useCollapsed('ai');
  const pendingTags = (pendingAiResult?.tags || []).filter(tag => !repositoryTags.some(item => item.name?.toLowerCase() === tag.toLowerCase()));
  const { confirm, confirmation } = useConfirmation();
  useUnsavedChanges(Boolean(newTag.trim() || editingTag || (editingTranscript !== null && editingTranscript !== transcript)), 'Asset tags', Boolean(busy));
  useEffect(() => { onEditingChange(Boolean(busy || editingTag || newTag.trim() || editingTranscript !== null)); }, [busy, editingTag, newTag, editingTranscript, onEditingChange]);
  const cancelTagEdit = async () => {
    if (onCancelEditing) return onCancelEditing();
    const original = collections.flatMap(([key]) => ai[key].map((value, index) => ({ operation: `${key}-${index}`, value }))).find(tag => tag.operation === editingTag)?.value;
    if (editValue !== original && !await confirm({ title: 'Discard tag changes?', description: 'Your unsaved tag text will be lost.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })) return;
    setEditingTag(null);
  };

  const updateCollection = async (key, values, operation) => {
    setBusy(operation);
    setMessage({ type: '', text: '' });
    try {
      const response = await assetService.updateMetadata(assetId, { ...metadata, ai: { ...ai, [key]: values } });
      onMetadataChange(response.metadata);
      setEditingTag(null);
      setMessage({ type: 'success', text: 'AI metadata updated.' });
    } catch (error) { setMessage({ type: 'error', text: getApiError(error, 'AI metadata could not be updated.') }); }
    finally { setBusy(''); }
  };

  // options.suggestion accepts an AI suggestion under edited text; options.asTyped saves the member's own wording as typed.
  const accept = async (value, suggestionCreatedAt, options) => {
    if (repositoryTags.some((tag) => tag.name?.toLowerCase() === value.toLowerCase())) {
      setMessage({ type: 'success', text: `“${value}” is already a repository tag.` });
      return true;
    }
    setBusy(`accept-${value}`);
    try {
      const response = await (options ? assetService.addTag(assetId, value, suggestionCreatedAt, options) : assetService.addTag(assetId, value, suggestionCreatedAt));
      if (!repositoryTags.some((tag) => tag.id === response.tag.id || tag.name?.toLowerCase() === response.tag.name?.toLowerCase())) {
        onTagsChange([...repositoryTags, response.tag]);
      }
      if (suggestionCreatedAt !== undefined) await onRefreshAsset?.();
      setMessage({ type: 'success', text: `Accepted “${response.tag.name}” as a repository tag.` });
      return true;
    } catch (error) { setMessage({ type: 'error', text: getApiError(error, 'The tag could not be accepted.') }); return false; }
    finally { setBusy(''); }
  };

  // Editing a suggestion means the member wants it: the edited text is accepted straight away, exactly as typed.
  const saveAndAccept = async (tag, text) => {
    const value = text.trim();
    if (!value || busy) return;
    if (await (value === tag ? accept(tag, pendingAiResult.createdAt) : accept(value, pendingAiResult.createdAt, { suggestion: tag, asTyped: true }))) setEditingTag(null);
  };
  const editKeys = (save, cancel) => event => {
    if (event.key === 'Enter') { event.preventDefault(); save(); }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  };

  const updatePendingSuggestion = async (tag, replacement) => {
    setBusy(`pending:${tag}`);
    try {
      await assetService.updateAiSuggestion(assetId, tag, pendingAiResult.createdAt, replacement);
      setEditingTag(null);
      await onRefreshAsset?.();
      setMessage({ type: 'success', text: replacement === null ? 'Suggestion removed.' : 'Suggestion updated.' });
    } catch (error) {
      setMessage({ type: 'error', text: getApiError(error, 'The suggestion could not be updated.') });
    } finally { setBusy(''); }
  };

  // Reviews every current suggestion in turn, like Accept all / Reject all for video suggestions.
  const reviewAll = async (accepting) => {
    const createdAt = pendingAiResult?.createdAt;
    const items = [...pendingTags];
    if (!items.length || busy || editingTag) return;
    setBusy('bulk'); setMessage({ type: '', text: '' });
    const added = [];
    let failed = 0;
    try {
      for (const tag of items) {
        try {
          if (accepting) added.push((await assetService.addTag(assetId, tag, createdAt)).tag);
          else await assetService.updateAiSuggestion(assetId, tag, createdAt, null);
        } catch { failed += 1; }
      }
      if (added.length) {
        const merged = [...repositoryTags];
        for (const tag of added) if (tag && !merged.some(item => item.id === tag.id || item.name?.toLowerCase() === tag.name?.toLowerCase())) merged.push(tag);
        onTagsChange(merged);
      }
      await onRefreshAsset?.();
      const done = items.length - failed;
      setMessage(failed
        ? { type: 'error', text: `${done} of ${items.length} suggestions were ${accepting ? 'accepted' : 'removed'}. Refresh and try the rest again.` }
        : { type: 'success', text: accepting ? `Accepted ${done} suggestion${done === 1 ? '' : 's'} as repository tags.` : `Removed ${done} suggestion${done === 1 ? '' : 's'}.` });
    } finally { setBusy(''); }
  };

  const saveTranscript = async () => {
    const value = (editingTranscript || '').trim();
    if (!value) { setMessage({ type: 'error', text: 'The transcript can’t be empty.' }); return; }
    setBusy('transcript'); setMessage({ type: '', text: '' });
    try {
      const response = await assetService.updateMetadata(assetId, { ...metadata, ai: { ...ai, transcript: value } }, { keepEditing: true });
      onMetadataChange(response.metadata);
      setEditingTranscript(null);
      setMessage({ type: 'success', text: 'Transcript saved.' });
    } catch (error) { setMessage({ type: 'error', text: getApiError(error, 'The transcript could not be saved.') }); }
    finally { setBusy(''); }
  };

  const updatePendingSuggestion = async (tag, replacement) => {
    setBusy(`pending:${tag}`);
    try {
      await assetService.updateAiSuggestion(assetId, tag, pendingAiResult.createdAt, replacement);
      setEditingTag(null);
      await onRefreshAsset?.();
      setMessage({ type: 'success', text: replacement === null ? 'Suggestion removed.' : 'Suggestion updated.' });
    } catch (error) {
      setMessage({ type: 'error', text: getApiError(error, 'The suggestion could not be updated.') });
    } finally { setBusy(''); }
  };

  const addRepositoryTag = async (event) => {
    event.preventDefault();
    const value = newTag.trim();
    if (!value) return;
    // A tag the member types is saved as typed.
    if (await accept(value, undefined, { asTyped: true })) setNewTag('');
  };

  const removeRepositoryTag = async (tag) => {
    if (!await confirm({ title: 'Remove repository tag?', details: tag.name, description: 'This tag will be removed from this asset. You can add it again later.', confirmLabel: 'Remove tag' })) return;
    setBusy(`repo-${tag.name}`);
    try {
      await assetService.removeTag(assetId, tag.name);
      if (ai.type === 'video') { const response = await assetService.getMetadata(assetId); onMetadataChange(response.metadata); }
      onTagsChange(repositoryTags.filter((item) => item.id !== tag.id));
      setMessage({ type: 'success', text: `Removed repository tag “${tag.name}”.` });
    } catch (error) { setMessage({ type: 'error', text: getApiError(error, 'The repository tag could not be removed.') }); }
    finally { setBusy(''); }
  };

  const generateTags = async () => {
    if ((Object.keys(ai).length || textAnalysis || metadata?.pdf) && !await confirm({
      title: audioAsset ? 'Run audio analysis again?' : 'Regenerate AI tags?',
      description: audioAsset ? 'New analysis replaces the previous transcript and sound suggestions. Repository tags are kept.'
        : governanceEnabled || textAsset || pdfAsset ? 'You can review and accept the new suggestions individually. Existing repository tags stay available.'
          : 'New results may replace existing AI results, including manually edited AI tags.',
      confirmLabel: audioAsset ? 'Run analysis' : 'Regenerate tags', danger: false,
    })) return;
    setBusy('generate'); setMessage({ type: '', text: '' });
    try {
      const result = await assetService.generateAiTags(assetId, false, audioAsset ? audioMode : undefined);
      if (result?.status === 'queue-failed') { setMessage({ type: 'error', text: result.message }); return; }
      if (governanceEnabled || textAsset || audioAsset || pdfAsset || psdAsset || /\.(glb|tga)$/i.test(assetFilename || '')) await onRefreshAsset?.();
      setMessage({ type: 'success', text: governanceEnabled || textAsset || pdfAsset ? 'Suggestions requested. They will appear here when ready.' : 'AI tagging queued. Use Refresh results after processing finishes.' });
    } catch (error) { setMessage({ type: 'error', text: getApiError(error, 'AI tagging could not be queued.') }); }
    finally { setBusy(''); }
  };

  const refreshResults = async () => {
    setBusy('refresh'); setMessage({ type: '', text: '' });
    try {
      const response = await assetService.getMetadata(assetId);
      onMetadataChange(response.metadata);
      await onRefreshAsset?.();
      setMessage({ type: 'success', text: governanceEnabled ? 'Suggestions refreshed.' : 'The latest AI results have been loaded.' });
    } catch (error) { setMessage({ type: 'error', text: getApiError(error, 'AI results could not be refreshed.') }); }
    finally { setBusy(''); }
  };

  return (
    <section id="asset-ai-results" aria-labelledby="asset-ai-results-heading" tabIndex={-1} className="panel p-5" onFocus={event => { if (event.target === event.currentTarget && aiCollapsed) toggleAi(); }}>
      <div className={`section-title flex-wrap ${aiCollapsed ? 'border-b-0 pb-0' : ''}`}><Sparkles size={16} className="text-aether-primary" /> <h2 id="asset-ai-results-heading">{noAi ? 'Tagging' : 'AI enrichment'}</h2><span className="ml-auto"><CollapseToggle collapsed={aiCollapsed} onToggle={toggleAi} label={noAi ? 'tagging' : 'AI enrichment'} controls="asset-ai-body" /></span>{!aiCollapsed && !noAi && !videoAsset && <div className="flex w-full flex-wrap gap-2">{canSeeSuggestions && <button className="secondary-button h-9 text-xs" onClick={refreshResults} disabled={locked || Boolean(busy) || Boolean(editingTag)}><RefreshCw size={13} />Refresh results</button>}{canEdit && !psdUnavailable && (visualAssetType || textAsset) && ai.type !== 'video' && !/\.(mp4|webm|mov)$/i.test(assetFilename || '') && <button className="secondary-button h-9 text-xs" onClick={generateTags} disabled={Boolean(busy) || Boolean(editingTag) || aiProcessing}>{busy === 'generate' ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />}Regenerate tags</button>}</div>}</div>
      <div id="asset-ai-body" hidden={aiCollapsed}>
      {message.text && <div role={message.type === "error" ? "alert" : "status"} className={`mt-4 rounded border px-3 py-2 text-xs ${message.type === 'error' ? 'border-red-400/20 bg-red-400/10 text-red-200' : 'border-emerald-400/20 bg-emerald-400/10 text-emerald-200'}`}>{message.text}</div>}
      <div className="mt-5 space-y-5">
        {videoAsset && canSeeSuggestions && <VideoSuggestions key={sourceFilename} assetId={assetId} sourceFilename={sourceFilename} metadata={metadata} active={active} canEdit={canEdit && !busy && !editingTag && !newTag.trim()} editHint={videoEditHint} onMetadataChange={onMetadataChange} onTagsChange={onTagsChange} />}
        {canEdit && audioAsset && <div className="flex flex-wrap items-end gap-2">
          <AudioContentSelect value={audioMode} onChange={setAudioMode} disabled={locked || Boolean(busy)} />
          <button type="button" className="secondary-button" disabled={locked || Boolean(busy) || Boolean(editingTag) || aiProcessing} onClick={generateTags}>Run audio analysis</button>
        </div>}
        {fontAsset && <p className="text-sm text-zinc-400">AI suggestions are not available for fonts. Add repository tags to describe how this font is used.</p>}
        {blendAsset && <p className="text-sm text-zinc-400">AI suggestions are not available for Blender files. Add repository tags to describe this model, or upload a GLB export for AI tagging.</p>}
        {psdUnavailable && <p className="text-sm text-zinc-400">{psdUnavailable}</p>}
        {aiProcessing && !noAi && <p role="status" className="text-sm text-zinc-400">Generating AI results…</p>}
        {/* Suggestions are reviewed only by those who may change the asset; others learn where accepted tags go instead of seeing an empty section. */}
        {!canSeeSuggestions && !noAi && <p className="text-sm text-zinc-400">AI tag suggestions are reviewed by the uploader or a workspace owner. Tags they accept appear under Repository tags.</p>}
        {!aiProcessing && sheetAnalysisMessages[sheetStatus] && <p className="text-sm text-zinc-300">{sheetAnalysisMessages[sheetStatus]}</p>}
        {!aiProcessing && textAnalysisMessages[textAnalysis?.status] && <p className="text-sm text-zinc-300">{textAnalysisMessages[textAnalysis.status]}</p>}
        {!aiProcessing && textAnalysis?.status === 'completed' && textAnalysis.sampled && <p className="text-sm text-zinc-400">Analysis used a sample of the file.</p>}
        {editingTranscript !== null ? <div>
          <h3 className="mb-2 text-sm font-medium text-zinc-300">Audio transcript</h3>
          <textarea className="input min-h-40 w-full resize-y py-2 text-sm leading-6" aria-label="Edit audio transcript" value={editingTranscript} maxLength={100000} disabled={busy === 'transcript'} onChange={event => setEditingTranscript(event.target.value)} />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="secondary-button h-8 px-3 text-xs" disabled={busy === 'transcript'} onClick={() => setEditingTranscript(null)}>Cancel</button>
            <button type="button" className="primary-button h-8 px-3 text-xs" disabled={busy === 'transcript' || editingTranscript === transcript} onClick={saveTranscript}>{busy === 'transcript' ? 'Saving…' : 'Save transcript'}</button>
          </div>
        </div> : transcript && <AiText label="Audio transcript" value={transcript} canDownload={canDownload} reader
          action={canEdit && audioAsset && <button type="button" className="inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs text-violet-300 hover:bg-violet-400/10 disabled:opacity-40" disabled={Boolean(busy) || Boolean(editingTag)} onClick={() => setEditingTranscript(transcript)}><Edit3 size={12} aria-hidden="true" />Edit</button>} />}
        {summary && <AiText label="Summary" value={summary} />}
        {audioAsset && !aiProcessing && audioReasons[audio.transcriptionStatus] && <p className="text-sm text-zinc-400">{audio.transcriptionReason || audioReasons[audio.transcriptionStatus]}</p>}
        {audio.audioClassificationStatus === 'failed' && <p className="text-sm text-amber-200">Sound classification failed. You can run audio analysis again.</p>}
        {currentResult?.visualStatus === 'skipped_technical_texture' && <p className="text-sm text-zinc-400">Semantic tagging was skipped for this technical texture.</p>}
        {!sheetStatus && currentResult?.visualStatus === 'failed' && <p className="text-sm text-amber-200">Visual AI suggestions are unavailable for this file.</p>}
        {currentResult?.pdf?.status === 'failed' && <p className="text-sm text-amber-200">PDF analysis could not finish. You can request suggestions again.</p>}
        {modelStats && <div><h3 className="mb-2 font-mono text-xs uppercase tracking-wider text-zinc-400">3D Metadata</h3><dl className="grid grid-cols-2 gap-3"><ModelStat label="Vertex Count" value={modelStats.vertexCount} /><ModelStat label="Face Count" value={modelStats.faceCount} /></dl></div>}
        {canSeeSuggestions && currentResult && (!textAnalysis || textAnalysis.status === 'completed') && (!sheetStatus || sheetStatus === 'completed') && (
          <div aria-label="AI tag suggestions">
            <h3 className="text-sm font-medium text-zinc-200">AI tag suggestions</h3>
            {pendingTags.length > 0 && <p role="status" className="mt-1 text-xs text-zinc-400">{pendingTags.length} to review</p>}
            {currentResult.pdf && pendingTags.length > 0 && <p className="mt-1 text-xs text-zinc-400">Each suggestion shows its source: sampled page images or keywords from extracted text.</p>}
            {currentResult.audio && pendingTags.length > 0 && <p className="mt-1 text-xs text-zinc-400">Each suggestion shows its source: a detected sound or a keyword from the transcript.</p>}
            {canEdit && pendingTags.length > 1 && <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="secondary-button h-8 px-2.5 text-xs" disabled={Boolean(busy) || Boolean(editingTag)} onClick={() => reviewAll(true)}>{busy === 'bulk' ? <LoaderCircle size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}Accept all ({pendingTags.length})</button>
              <button type="button" className="secondary-button h-8 px-2.5 text-xs" disabled={Boolean(busy) || Boolean(editingTag)} onClick={() => reviewAll(false)}><X size={13} />Reject all</button>
            </div>}
            <div className="mt-2" />
            {pendingTags.length ? <ExpandableList items={pendingTags} label="suggestions" renderItem={tag => {
              const operation = `pending:${tag}`;
              const isEditing = canEdit && editingTag === operation;
              const disabled = Boolean(busy || editingTag);
              return <div key={tag} className="flex min-h-9 items-center gap-2 rounded border border-white/[0.06] bg-black/15 px-2.5 py-1.5">
                {isEditing ? <>
                  <input className="input h-7 min-w-0 flex-1 text-xs" disabled={Boolean(busy)} value={editValue} maxLength={80} onChange={event => setEditValue(event.target.value)}
                    onKeyDown={editKeys(() => saveAndAccept(tag, editValue), () => setEditingTag(null))} autoFocus aria-label={`Edit ${tag}`} />
                  <button type="button" className="tag-action text-emerald-300" disabled={!editValue.trim() || Boolean(busy)} onClick={() => saveAndAccept(tag, editValue)} aria-label="Save and accept tag" title="Save and accept as a repository tag (Enter)"><Check size={13} /></button>
                  <button type="button" className="tag-action" disabled={Boolean(busy)} onClick={() => setEditingTag(null)} aria-label="Cancel tag edit"><X size={13} /></button>
                </> : <>
                  <span className="min-w-0 flex-1 break-words text-sm text-zinc-300 [overflow-wrap:anywhere]">{tag}{pendingAiResult?.savedAs?.[tag] && <span className="mt-0.5 block text-[11px] text-zinc-500" title="The workspace vocabulary lists this as another name for the concept">Saved as “{pendingAiResult.savedAs[tag]}”</span>}{currentResult.pdf && <SuggestionSource source={pdfSources[tag]} />}{currentResult.audio && <span className="mt-1 flex"><span className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">{(currentResult.audio.keywords || []).includes(tag) ? 'Transcript keyword' : 'Sound'}</span></span>}</span>
                  {canEdit && <>
                    <button type="button" className="tag-action" disabled={disabled} onClick={() => accept(tag, pendingAiResult.createdAt)} aria-label={`Accept ${tag} as repository tag`} title="Accept tag">
                      {busy === `accept-${tag}` ? <LoaderCircle size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                    </button>
                    <button type="button" className="tag-action" disabled={disabled} onClick={() => { setEditingTag(operation); setEditValue(tag); }} aria-label={`Edit ${tag}`}><Edit3 size={13} /></button>
                    <button type="button" className="tag-action hover:text-red-300" disabled={disabled} onClick={async () => {
                      updatePendingSuggestion(tag, null);
                    }} aria-label={`Remove ${tag}`}><X size={13} /></button>
                  </>}
                </>}
              </div>;
            }} /> : <p className="text-sm text-zinc-400">{currentResult.tags?.length ? 'All suggestions reviewed. Accepted ones are listed under Repository tags.' : 'No AI tag suggestions to review.'}</p>}
          </div>
        )}
        {canSeeSuggestions && pendingAiResult?.stale && <p className="text-sm text-zinc-400">These suggestions are outdated. Regenerate tags to get current suggestions.</p>}
        {canSeeSuggestions && collections.map(([key, label, Icon]) => <div key={key}><p className="mb-2 flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-zinc-400"><Icon size={13} />{label}</p><ExpandableList items={ai[key]} label="tags" renderItem={(value, index) => {
          const operation = `${key}-${index}`;
          const isEditing = editingTag === operation;
          const accepted = repositoryTags.some((tag) => tag.name?.toLowerCase() === value.toLowerCase());
          return <div key={`${value}-${index}`} className="flex min-h-9 items-center gap-2 rounded border border-white/[0.06] bg-black/15 px-2.5 py-1.5">{isEditing ? <input className="input h-7 min-w-0 flex-1 text-xs" disabled={Boolean(busy)} value={editValue} onChange={(event) => setEditValue(event.target.value)}
                onKeyDown={editKeys(() => { if (editValue.trim() && !busy) updateCollection(key, ai[key].map((item, itemIndex) => itemIndex === index ? editValue.trim() : item), operation); }, cancelTagEdit)} autoFocus aria-label={`Edit ${value}`} /> : <span className="min-w-0 flex-1 break-words text-sm text-zinc-300 [overflow-wrap:anywhere]">{value}</span>}{canEdit && (isEditing ? <><button className="tag-action text-emerald-300" disabled={!editValue.trim() || busy} onClick={() => updateCollection(key, ai[key].map((item, itemIndex) => itemIndex === index ? editValue.trim() : item), operation)} aria-label="Save tag"><Check size={13} /></button><button className="tag-action" disabled={Boolean(busy)} onClick={cancelTagEdit} aria-label="Cancel tag edit"><X size={13} /></button></> : <><button className={`tag-action ${accepted ? 'text-emerald-300' : ''}`} disabled={accepted || Boolean(busy) || Boolean(editingTag)} onClick={() => accept(value)} aria-label={`Accept ${value} as repository tag`} title="Accept tag">{busy === `accept-${value}` ? <LoaderCircle size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}</button><button className="tag-action" disabled={Boolean(busy) || Boolean(editingTag)} onClick={() => { setEditingTag(operation); setEditValue(value); }} aria-label={`Edit ${value}`}><Edit3 size={13} /></button><button className="tag-action hover:text-red-300" disabled={Boolean(busy) || Boolean(editingTag)} onClick={() => updateCollection(key, ai[key].filter((_, itemIndex) => itemIndex !== index), operation)} aria-label={`Remove ${value}`}><X size={13} /></button></>)}</div>;
        }} /></div>)}
        {visualAssetType && ai.clip?.status === 'completed' && !ai.imageTags?.length && !ai.semanticTags?.length && <p className="text-sm text-zinc-400">AI found no suitable visual tags. You can add repository tags manually.</p>}
        {visualAssetType && ai.clip?.status === 'failed' && <p className="text-sm text-zinc-400">AI visual tagging is unavailable for this asset. You can add repository tags manually.</p>}
        {!noAi && !psdUnavailable && !sheetStatus && !aiProcessing && !currentResult && !textAnalysis && !collections.length && !summary && !transcript && !modelStats && !ai.clip?.status && !metadata?.pdf && ai.type !== 'video' && !/\.(mp4|webm|mov)$/i.test(assetFilename || '') && <p className="rounded border border-dashed border-white/10 p-4 text-sm leading-6 text-zinc-400">No AI results are available yet. Refresh to check for results.</p>}
        <div className="border-t border-white/[0.06] pt-4"><p className="mb-2 font-mono text-xs uppercase tracking-wider text-zinc-400">Repository tags</p><ExpandableList items={repositoryTags} label="tags" className="flex flex-wrap gap-2" renderItem={(tag) => <span key={tag.id || tag.name} className="tag-chip inline-flex items-center gap-1.5">{tag.name}{canEdit && <button className="tag-action hover:text-red-300" disabled={Boolean(busy) || Boolean(editingTag)} onClick={() => removeRepositoryTag(tag)} aria-label={`Remove repository tag ${tag.name}`}><X size={11} /></button>}</span>} />{!repositoryTags.length && !canEdit && <p className="text-sm text-zinc-500">No repository tags yet.</p>}{canEdit && <form className="mt-3 flex gap-2" onSubmit={addRepositoryTag}><input className="input h-9 min-w-0 flex-1" disabled={Boolean(busy) || Boolean(editingTag)} value={newTag} onChange={(event) => setNewTag(event.target.value)} maxLength={80} placeholder="Add repository tag" aria-label="New repository tag" /><button className="secondary-button h-9" disabled={!newTag.trim() || Boolean(busy) || Boolean(editingTag)}><Plus size={14} /> Add</button></form>}</div>
        {SHOW_VISUAL_VOCABULARY && visualAssetType && <VisualVocabulary assetId={assetId} assetType={visualAssetType} repositoryTags={repositoryTags} canEdit={canManageVocabulary && !busy && !editingTag && !newTag.trim()} />}
      </div>
      </div>{confirmation}
    </section>
  );
}

// Visual and text sources come from different models, so their scores are not combined or compared.
function SuggestionSource({ source }) {
  if (!source) return null;
  const labels = [source.visual && `Page image · p. ${pageRanges(source.visual.pages)}`, source.text && 'Text keyword'].filter(Boolean);
  return <span className="mt-1 flex flex-wrap gap-1">{labels.map(label => <span key={label} className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">{label}</span>)}</span>;
}

function AiText({ label, value, reader = false, canDownload = false, action = null }) {
  return <div><div className="mb-2 flex items-center justify-between gap-2"><h3 className="text-sm font-medium text-zinc-300">{label}</h3>{action}</div><ExpandableText value={value} label={label} reader={reader} canDownload={canDownload} className="rounded border border-white/[0.06] bg-black/20 p-4" /></div>;
}

function ModelStat({ label, value }) {
  const available = value !== null && value !== undefined && Number.isFinite(Number(value));
  return <div className="rounded border border-white/[0.06] bg-black/20 p-3"><dt className="font-mono text-xs uppercase tracking-wider text-zinc-400">{label}</dt><dd className="mt-1 font-mono text-sm text-zinc-200">{available ? Number(value).toLocaleString() : 'Unavailable'}</dd></div>;
}
