import { foldEditingSessions } from './editingSessions';
let n = 0;
const ev = (action, actorId, minute, extra = {}) => ({ id: `e${++n}`, action, actorId, actorName: actorId ? `User${actorId}` : 'System', actorRole: actorId ? 'workspaceOwner' : 'system', result: 'success', occurredAt: `2026-11-12T11:${String(minute).padStart(2, '0')}:00Z`, ...extra });
// Rows arrive newest first, like the API.
const fold = events => foldEditingSessions(events.slice().reverse().map(event => ({ event, related: [event] })));
const summary = rows => rows.map(row => `${row.event.action}${row.session ? (row.session.noChanges ? ' [quiet]' : ` [${row.session.start.slice(14, 16)}-${row.session.end.slice(14, 16)}]`) : ''}`);

test('a session around edits folds into those edits', () => {
  const rows = fold([ev('lock.acquired', 1, 0), ev('asset.renamed', 1, 1), ev('asset.tags_changed', 1, 2), ev('lock.released', 1, 3)]);
  expect(summary(rows)).toEqual(['asset.tags_changed [00-03]', 'asset.renamed [00-03]']);
  expect(rows[0].session.holderName).toBe('User1');
});

test('a session without saved changes becomes a single quiet row', () => {
  expect(summary(fold([ev('lock.acquired', 1, 0), ev('lock.released', 1, 4)]))).toEqual(['lock.released [quiet]']);
});

test('expired and revoked sessions stay visible and name the holder', () => {
  const rows = fold([ev('lock.acquired', 2, 0), ev('asset.metadata_changed', 2, 1), ev('lock.expired', null, 30, { details: { holderUserId: 2 } })]);
  expect(summary(rows)).toEqual(['lock.expired [00-30]', 'asset.metadata_changed [00-30]']);
  expect(rows[0].session.holderName).toBe('User2');
});

test("other people's events, failed edits and an unfinished session are left as they are", () => {
  const rows = fold([
    ev('lock.acquired', 1, 0), ev('comment.created', 2, 1), ev('asset.renamed', 1, 2, { result: 'failed' }), ev('lock.released', 1, 3),
    ev('lock.acquired', 3, 10), ev('asset.renamed', 3, 11)
  ]);
  expect(summary(rows)).toEqual(['asset.renamed', 'lock.acquired', 'lock.released [quiet]', 'asset.renamed', 'comment.created']);
});
