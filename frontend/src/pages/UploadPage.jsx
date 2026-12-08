import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FileUp, Plus, RefreshCw, UploadCloud, X } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import useConfirmation from '../hooks/useConfirmation';
import useBatchUpload from '../hooks/useBatchUpload';
import useFolders from '../hooks/useFolders';
import FolderSelect from '../components/folders/FolderSelect';
import { MAX_FOLDER_DEPTH, UNFILED, pathLabel } from '../utils/folders';
import { folderService } from '../services/folderService';
import { hasFolderPaths, structurePlan } from '../utils/folderStructure';
import useUploadNames from '../hooks/useUploadNames';
import UploadNameNote from '../components/assets/UploadNameNote';
import { affixProblem } from '../utils/uploadNaming';
import { useUnsavedChanges } from '../context/UnsavedChangesContext';
import PageHeader from '../components/common/PageHeader';
import ModelPackageEditor from '../components/assets/ModelPackageEditor';
import AssetFormatOptions, { AudioContentSelect, TextureUsageSelect, acceptedAssetExtensions as acceptedExtensions, isAudioFilename } from '../components/assets/AssetFormatOptions';
import BatchUploadList from '../components/assets/BatchUploadList';
import SpriteSheetFields from '../components/assets/SpriteSheetFields';
import LocalGlbPreview from '../components/assets/LocalGlbPreview';
import UploadGuide from '../components/assets/UploadGuide';
import { getApiError } from '../services/api';
import { uploadWithMetadata } from '../services/uploadAsset';
import { formatBytes } from '../utils/formatters';
import { buildMetadata, emptyStandard, validateCustomFields } from '../utils/metadataFields';
import { CustomFieldRows, StandardFieldInputs } from '../components/metadata/MetadataFieldInputs';
import { FONT_MAX_BYTES, isFontFilename } from '../utils/fontAssets';
import { isPngFilename, spriteDraft, spriteInput } from '../utils/spriteSheet';
import { assetTypeOptions } from '../utils/textAssets';
import { classifySelection, droppedEntries, filesFromEntries, pairModelCompanions } from '../utils/uploadQueue';

const FORMAT_GROUPS = assetTypeOptions.filter(([id]) => id);
const ZONE_TYPES = ['Images', 'Audio', 'Video', '3D', 'Fonts', 'Documents', 'Data', 'Scripts'];
const AUDIO_LABELS = { auto: 'Auto', speech: 'Speech / Mixed', music: 'Music / Sound effects' };
const TEXTURE_LABELS = { unspecified: 'Unspecified', color: 'Color', normal: 'Normal', roughness: 'Roughness', metallic: 'Metallic', mask: 'Mask' };
const extensionOf = (name) => name.split('.').pop()?.toLowerCase();
const isTga = (name) => /\.tga$/i.test(name);
const isFileDrag = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const spriteFromSuggestion = (suggestion) => ({ ...spriteDraft(), frameWidth: String(suggestion.frameWidth), frameHeight: String(suggestion.frameHeight), startFrame: '1', frameCount: String(suggestion.frameCount) });
const isModelFile = (name) => /\.(obj|fbx)$/i.test(name);
// A list row waits instead of uploading while its sprite sheet grid is incomplete or its model package is unchecked.
const needsSetup = (item) => (Boolean(item.settings?.sprite?.enabled) && !spriteInput(item.settings.sprite.value))
  || (isModelFile(item.file.name) && !item.settings?.model?.canUpload);

