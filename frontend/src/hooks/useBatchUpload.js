import { useEffect, useRef, useState } from 'react';
import { getApiError } from '../services/api';
import { uploadWithMetadata } from '../services/uploadAsset';
import { analyseSpriteSheet, readImagePixels } from '../utils/spriteGrid';
import { isPngFilename } from '../utils/spriteSheet';
import { queueItems, stopsBatch } from '../utils/uploadQueue';

// A merely wide image is often an ordinary banner, so only these grid sources count as a sprite sheet hint.
const HINT_SOURCES = ['filename', 'transparency'];

// A list of separate assets uploaded one at a time. They share the metadata; each file can have its own settings.
export default function useBatchUpload() {
  const [items, setItems] = useState([]);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopReason, setStopReason] = useState('');
  const active = useRef(false);
  const stopRequested = useRef(false);
  const update = (ids, patch) => setItems(current => current.map(item => (ids.includes(item.id) ? { ...item, ...patch } : item)));

  const add = (files, settingsFor) => setItems(current => [...current, ...queueItems(files, current, settingsFor)]);
  const remove = id => setItems(current => current.filter(item => item.id !== id));
  const clear = () => { setItems([]); setStopReason(''); };
  const stop = () => { stopRequested.current = true; setStopping(true); };
  // patch is an object, or a function that receives the row's current settings.
  const updateSettings = (id, patch) => setItems(current => current.map(item => (item.id === id
    ? { ...item, settings: { ...item.settings, ...(typeof patch === 'function' ? patch(item.settings || {}) : patch) } } : item)));

  // Reads one PNG at a time and remembers whether it looks like a sprite sheet (null when it does not).
  const nextHint = items.find(item => item.hint === undefined && item.status !== 'skipped' && isPngFilename(item.file.name));
  const nextHintId = nextHint?.id;
  useEffect(() => {
    if (!nextHint) return undefined;
    let current = true;
    Promise.resolve()
      .then(() => readImagePixels(nextHint.file))
      .then(pixels => analyseSpriteSheet(pixels, nextHint.file.name).suggestion)
      .then(suggestion => (suggestion && HINT_SOURCES.includes(suggestion.source) ? suggestion : null), () => null)
      .then(hint => { if (current) update([nextHint.id], { hint }); });
    return () => { current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextHintId]);

  // Uploads the given rows in order, each with its own options. A failed file is marked and the next one starts,
  // unless the error would fail every remaining file the same way; then the rest go back to Ready.
  // Resolves to how many uploaded and failed, and whether the run stopped early.
  const run = async (targets, optionsFor, metadata) => {
    if (active.current || !targets.length) return null;
    active.current = true;
    const result = { uploaded: 0, failed: 0, stopped: false, assets: [] };
    stopRequested.current = false;
    setRunning(true); setStopping(false); setStopReason('');
    const ids = targets.map(item => item.id);
    update(ids, { status: 'waiting', reason: '', progress: 0 });
    for (let index = 0; index < targets.length; index += 1) {
      const item = targets[index];
      if (stopRequested.current) { update(ids.slice(index), { status: 'ready' }); result.stopped = true; break; }
      update([item.id], { status: 'uploading', progress: 0 });
      try {
        const response = await uploadWithMetadata(item.file, optionsFor(item), metadata, event => {
          if (event.total) update([item.id], { progress: Math.round((event.loaded * 100) / event.total) });
        });
        update([item.id], { status: 'done', progress: 100, assetId: response.asset.id });
        result.uploaded += 1;
        result.assets.push({ id: response.asset.id, name: item.file.name });
      } catch (error) {
        const reason = getApiError(error, 'The asset could not be uploaded.');
        update([item.id], { status: 'failed', reason });
        result.failed += 1;
        if (stopsBatch(error)) {
          update(ids.slice(index + 1), { status: 'ready' });
          setStopReason(reason);
          result.stopped = true;
          break;
        }
      }
    }
    active.current = false;
    setRunning(false); setStopping(false);
    return result;
  };

  return { items, running, stopping, stopReason, add, remove, clear, stop, run, updateSettings };
}
