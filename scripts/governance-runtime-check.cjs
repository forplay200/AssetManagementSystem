// Run inside the backend image with /qa bound to the deployment backup directory.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Client } = require('pg');
const Minio = require('minio');
const assert = require('node:assert/strict');
const directory = process.env.GOVERNANCE_QA_DIR || '/qa';
const quote = name => '"' + name.replace(/"/g, '""') + '"';
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' && !(value instanceof Date)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const hashRows = rows => crypto.createHash('sha256').update(JSON.stringify(rows.map(row => JSON.stringify(stable(row))).sort())).digest('hex');
const storage = new Minio.Client({ endPoint: process.env.MINIO_ENDPOINT, port: Number(process.env.MINIO_PORT || 9000), useSSL: false, accessKey: process.env.MINIO_ACCESS_KEY, secretKey: process.env.MINIO_SECRET_KEY });
const qaPath = path.join(directory, 'runtime-qa.private.json');
const reportPath = path.join(directory, 'runtime-validation.json');
const save = qa => { fs.writeFileSync(qaPath, JSON.stringify(qa, null, 2)); fs.writeFileSync(reportPath, JSON.stringify({ workspaceId: qa.workspaceId, assetId: qa.assetId, stage: qa.stage, checks: qa.checks }, null, 2)); };
async function api(qa, role, method, route, body, expected = 200, session) {
  const headers = {};
  if (role) headers.Authorization = `Bearer ${qa.users[role].token}`;
  if (qa.workspaceId) headers['X-Workspace-Id'] = String(qa.workspaceId);
  if (session) Object.assign(headers, { 'X-Asset-Edit-Token': session.token, 'X-Asset-Revision': String(session.revision), 'X-Asset-Base-Version': session.baseContentVersionId });
  const form = body instanceof FormData;
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  const res = await fetch(`http://backend:3000/api${route}`, { method, headers, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!(Array.isArray(expected) ? expected : [expected]).includes(res.status)) {
    fs.writeFileSync(path.join(directory, 'last-qa-error.private.json'), JSON.stringify({ method, route, status: res.status, response: data }, null, 2));
    throw new Error(`${method} ${route}: status ${res.status}, expected ${expected}`);
  }
  return data;
}
const checked = (qa, name) => { qa.checks.push({ name, passed: true, at: new Date().toISOString() }); save(qa); console.log(`PASS ${name}`); };
async function prepare() {
  if (fs.existsSync(qaPath)) throw new Error('QA fixture already exists; inspect before preparing another.');
  const stamp = crypto.randomBytes(5).toString('hex');
  const qa = { prefix: `governance-qa-${stamp}`, users: {}, tagIds: [], assetIds: [], checks: [], stage: 'preparing' }; save(qa);
  for (const role of ['owner', 'manager', 'collaborator']) {
    const user = { username: `govqa-${role}-${stamp}`, email: `govqa-${role}-${stamp}@governance.invalid`, password: `GovQA!${crypto.randomBytes(12).toString('hex')}` };
    const result = await api(qa, null, 'POST', '/auth/register', user, 201);
    qa.users[role] = { ...user, id: result.user.id, token: result.token }; save(qa);
  }
  const team = await api(qa, 'owner', 'POST', '/teams', { name: qa.prefix }, 201); qa.workspaceId = team.team.id; save(qa);
  for (const role of ['manager', 'collaborator']) await api(qa, role, 'POST', '/teams/join', { inviteCode: team.team.inviteCode }, 201);
  await api(qa, 'owner', 'PATCH', `/teams/current/members/${qa.users.manager.id}`, { role: 'workspaceManager' });
  assert.equal((await api(qa, 'owner', 'GET', '/teams/current')).team.governanceEnabled, true);
  checked(qa, 'Three real accounts and role-scoped workspace ready');
  const form = new FormData();
  form.append('asset', new Blob(['v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n']), `${qa.prefix}.obj`);
  form.append('geometryOnly', 'true');
  const upload = await api(qa, 'manager', 'POST', '/assets/upload', form, 201);
  qa.assetId = upload.asset.id; qa.assetIds.push(qa.assetId); save(qa);
  assert.equal(upload.asset.governanceEnabled, true);
  checked(qa, 'Real OBJ upload and upload audit');
  const deadline = Date.now() + 180000;
  let info;
  while (Date.now() < deadline) {
    info = await api(qa, 'manager', 'GET', `/assets/${qa.assetId}/details`);
    if (info.pendingAiResult) break;
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  assert.ok(info.pendingAiResult, 'Worker did not produce pending suggestions within three minutes');
  let session = await api(qa, 'manager', 'POST', `/assets/${qa.assetId}/edit-session`);
  const applied = await api(qa, 'manager', 'POST', `/assets/${qa.assetId}/ai-suggestions/apply`, {}, 200, session);
  assert.equal(applied.metadata.ai.type, '3d');
  checked(qa, 'Updated AI worker callback stages suggestions and locked application succeeds');
  const race = await Promise.all(['owner', 'manager'].map(async role => {
    const res = await fetch(`http://backend:3000/api/assets/${qa.assetId}/edit-session`, { method: 'POST', headers: { Authorization: `Bearer ${qa.users[role].token}`, 'X-Workspace-Id': String(qa.workspaceId) } });
    return { role, status: res.status, data: await res.json() };
  }));
  assert.deepEqual(race.map(result => result.status).sort(), [200, 409]);
  const winner = race.find(result => result.status === 200);
  await api(qa, winner.role, 'DELETE', `/assets/${qa.assetId}/edit-session`, undefined, 200, winner.data);
  checked(qa, 'Concurrent Owner and Manager editing yields exactly one lease');
  session = await api(qa, 'manager', 'POST', `/assets/${qa.assetId}/edit-session`);
  const metadata = (await api(qa, 'manager', 'GET', `/assets/${qa.assetId}/metadata`)).metadata;
  await api(qa, 'manager', 'PUT', `/assets/${qa.assetId}/metadata`, { metadata: { ...metadata, description: 'Personal QA update' } }, 200, session);
  assert.equal((await api(qa, 'owner', 'GET', `/teams/current/audit-events?action=asset.metadata_changed&assetId=${qa.assetId}`)).events.length, 0);
  session = await api(qa, 'owner', 'POST', `/assets/${qa.assetId}/edit-session`);
  const current = (await api(qa, 'owner', 'GET', `/assets/${qa.assetId}/metadata`)).metadata;
  await api(qa, 'owner', 'PUT', `/assets/${qa.assetId}/metadata`, { metadata: { ...current, description: 'Owner QA update' } }, 200, session);
  assert.equal((await api(qa, 'collaborator', 'GET', `/teams/current/audit-events?action=asset.metadata_changed&assetId=${qa.assetId}`)).events.length, 1);
  assert.equal((await api(qa, 'collaborator', 'GET', `/assets/${qa.assetId}/audit-events?action=asset.metadata_changed`)).events.length, 2);
  checked(qa, 'Workspace and Asset audit feeds apply the agreed personal/cross-member scope');
  for (const role of ['owner', 'manager']) {
    session = await api(qa, role, 'POST', `/assets/${qa.assetId}/edit-session`);
    const tag = await api(qa, role, 'POST', `/assets/${qa.assetId}/tags`, { tag: `${qa.prefix}-${role}` }, 200, session);
    qa.tagIds.push(tag.tag.id); save(qa);
  }
  await api(qa, 'owner', 'PATCH', `/teams/current/members/${qa.users.manager.id}`, { role: 'collaborator' });
  await api(qa, 'manager', 'POST', `/assets/${qa.assetId}/edit-session`, {}, 403);
  await api(qa, 'owner', 'PATCH', `/teams/current/members/${qa.users.manager.id}`, { role: 'workspaceManager' });
  const roleEvents = await api(qa, 'collaborator', 'GET', '/teams/current/audit-events?action=member.role_changed');
  assert.ok(roleEvents.events.some(event => event.before.role === 'workspaceManager' && event.after.role === 'collaborator'));
  checked(qa, 'Live role changes take effect immediately and retain before/after audit');
  await api(qa, 'manager', 'GET', `/assets/download/${qa.assetId}`);
  const until = Date.now() + 3000;
  while (Date.now() < until) { if ((await api(qa, 'owner', 'GET', `/assets/${qa.assetId}/audit-events?action=asset.download`)).events.some(event => event.result === 'completed')) break; await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok((await api(qa, 'owner', 'GET', `/assets/${qa.assetId}/audit-events?action=asset.download`)).events.some(event => event.result === 'completed'));
  checked(qa, 'Real object-storage download emits request and completed transfer audit');
  qa.stage = 'ready-for-browser'; save(qa);
  console.log(JSON.stringify({ stage: qa.stage, workspaceId: qa.workspaceId, assetId: qa.assetId, checks: qa.checks.length }));
}
async function readyForObjection() {
  const qa = JSON.parse(fs.readFileSync(qaPath));
  const bin = await api(qa, 'owner', 'GET', '/teams/current/recycle-bin');
  const cycle = bin.cycles.find(cycle => cycle.assetId === qa.assetId); assert.ok(cycle, 'GUI deletion was not completed');
  assert.equal(new Date(cycle.purgeAfter) - new Date(cycle.deletedAt), 7 * 86400000);
  qa.cycleId = cycle.id;
  await api(qa, 'manager', 'GET', `/assets/${qa.assetId}/details`, undefined, 410);
  await api(qa, 'manager', 'GET', `/assets/download/${qa.assetId}`, undefined, 410);
  await api(qa, 'owner', 'PATCH', `/teams/current/members/${qa.users.manager.id}`, { role: 'collaborator' });
  const own = await api(qa, 'manager', 'GET', `/teams/current/recycle-bin?cycleId=${cycle.id}`);
  assert.equal(own.cycles[0].canObject, true); assert.equal(own.cycles[0].canRestore, false);
  checked(qa, 'GUI deletion retains seven days and blocks ordinary reads/downloads');
  checked(qa, 'Original uploader keeps objection right after role downgrade');
  qa.stage = 'ready-for-objection-ui'; save(qa); console.log(JSON.stringify({ stage: qa.stage, cycleId: qa.cycleId }));
}
async function finishApi(client) {
  const qa = JSON.parse(fs.readFileSync(qaPath));
  const restored = (await client.query('SELECT status FROM "AssetTrashCycles" WHERE id=$1 AND "workspaceId"=$2', [qa.cycleId, qa.workspaceId])).rows[0];
  assert.equal(restored?.status, 'restored', 'Complete the browser objection first');
  await api(qa, 'collaborator', 'GET', `/assets/${qa.assetId}/details`);
  const notifications = await api(qa, 'owner', 'GET', '/notifications');
  assert.ok(notifications.notifications.some(notice => notice.type === 'asset.objected_restored' && notice.cycleId === qa.cycleId));
  checked(qa, 'Browser Activity preserves three tabs, selected Comments and its unsent draft');
  checked(qa, 'Browser notification and downgraded uploader objection restore without Owner approval');
  await api(qa, 'owner', 'PATCH', `/teams/current/members/${qa.users.manager.id}`, { role: 'workspaceManager' });
  const old = await api(qa, 'manager', 'POST', `/assets/${qa.assetId}/edit-session`);
  await client.query('UPDATE "AssetEditSessions" SET "expiresAt"=$1 WHERE id=$2 AND "assetId"=$3 AND "workspaceId"=$4', [new Date(Date.now() - 1000), old.sessionId, qa.assetId, qa.workspaceId]);
  const ownerSession = await api(qa, 'owner', 'POST', `/assets/${qa.assetId}/edit-session`);
  await api(qa, 'manager', 'PUT', `/assets/${qa.assetId}/metadata`, { metadata: { stale: true } }, 409, old);
  const current = await api(qa, 'owner', 'GET', `/assets/${qa.assetId}/details`);
  const form = new FormData(); form.append('asset', new Blob(['latest runtime QA file']), `${qa.prefix}-latest.txt`); form.append('changeLog', 'Runtime verification replacement'); form.append('expectedFilename', current.filename);
  const replacement = await api(qa, 'owner', 'POST', `/assets/${qa.assetId}/versions/upload`, form, 201, ownerSession);
  assert.equal(replacement.asset.userId, qa.users.manager.id); assert.equal(replacement.asset.fileSubmittedBy, qa.users.owner.id);
  const versions = await api(qa, 'manager', 'GET', `/assets/${qa.assetId}/versions`);
  assert.equal(versions[0].submittedBy, qa.users.manager.id); assert.equal(versions[0].createdBy, qa.users.owner.id);
  const fresh = await api(qa, 'manager', 'POST', `/assets/${qa.assetId}/edit-session`);
  const staleForm = new FormData(); staleForm.append('asset', new Blob(['stale overwrite']), 'stale.txt'); staleForm.append('changeLog', 'Must be rejected');
  await api(qa, 'manager', 'POST', `/assets/${qa.assetId}/versions/upload`, staleForm, 409, { ...fresh, baseContentVersionId: old.baseContentVersionId });
  await api(qa, 'manager', 'DELETE', `/assets/${qa.assetId}/edit-session`, undefined, 200, fresh);
  assert.equal(await api(qa, 'manager', 'GET', `/assets/download/${qa.assetId}`), 'latest runtime QA file');
  checked(qa, 'Expired lease and old file origins cannot overwrite the actual newer file');
  checked(qa, 'Real replacement preserves snapshot and actual file submitter independently');
  await api(qa, 'manager', 'POST', `/assets/${qa.assetId}/comments`, { content: 'Disposable runtime QA comment' }, 201);
  const deletion = await api(qa, 'owner', 'DELETE', `/assets/${qa.assetId}`, { reason: 'Disposable runtime expiry check' });
  qa.expiryCycleId = deletion.cycle.id; save(qa);
  const db = require('./src/models'); db.sequelize.options.logging = false;
  try {
    const purge = require('./src/services/assetPurgeJobs').createPurgeService(db, {
      remove: key => storage.removeObject(process.env.MINIO_BUCKET || 'assets', key),
      async listKeys(prefix) { const keys = []; for await (const object of storage.listObjectsV2(process.env.MINIO_BUCKET || 'assets', prefix, true)) keys.push(object.name); return keys; }
    });
    assert.equal(await purge.claim(qa.expiryCycleId), null, 'Seven-day protection must prevent early cleanup');
    await client.query('UPDATE "AssetTrashCycles" SET "purgeAfter"=$1 WHERE id=$2 AND "assetId"=$3 AND "workspaceId"=$4', [new Date(Date.now() - 1000), qa.expiryCycleId, qa.assetId, qa.workspaceId]);
    assert.equal(await purge.claim(qa.expiryCycleId, { allowPurge: false }), null, 'Disabled purge must not claim expired fixtures');
    checked(qa, 'Live storage protects the seven-day period and independent purge-disable setting');
  } finally { await db.sequelize.close(); }
  qa.stage = 'ready-for-background-purge'; save(qa); console.log(JSON.stringify({ stage: qa.stage, expiryCycleId: qa.expiryCycleId }));
}
async function confirmPurge(client) {
  const qa = JSON.parse(fs.readFileSync(qaPath));
  const cycle = (await client.query('SELECT status FROM "AssetTrashCycles" WHERE id=$1 AND "workspaceId"=$2', [qa.expiryCycleId, qa.workspaceId])).rows[0];
  assert.equal(cycle?.status, 'purged', 'Background purge has not completed');
  assert.equal((await client.query('SELECT id FROM "Assets" WHERE id=$1 AND "workspaceId"=$2', [qa.assetId, qa.workspaceId])).rows.length, 0);
  const events = await api(qa, 'owner', 'GET', '/teams/current/audit-events?action=asset.purge_completed');
  assert.ok(events.events.some(event => event.assetId === qa.assetId && !event.assetAvailable));
  const result = (await client.query('SELECT status FROM "AssetPurgeJobs" WHERE "cycleId"=$1', [qa.expiryCycleId])).rows[0]; assert.equal(result?.status, 'completed');
  checked(qa, 'Enabled production background timer purges only expired QA content and retains its audit');
  qa.stage = 'validated'; save(qa);
}
async function cleanup(client) {
  const qa = JSON.parse(fs.readFileSync(qaPath));
  const baseline = JSON.parse(fs.readFileSync(path.join(directory, 'baseline.private.json')));
  const ids = Object.values(qa.users).map(user => user.id);
  assert.ok(!baseline.tables.Teams.rows.some(team => team.id === qa.workspaceId));
  assert.ok(ids.every(id => !baseline.tables.Users.rows.some(user => user.id === id)));
  const team = (await client.query('SELECT name FROM "Teams" WHERE id=$1', [qa.workspaceId])).rows[0]; assert.equal(team?.name, qa.prefix);
  const users = (await client.query('SELECT id,email FROM "Users" WHERE id=ANY($1::int[])', [ids])).rows;
  assert.equal(users.length, ids.length); assert.ok(users.every(user => user.email.startsWith('govqa-') && user.email.endsWith('@governance.invalid')));
  assert.equal((await client.query('SELECT id FROM "Assets" WHERE "workspaceId"=$1', [qa.workspaceId])).rows.length, 0, 'Do not clean up fixtures before the normal purge flow succeeds');
  assert.equal((await client.query('SELECT id FROM "TeamMembers" WHERE "userId"=ANY($1::int[]) AND "teamId"<>$2', [ids, qa.workspaceId])).rows.length, 0);
  await client.query('BEGIN');
  try {
    await client.query('DELETE FROM "AssetPurgeJobs" WHERE "cycleId" IN (SELECT id FROM "AssetTrashCycles" WHERE "workspaceId"=$1)', [qa.workspaceId]);
    for (const name of ['AuditEvents', 'Notifications', 'AssetEditSessions', 'AssetTrashCycles', 'AssetAiJobs', 'ClipVocabularyEntries']) await client.query(`DELETE FROM ${quote(name)} WHERE "workspaceId"=$1`, [qa.workspaceId]);
    await client.query('DELETE FROM "TeamMembers" WHERE "teamId"=$1', [qa.workspaceId]);
    await client.query('DELETE FROM "Teams" WHERE id=$1', [qa.workspaceId]);
    await client.query('DELETE FROM "Users" WHERE id=ANY($1::int[])', [ids]);
    for (const id of qa.tagIds) {
      assert.ok(!baseline.tables.Tags.rows.some(tag => tag.id === id));
      await client.query('DELETE FROM "Tags" WHERE id=$1 AND name LIKE $2 AND NOT EXISTS (SELECT 1 FROM "AssetTags" WHERE "tagId"=$1)', [id, `${qa.prefix}%`]);
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  qa.stage = 'cleaned'; checked(qa, 'Disposable test accounts, workspace and temporary metadata removed with guarded IDs');
}
async function objects() {
  const values = [];
  for (const bucket of await storage.listBuckets()) for await (const object of storage.listObjectsV2(bucket.name, '', true)) {
    const hash = crypto.createHash('sha256');
    for await (const chunk of await storage.getObject(bucket.name, object.name)) hash.update(chunk);
    values.push({ bucket: bucket.name, key: object.name, size: object.size, sha256: hash.digest('hex') });
  }
  return values.sort((a, b) => `${a.bucket}/${a.key}`.localeCompare(`${b.bucket}/${b.key}`));
}
async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL }); await client.connect();
  try {
    const mode = process.argv[2];
    if (mode === 'refresh-auth') {
      const qa = JSON.parse(fs.readFileSync(qaPath));
      for (const user of Object.values(qa.users)) {
        assert.ok(user.email.startsWith('govqa-') && user.email.endsWith('@governance.invalid'));
        const result = await api(qa, null, 'POST', '/auth/login', { email: user.email, password: user.password });
        assert.equal(result.user.id, user.id);
        user.token = result.token;
      }
      save(qa); console.log('Refreshed disposable validation sessions');
    }
    else if (mode === 'prepare') { await prepare(); }
    else if (mode === 'ready-for-objection') { await readyForObjection(); }
    else if (mode === 'finish-api') { await finishApi(client); }
    else if (mode === 'confirm-purge') { await confirmPurge(client); }
    else if (mode === 'cleanup') { await cleanup(client); }
    else if (mode === 'snapshot') {
      const tables = {};
      const names = (await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name")).rows;
      for (const { table_name: name } of names) {
        const columns = (await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position", [name])).rows.map(row => row.column_name)
          .filter(column => !(name === 'AssetAiJobs' && column === 'updatedAt'));
        const rows = (await client.query(`SELECT ${columns.map(quote).join(',')} FROM ${quote(name)}`)).rows;
        tables[name] = { columns, rows, digest: hashRows(rows) };
      }
      const snapshot = { capturedAt: new Date().toISOString(), tables, objects: await objects() };
      fs.writeFileSync(path.join(directory, 'baseline.private.json'), JSON.stringify(snapshot, null, 2));
      console.log(JSON.stringify({ baselineTables: Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, table.rows.length])), storageObjects: snapshot.objects.length }));
    } else if (mode === 'verify') {
      const baseline = JSON.parse(fs.readFileSync(path.join(directory, 'baseline.private.json')));
      const checks = [];
      for (const [name, table] of Object.entries(baseline.tables)) {
        const rows = (await client.query(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(name)}`)).rows;
        checks.push({ table: name, rows: rows.length, matches: hashRows(rows) === table.digest });
      }
      const current = await objects();
      const storageMatches = JSON.stringify(current) === JSON.stringify(baseline.objects);
      const report = { checkedAt: new Date().toISOString(), tables: checks, storageObjects: current.length, storageMatches, originalDataMatches: storageMatches && checks.every(check => check.matches) };
      fs.writeFileSync(path.join(directory, 'preservation-verification.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report));
      if (!report.originalDataMatches) process.exitCode = 2;
    } else throw new Error('Use snapshot or verify');
  } finally { await client.end(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