export default function UploadPage() {
  const [file, setFile] = useState(null);
  const [audioContentMode, setAudioContentMode] = useState('auto');
  const [textureUsage, setTextureUsage] = useState('unspecified');
  const [spriteEnabled, setSpriteEnabled] = useState(false);
  const [sprite, setSprite] = useState(() => spriteDraft());
  const grid = spriteEnabled ? spriteInput(sprite) : null;
  const [modelBundle, setModelBundle] = useState(null);
  const [initialCompanions, setInitialCompanions] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState({ loading: false, error: '' });
  const [fileError, setFileError] = useState('');
  const [metadata, setMetadata] = useState(emptyStandard);
  const [customFields, setCustomFields] = useState([]);
  const inputRef = useRef(null);
  const pickMode = useRef('replace');
  const dropRef = useRef(null);
  const navigate = useNavigate();
  const { confirm, confirmation } = useConfirmation();
  const batch = useBatchUpload();
  const location = useLocation();
  const folders = useFolders();
  // Uploading from inside a library folder (?folder=) files the new assets there by default.
  const [folderTarget, setFolderTarget] = useState(() => {
    const value = new URLSearchParams(location.search).get('folder');
    return value && (value === UNFILED || Number(value) > 0) ? value : UNFILED;
  });
  const folderOption = folderTarget === UNFILED ? {} : { folderId: folderTarget };
  // A dropped folder can be recreated inside the chosen folder; each row then gets the folder for its own path.
  const [keepStructure, setKeepStructure] = useState(true);
  // A shared prefix or suffix marks every file of this upload, for example a level (LV1_) or a variant (_snow).
  const [namePrefix, setNamePrefix] = useState('');
  const [nameSuffix, setNameSuffix] = useState('');
  const namingProblem = affixProblem(namePrefix.trim()) || affixProblem(nameSuffix.trim());
  const [preparingFolders, setPreparingFolders] = useState(false);
  const rowFolders = useRef(new Map());
  const baseFolderId = folderTarget === UNFILED ? null : Number(folderTarget);
  const baseWhere = baseFolderId ? `in ${pathLabel(folders.pathOf(baseFolderId))}` : 'at the top level';
  const batchMode = batch.items.length > 0;
  const count = (value) => batch.items.filter(item => item.status === value).length;
  const uploadable = batch.items.filter(item => item.status === 'ready' && !needsSetup(item));
  const retryable = batch.items.filter(item => item.status === 'failed' && !needsSetup(item));
  const readyCount = uploadable.length;
  const failedCount = count('failed');
  const doneCount = count('done');
  const skippedCount = count('skipped');
  const setupCount = batch.items.filter(item => ['ready', 'failed'].includes(item.status) && needsSetup(item)).length;
  const pendingCount = count('ready') + failedCount + count('waiting') + count('uploading');
  const busy = status.loading || batch.running || preparingFolders;
  const showStructure = batchMode && hasFolderPaths(batch.items);
  const structure = showStructure && keepStructure ? structurePlan(batch.items.filter(item => ['ready', 'failed'].includes(item.status)), folders, baseFolderId) : null;
  const structureSummary = !structure ? '' : structure.newCount
    ? `Creates ${plural(structure.newCount, 'new folder')} ${baseWhere}${structure.existingCount ? ` · ${structure.existingCount} already ${structure.existingCount === 1 ? 'exists' : 'exist'}` : ''}.`
    : structure.existingCount ? `Files go into ${plural(structure.existingCount, 'existing folder')} ${baseWhere}.` : '';
  const draftFields = Object.values(metadata).some(value => value.trim()) || customFields.some(row => row.key.trim() || row.value.trim());
  const markClean = useUnsavedChanges(batchMode ? pendingCount > 0 : Boolean(file || draftFields), "Upload draft", busy);
  // The display name each file will get, checked for names already used in its destination folder.
  const nameRows = batchMode ? batch.items.filter(item => ['ready', 'failed'].includes(item.status)) : file ? [{ id: 'single', file, path: file.name }] : [];
  const uploadNames = useUploadNames(nameRows, { prefix: namePrefix.trim(), suffix: nameSuffix.trim(), tree: folders, baseFolderId, keepStructure: showStructure && keepStructure });
  const namingOptions = id => {
    const entry = uploadNames.names.get(id);
    return { ...(entry?.changed && { displayName: entry.name }), ...(namePrefix.trim() && { namePrefix: namePrefix.trim() }), ...(nameSuffix.trim() && { nameSuffix: nameSuffix.trim() }) };
  };
  const isModel = file && /\.(obj|fbx)$/i.test(file.name);
  const setupMessage = `Finish the settings for ${plural(setupCount, 'file')} to upload ${setupCount === 1 ? 'it' : 'them'}.`;
  const blockedReason = namingProblem ? namingProblem : batchMode
    ? (!readyCount && !failedCount && !doneCount ? (setupCount ? setupMessage : 'None of these files can be uploaded. Remove them or add other files.') : '')
    : !file ? 'Choose a file to upload.' : isModel && !modelBundle?.canUpload ? 'Finish the model package above to continue.' : spriteEnabled && !grid ? 'Fix the sprite sheet grid to continue.' : '';
  const actionNote = blockedReason || (batchMode && setupCount ? setupMessage : '');
  const activeGroup = batchMode ? 'batch' : file ? FORMAT_GROUPS.find(([, , extensions]) => extensions.includes(extensionOf(file.name)))?.[0] : null;
  const batchNames = batch.items.filter(item => ['ready', 'failed'].includes(item.status)).map(item => item.file.name);
  const batchHasAudio = batchNames.some(isAudioFilename);
  const batchHasTga = batchNames.some(isTga);
  const batchTotal = batch.items.length - skippedCount;
  const guideStatus = batch.running ? { tone: 'busy', message: `Uploading ${Math.min(doneCount + failedCount + 1, batchTotal)} of ${batchTotal}. Keep this page open until it finishes.` }
    : batchMode ? (failedCount ? { tone: 'warning', message: `${plural(failedCount, 'file')} failed. Retry or remove ${failedCount === 1 ? 'it' : 'them'}.` }
      : readyCount ? { tone: 'ready', message: `Ready to upload ${plural(readyCount, 'asset')}.${setupCount ? ` ${plural(setupCount, 'file')} still ${setupCount === 1 ? 'needs' : 'need'} settings.` : ''}` }
        : setupCount ? { tone: 'warning', message: setupMessage }
          : doneCount ? { tone: 'ready', message: `${plural(doneCount, 'asset')} uploaded. AI analysis continues in the background.` }
            : { tone: 'warning', message: blockedReason })
      : status.loading ? { tone: 'busy', message: 'Uploading. Keep this page open until it finishes.' } : !file ? { tone: 'idle', message: 'Choose a supported file to start.' } : blockedReason ? { tone: 'warning', message: blockedReason } : { tone: 'ready', message: 'Ready to upload.' };

  const selectFile = async (candidate, companions = []) => {
    if (status.loading || !candidate) return;
    if (file && modelBundle?.attachments?.length && !await confirm({ title: "Replace selected model?", description: "Selected companion files and material bindings will be reset. Organization fields will be kept.", confirmLabel: "Replace selection" })) return;
    setStatus({ loading: false, error: '' });
    setFileError('');
    if (isFontFilename(candidate.name) && candidate.size > FONT_MAX_BYTES) {
      setFileError('Font files must be 20 MiB or smaller. Your previous selection has been kept.'); return;
    }
    if (candidate.size > (/\.(mp4|webm|mov)$/i.test(candidate.name) ? 100 : 50) * 1024 * 1024) { setFileError('Video files allow up to 100 MiB; other main files allow 50 MiB. Your previous selection has been kept.'); return; }
    const extension = extensionOf(candidate.name);
    if (!acceptedExtensions.includes(extension)) {
      setFileError(`.${extension || 'unknown'} files are not supported. Supported types: ${FORMAT_GROUPS.map(([, label]) => label).join(', ')}.`);
      return;
    }
    setFile(candidate);
    setAudioContentMode('auto');
    setTextureUsage('unspecified');
    setSpriteEnabled(false); setSprite(spriteDraft());
    setModelBundle(null);
    setInitialCompanions(companions.map(companion => ({ id: crypto.randomUUID(), path: companion.name, kind: companion.name.toLowerCase().endsWith('.mtl') ? 'material' : 'texture', file: companion })));
    setProgress(0);
  };

  const removeFile = async () => {
    if (modelBundle?.attachments?.length && !await confirm({ title: "Remove selected model?", description: "Selected companion files and material bindings will also be cleared.", confirmLabel: "Remove selection" })) return;
    setFile(null); setModelBundle(null); setInitialCompanions([]); setFileError('');
  };

  // Files that arrive together are paired first, so an OBJ takes its MTL and textures as one model package.
  const addToList = async (files, settingsFor) => {
    const { files: rest, companions } = await pairModelCompanions(files);
    batch.add(rest, (candidate) => (companions.has(candidate) ? { model: { attachments: companions.get(candidate) } } : settingsFor?.(candidate)));
  };

  const startList = (files, settingsFor) => {
    setFile(null); setModelBundle(null); setInitialCompanions([]); setFileError('');
    setAudioContentMode('auto'); setTextureUsage('unspecified');
    setSpriteEnabled(false); setSprite(spriteDraft());
    setStatus({ loading: false, error: '' });
    addToList(files, settingsFor);
  };

  // 'add' keeps the selected file and turns the selection into a list; 'replace' swaps it. One file keeps the
  // detailed single-asset flow, an OBJ/FBX with only its companions stays a model package, anything else is a list.
  const chooseFiles = async (files, mode = 'replace') => {
    if (busy || !files.length) return;
    if (batchMode) { addToList(files); return; }
    if (mode === 'add' && file && !isModel) {
      const current = file;
      // The selected file keeps the settings already chosen for it.
      const carried = { ...(isAudioFilename(current.name) && { audioContentMode }), ...(isTga(current.name) && { textureUsage }), ...(spriteEnabled && { sprite: { enabled: true, value: sprite } }) };
      startList([current, ...files], candidate => (candidate === current ? carried : undefined));
      return;
    }
    const selection = classifySelection(files);
    if (selection.mode === 'single' || selection.mode === 'package') { selectFile(selection.main, selection.companions); return; }
    if (selection.mode !== 'batch') return;
    if (file && modelBundle?.attachments?.length && !await confirm({ title: "Replace selected model?", description: "Selected companion files and material bindings will be reset. Organization fields will be kept.", confirmLabel: "Replace selection" })) return;
    startList(selection.files);
  };

  const upload = async () => {
    if (status.loading || blockedReason) return;
    // Check custom fields before sending the file, so a naming problem doesn't leave a half-described upload.
    const fieldProblem = validateCustomFields(customFields);
    if (fieldProblem) { setStatus({ loading: false, error: fieldProblem }); return; }
    setStatus({ loading: true, error: '' });
    try {
      const response = await uploadWithMetadata(file,
        { ...modelBundle, audioContentMode, textureUsage, ...folderOption, ...namingOptions('single'), ...(isPngFilename(file.name) && { spriteSheet: grid }) },
        buildMetadata({ standard: metadata, custom: customFields }),
        (event) => { if (event.total) setProgress(Math.round((event.loaded * 100) / event.total)); });
      markClean();
      navigate(`/assets/${response.asset.id}`, { state: { uploaded: true, processing: response.processing } });
    } catch (error) {
      setStatus({ loading: false, error: getApiError(error, 'The asset could not be uploaded.') });
    }
  };
  const isModel = file && /\.(obj|fbx)$/i.test(file.name);

  // A list file uses its own settings, falling back to the list defaults.
  const optionsFor = (item) => {
    const settings = item.settings || {};
    const model = isModelFile(item.file.name) ? { attachments: settings.model?.attachments || [], bindings: settings.model?.bindings || {}, geometryOnly: Boolean(settings.model?.geometryOnly) } : {};
    return { ...model, ...namingOptions(item.id), ...(rowFolders.current.has(item.id) ? { folderId: rowFolders.current.get(item.id) } : folderOption), audioContentMode: settings.audioContentMode ?? audioContentMode, textureUsage: settings.textureUsage ?? textureUsage,
      ...(isPngFilename(item.file.name) && { spriteSheet: settings.sprite?.enabled ? spriteInput(settings.sprite.value) : null }) };
  };

  const uploadBatch = async (targets) => {
    if (busy || !targets.length) return;
    const fieldProblem = validateCustomFields(customFields);
    if (fieldProblem) { setStatus({ loading: false, error: fieldProblem }); return; }
    setStatus({ loading: false, error: '' });
    // Create or reuse the dropped folders first; if that fails nothing is uploaded, so no file lands in the wrong place.
    rowFolders.current = new Map();
    const plan = showStructure && keepStructure ? structurePlan(targets, folders, baseFolderId) : null;
    if (plan?.paths.length) {
      setPreparingFolders(true);
      try {
        const ensured = await folderService.ensurePaths(baseFolderId, plan.paths);
        const byKey = new Map(plan.keys.map((key, index) => [key, ensured.paths[index]?.folderId]));
        targets.forEach(item => { const id = byKey.get(plan.rowKeys.get(item.id)); if (id) rowFolders.current.set(item.id, id); });
        folders.refresh();
      } catch (error) {
        setStatus({ loading: false, error: `Nothing was uploaded because the folders could not be created. ${getApiError(error, 'Try again.')}` });
        return;
      } finally {
        setPreparingFolders(false);
      }
    }
    const othersWaiting = batch.items.some(item => !targets.includes(item) && ['ready', 'failed'].includes(item.status));
    const alreadyUploaded = doneCount;
    const result = await batch.run(targets, optionsFor, buildMetadata({ standard: metadata, custom: customFields }));
    // Like a single upload opening its asset, a list that finished cleanly with nothing left opens the library.
    if (result?.uploaded && !result.failed && !result.stopped && !othersWaiting) {
      markClean();
      // Images get naming suggestions after analysis; the library offers to review them together.
      const reviewIds = (result.assets || []).filter(asset => /\.(png|jpe?g|gif|tga)$/i.test(asset.name)).map(asset => asset.id);
      navigate(folderTarget === UNFILED ? '/assets' : `/assets?folder=${folderTarget}`, { state: { uploadedCount: alreadyUploaded + result.uploaded, reviewIds } });
    }
  };

  const clearBatch = async () => {
    if (pendingCount && !await confirm({ title: "Clear the list?", description: "Files that have not been uploaded are removed from the list. Uploaded assets stay in the library.", confirmLabel: "Clear list" })) return;
    batch.clear();
  };

  // ModelPackageEditor checks the model again whenever onChange changes, so each row keeps one stable handler.
  const modelHandlers = useRef(new Map());
  const modelChange = (id) => {
    if (!modelHandlers.current.has(id)) modelHandlers.current.set(id, (bundle) => batch.updateSettings(id, (settings) => ({ model: { ...settings.model, ...bundle } })));
    return modelHandlers.current.get(id);
  };

  const settingsFor = (item) => {
    const name = item.file.name;
    const settings = item.settings || {};
    const change = (patch) => batch.updateSettings(item.id, patch);
    if (isModelFile(name)) return <ModelPackageEditor key={item.id} file={item.file} initialAttachments={settings.model?.attachments || []} initialBindings={settings.model?.bindings || {}} onChange={modelChange(item.id)} disabled={busy} />;
    if (isPngFilename(name)) {
      const value = settings.sprite?.value || spriteDraft();
      return <SpriteSheetFields enabled={Boolean(settings.sprite?.enabled)} value={value} disabled={busy}
        onEnabled={(enabled) => change({ sprite: { enabled, value } })}
        onChange={(next) => change({ sprite: { enabled: true, value: next } })}
        image={{ key: item.id, name, load: () => Promise.resolve(item.file) }} />;
    }
    if (isAudioFilename(name)) return <AudioContentSelect value={settings.audioContentMode ?? audioContentMode} disabled={busy} onChange={(value) => change({ audioContentMode: value })} />;
    if (isTga(name)) return <TextureUsageSelect value={settings.textureUsage ?? textureUsage} disabled={busy} onChange={(value) => change({ textureUsage: value })} />;
    return null;
  };

  const summaryFor = (item) => {
    const settings = item.settings || {};
    if (isModelFile(item.file.name)) {
      const model = settings.model || {};
      const companions = model.attachments?.length || 0;
      if (!model.canUpload) return { label: companions ? `Needs setup: model package · ${plural(companions, 'companion file')}` : 'Needs setup: model package', tone: 'amber' };
      return { label: model.geometryOnly ? 'Model · geometry only' : `Model package · ${plural(companions, 'companion file')}`, tone: 'violet' };
    }
    if (settings.sprite?.enabled) {
      const input = spriteInput(settings.sprite.value);
      return input ? { label: `Sprite sheet · ${input.frameWidth} × ${input.frameHeight} px · ${plural(input.frameCount, 'frame')}`, tone: 'violet' } : { label: 'Needs setup: sprite sheet grid', tone: 'amber' };
    }
    if (settings.audioContentMode) return { label: `Audio: ${AUDIO_LABELS[settings.audioContentMode] || settings.audioContentMode}`, tone: 'violet' };
    if (settings.textureUsage) return { label: `Texture use: ${TEXTURE_LABELS[settings.textureUsage] || settings.textureUsage}`, tone: 'violet' };
    return null;
  };

  const setUpSprite = (item) => batch.updateSettings(item.id, { sprite: { enabled: true, value: spriteFromSuggestion(item.hint) } });

  const dropFiles = async (event) => {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    // Folder entries must be read while the drop event is still active.
    const entries = droppedEntries(event.dataTransfer);
    chooseFiles(entries ? await filesFromEntries(entries) : Array.from(event.dataTransfer.files || []), 'add');
  };
  dropRef.current = dropFiles;

  // Accept file drops anywhere on the page, so a near miss never makes the browser open the file and leave the app.
  useEffect(() => {
    let depth = 0;
    const onEnter = (event) => { if (!isFileDrag(event)) return; event.preventDefault(); depth += 1; setDragging(true); };
    const onOver = (event) => { if (isFileDrag(event)) event.preventDefault(); };
    const onLeave = (event) => { if (!isFileDrag(event)) return; depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const onDrop = (event) => { if (!isFileDrag(event)) return; depth = 0; dropRef.current?.(event); };
    const reset = () => { depth = 0; setDragging(false); };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', reset);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', reset);
    };
  }, []);

  const openPicker = (mode) => { pickMode.current = mode; inputRef.current?.click(); };
  const pickFiles = (event) => {
    const mode = pickMode.current;
    pickMode.current = 'replace';
    chooseFiles(Array.from(event.target.files || []), mode);
    event.target.value = '';
  };

  return (
    <>
      <PageHeader eyebrow="Asset repository" title="Upload Asset" description="Add one or more supported game assets. AI analysis starts automatically for eligible formats." actions={<Link to="/assets" className="secondary-button"><ArrowLeft size={16} /> Library</Link>} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="panel p-5 sm:p-7">
          <input ref={inputRef} type="file" multiple aria-label="Asset file" className="sr-only" disabled={busy} accept={acceptedExtensions.map((ext) => `.${ext}`).join(',')} onChange={pickFiles} />
          {batchMode ? (
            <div className={`rounded-lg transition ${dragging ? 'ring-1 ring-violet-400/60' : ''}`}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <p className="mr-auto text-sm text-zinc-300">{[plural(batch.items.length, 'file'), readyCount && `${readyCount} ready`, setupCount && `${setupCount} need setup`, doneCount && `${doneCount} uploaded`, failedCount && `${failedCount} failed`, skippedCount && `${skippedCount} skipped`].filter(Boolean).join(' · ')}</p>
                <button type="button" className="secondary-button h-9 px-3" onClick={() => openPicker('add')} disabled={busy}><Plus size={14} /> Add files</button>
                <button type="button" className="icon-action" onClick={clearBatch} disabled={busy} aria-label="Clear the list"><X size={18} /></button>
              </div>
              <BatchUploadList items={batch.items} running={batch.running} onRemove={batch.remove} settingsFor={settingsFor} summaryFor={summaryFor} onSetUpSprite={setUpSprite}
                nameFor={item => uploadNames.names.get(item.id)} onNameChoice={uploadNames.setChoice} />
              <p className="mt-2 text-xs text-zinc-500">{dragging ? 'Drop to add these files.' : 'Drag more files or a folder here to add them.'}</p>
              {batch.stopReason && <div className="mt-3 rounded border border-amber-400/20 bg-amber-400/[0.08] px-4 py-3 text-sm text-amber-200" role="alert">Upload stopped: {batch.stopReason} Files that were not uploaded are still listed.</div>}
            </div>
          ) : !file ? (
            <>
              <button type="button" disabled={status.loading} className={`upload-zone min-h-[220px] w-full py-10 sm:min-h-[260px] ${dragging ? 'upload-zone-active' : ''}`} onClick={() => openPicker('replace')}>
                <span className="grid h-12 w-12 place-items-center rounded-lg border border-violet-400/20 bg-violet-400/10 text-aether-primary"><UploadCloud size={24} /></span>
                <span className="mt-4 font-display text-lg font-semibold text-zinc-100">{dragging ? 'Drop to add these files' : <><span className="hidden sm:inline">Drop assets or a folder here</span><span className="sm:hidden">Choose assets</span></>}</span>
                <span className="mt-2 text-sm text-zinc-400"><span className="hidden sm:inline">or click to browse your files</span><span className="sm:hidden">Tap to browse your files</span></span>
                <span className="mt-5 flex flex-wrap justify-center gap-1.5">{ZONE_TYPES.map((type) => <span key={type} className="rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-zinc-400">{type}</span>)}</span>
                <span className="mt-3 text-xs text-zinc-500">Video up to 100 MiB · Fonts up to 20 MiB · Other files up to 50 MiB</span>
              </button>
              <p className="mt-3 text-center text-sm text-zinc-400"><span className="hidden sm:inline">Hold Ctrl or Shift to select several files, or drag a whole folder here. </span>Each file becomes its own asset.</p>
            </>
          ) : (
            <div className={`rounded-lg border p-4 transition ${dragging ? 'border-violet-400/60 bg-violet-400/[0.05]' : 'border-white/[0.08] bg-zinc-950/60'}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded bg-zinc-900 text-zinc-400"><FileUp size={19} /></span>
                <div className="min-w-0 flex-1 basis-40"><p className="text-sm font-medium text-zinc-100 [overflow-wrap:anywhere]">{file.name}</p><p className="mt-1 font-mono text-xs uppercase text-zinc-400">{formatBytes(file.size)} · {dragging ? (isModel ? 'Drop to replace' : 'Drop to add') : 'Ready'}</p></div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {!isModel && <button type="button" className="secondary-button h-9 px-3" onClick={() => openPicker('add')} disabled={status.loading}><Plus size={14} /> Add files</button>}
                  <button type="button" className="secondary-button h-9 px-3" onClick={() => openPicker('replace')} disabled={status.loading}><RefreshCw size={14} /> Replace</button>
                  <button type="button" className="icon-action" onClick={removeFile} disabled={status.loading} aria-label="Remove selected file"><X size={18} /></button>
                </div>
              </div>
              {status.loading && <div className="mt-4"><div className="mb-2 flex justify-between font-mono text-xs uppercase text-zinc-400"><span>{progress === 100 ? 'Saving files…' : 'Uploading'}</span><span>{progress}%</span></div><div className="h-1.5 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-aether-primary transition-all" style={{ width: `${progress}%` }} /></div></div>}
            </div>
          )}
          {fileError && <div className="mt-3 rounded border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200" role="alert">{fileError}</div>}
          {isModel && <ModelPackageEditor key={`${file.name}-${file.lastModified}-${file.size}`} file={file} initialAttachments={initialCompanions} onChange={setModelBundle} disabled={status.loading} />}
          {file && /\.glb$/i.test(file.name) && <LocalGlbPreview key={file.name + file.lastModified} file={file} disabled={status.loading} />}
          {file && <AssetFormatOptions filename={file.name} file={file} audioContentMode={audioContentMode} setAudioContentMode={setAudioContentMode}
            textureUsage={textureUsage} setTextureUsage={setTextureUsage} disabled={status.loading}
            sprite={{ enabled: spriteEnabled, onEnabled: setSpriteEnabled, value: sprite, onChange: setSprite }} />}
          {batchMode && (batchHasAudio || batchHasTga) && <div className="mt-5 grid gap-4 sm:grid-cols-2">
            {batchHasAudio && <div><AudioContentSelect value={audioContentMode} onChange={setAudioContentMode} disabled={busy} /><p className="mt-1 text-xs text-zinc-500">Default for audio files in this list. Change one file in its Settings.</p></div>}
            {batchHasTga && <div><TextureUsageSelect value={textureUsage} onChange={setTextureUsage} disabled={busy} /><p className="mt-1 text-xs text-zinc-500">Default for TGA files in this list. Change one file in its Settings.</p></div>}
          </div>}
          <div className="mt-6 max-w-md border-t border-white/[0.08] pt-6">
            <FolderSelect id="upload-folder" tree={folders} value={folderTarget} onChange={setFolderTarget} label="Save to folder" unfiledLabel="Unfiled (no folder)" disabled={busy} />
            <p className="mt-1 text-xs text-zinc-500">{batchMode ? (structure ? 'Files from dropped folders go into matching subfolders here.' : 'Every file in this list is filed here.') : 'You can move it later from the asset page.'}</p>
            {showStructure && <div className="mt-3">
              <label className="flex items-start gap-2 text-sm text-zinc-200">
                <input type="checkbox" className="mt-0.5 accent-violet-500" checked={keepStructure} disabled={busy} onChange={event => setKeepStructure(event.target.checked)} />
                <span>Keep folder structure<span className="mt-0.5 block text-xs text-zinc-500">Recreate the dropped folders {baseWhere}. Folders that already exist there are reused.</span></span>
              </label>
              {structureSummary && <p role="status" className="mt-2 text-xs text-violet-200">{structureSummary}</p>}
              {structure?.clipped > 0 && <p className="mt-1 text-xs text-amber-200">{plural(structure.clipped, 'file')} {structure.clipped === 1 ? 'is' : 'are'} deeper than {MAX_FOLDER_DEPTH} folder levels and will go into the deepest folder allowed.</p>}
              {preparingFolders && <p role="status" className="mt-1 text-xs text-zinc-400">Creating folders…</p>}
            </div>}
          </div>
          <div className="mt-6 border-t border-white/[0.08] pt-6">
            <h2 className="font-display text-sm font-semibold text-zinc-100">Display name</h2>
            <p className="mt-1 text-xs text-zinc-400">Optional. {batchMode ? 'Mark every file in this list' : 'Mark this file'} with a shared code, for example a level (LV1_) or a variant (_snow). The original file name is kept.</p>
            <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
              <label className="block"><span className="label">Prefix</span>
                <input className="input mt-2 w-full" value={namePrefix} maxLength={40} placeholder="LV1_" disabled={busy} onChange={event => setNamePrefix(event.target.value)} /></label>
              <label className="block"><span className="label">Suffix</span>
                <input className="input mt-2 w-full" value={nameSuffix} maxLength={40} placeholder="_snow" disabled={busy} onChange={event => setNameSuffix(event.target.value)} /></label>
            </div>
            {namingProblem && <p role="alert" className="mt-2 text-xs text-amber-200">{namingProblem}</p>}
            {batchMode && (namePrefix.trim() || nameSuffix.trim()) && <p className="mt-2 text-xs text-zinc-500">Each file’s new name is shown in the list above.</p>}
            {!batchMode && file && <UploadNameNote original={file.name} entry={uploadNames.names.get('single')} onChoose={choice => uploadNames.setChoice('single', choice)} disabled={busy} />}
          </div>
          <div className="mt-6 border-t border-white/[0.08] pt-6">
            <div className="mb-4"><h2 className="font-display text-sm font-semibold text-zinc-100">Metadata</h2><p className="mt-1 text-xs text-zinc-400">Every field is optional. You can add or change them later on the asset page. They help teammates find this asset before AI processing finishes.</p>{batchMode && <p className="mt-1 text-xs text-violet-200">Applied to every file in this list.</p>}</div>
            <StandardFieldInputs values={metadata} disabled={busy} onChange={setMetadata} />
            <div className="mt-5"><CustomFieldRows rows={customFields} disabled={busy} onChange={setCustomFields} /></div>
          </div>
          {status.error && <div className="mt-5 rounded border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200" role="alert">{status.error}</div>}
          <div className="editor-actions mt-6">
            {actionNote && !busy && <p id="upload-blocked-reason" className="w-full text-xs text-zinc-500 sm:mr-auto sm:w-auto sm:self-center">{actionNote}</p>}
            {batchMode ? <>
              {batch.running
                ? <button type="button" className="secondary-button" onClick={batch.stop} disabled={batch.stopping}>{batch.stopping ? 'Stopping after this file…' : 'Stop after this file'}</button>
                : <Link to="/assets" className="secondary-button">{pendingCount ? 'Cancel' : 'View in Library'}</Link>}
              {!batch.running && retryable.length > 0 && <button type="button" className="secondary-button" onClick={() => uploadBatch(retryable)}><RefreshCw size={15} /> Retry failed ({retryable.length})</button>}
              {batch.running
                ? <button type="button" className="primary-button" disabled>Uploading…<FileUp size={16} /></button>
                : readyCount > 0
                  ? <button type="button" className="primary-button" onClick={() => uploadBatch(uploadable)}>Upload {plural(readyCount, 'asset')}<FileUp size={16} /></button>
                  : !failedCount && !setupCount && doneCount > 0 && <button type="button" className="primary-button" onClick={batch.clear}>Upload more<UploadCloud size={16} /></button>}
            </> : <>
              <Link to="/assets" className="secondary-button">Cancel</Link>
              <button className="primary-button" disabled={Boolean(blockedReason) || status.loading} aria-describedby={blockedReason ? 'upload-blocked-reason' : undefined} onClick={upload}>{status.loading ? progress === 100 ? 'Saving files…' : 'Uploading…' : isModel ? modelBundle?.geometryOnly ? 'Upload geometry package' : 'Upload model package' : 'Upload asset'}<FileUp size={16} /></button>
            </>}
          </div>
        </section>
        <UploadGuide activeGroup={activeGroup} status={guideStatus} />
      </div>
      {confirmation}
    </>
  );
}
