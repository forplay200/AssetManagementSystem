// Display-only folding of editing sessions in an asset's Activity.
// "started editing … stopped editing" around a person's own edits becomes a note on those edits.
// Sessions with no saved change collapse into one row; expired or revoked sessions stay visible.
// Events carry no session id, so sessions are matched by holder and time order.
const EDITS = new Set([
  'asset.renamed', 'asset.tags_changed', 'asset.metadata_changed', 'asset.ai_requested', 'asset.ai_completed',
  'asset.ai_reviewed', 'asset.version_uploaded', 'asset.snapshot_created', 'asset.version_restored', 'asset.version_note_changed'
]);
const ENDS = new Set(['lock.released', 'lock.expired', 'lock.revoked']);
const holderOf = event => (event.action === 'lock.expired' || event.action === 'lock.revoked' ? event.details?.holderUserId ?? event.actorId : event.actorId);

export function foldEditingSessions(rows) {
  const output = [];
  const open = new Map();
  for (const row of [...rows].reverse()) {
    const { event } = row;
    const holder = holderOf(event);
    if (holder == null) { output.push(row); continue; }
    if (event.action === 'lock.acquired') {
      const start = { ...row };
      if (open.has(holder)) open.get(holder).start.unmatched = true; // a session that never recorded its end
      output.push(start); open.set(holder, { start, edits: [] });
      continue;
    }
    if (ENDS.has(event.action) && open.has(holder)) {
      const { start, edits } = open.get(holder); open.delete(holder);
      const session = { start: start.event.occurredAt, end: event.occurredAt, holderName: start.event.actorName };
      start.hidden = true;
      edits.forEach(edit => { edit.session = session; });
      if (event.action !== 'lock.released') output.push({ ...row, session });
      else if (!edits.length) output.push({ ...row, session: { ...session, noChanges: true } });
      continue;
    }
    const shown = { ...row };
    output.push(shown);
    if (EDITS.has(event.action) && !['failed', 'denied'].includes(event.result) && open.has(holder)) open.get(holder).edits.push(shown);
  }
  return output.filter(row => !row.hidden).reverse();
}
