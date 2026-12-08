// Run inside the dedicated public-trial-test-api container only.
const assert = require('node:assert/strict');
async function main() {
  assert.equal(process.env.DATABASE_URL?.split('/').pop(), 'trial_runtime');
  let token, workspaceId;
  async function api(method, route, body, status = 200, edit) {
    const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(workspaceId ? { 'X-Workspace-Id': String(workspaceId) } : {}) };
    if (edit) Object.assign(headers, { 'X-Asset-Edit-Token': edit.token, 'X-Asset-Revision': String(edit.revision), 'X-Asset-Base-Version': edit.baseContentVersionId });
    if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch('http://localhost:3000/api' + route, { method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(data)}`); return data;
  }
  assert.equal((await api('GET', '/auth/registration-policy')).mode, 'open');
  const account = { username: 'community-visitor', email: 'community@example.invalid', password: 'Trial-only-password-123' };
  await api('POST', '/auth/register', { ...account, password: 'short' }, 400);
  const session = await api('POST', '/auth/register', { ...account, role: 'systemAdministrator' }, 201);
  assert.equal(session.user.accountRole, 'user'); token = session.token;
  const login = await api('POST', '/auth/login', { email: account.email.toUpperCase(), password: account.password });
  assert.equal(login.user.id, session.user.id);
  token = require('jsonwebtoken').sign({ id: session.user.id, tokenVersion: 99 }, process.env.JWT_SECRET);
  await api('GET', '/teams', undefined, 401); token = login.token;
  const recovery = await api('POST', '/auth/forgot-password', { email: account.email }, 503); assert.equal(recovery.resetToken, undefined);
  await api('POST', '/auth/reset-password', { token: 'a'.repeat(64), password: account.password }, 503);
  const team = await api('POST', '/teams', { name: 'Community self-service' }, 201); workspaceId = team.team.id;
  await api('POST', '/teams', { name: 'Extra workspace' }, 403);
  const upload = () => { const form = new FormData(); form.append('asset', new Blob(['x'.repeat(600000)], { type: 'text/plain' }), 'sample.txt'); return form; };
  const created = await api('POST', '/assets/upload', upload(), 201);
  const id = created.asset.id;
  await api('POST', '/assets/upload', upload(), 413);
  const usage = await api('GET', '/teams/current/usage'); assert.equal(usage.workspaceBytes, 600000);
  let edit = await api('POST', `/assets/${id}/edit-session`);
  await api('POST', '/assets/ai/job', { assetId: id, jobType: 'auto_tag' }, 429, edit);
  const form = upload(); form.append('changeLog', 'quota must reject');
  await api('POST', `/assets/${id}/versions/upload`, form, 413, edit);
  assert.equal((await api('GET', `/assets/${id}/details`)).filename, created.asset.filename);
  assert.equal((await api('GET', `/assets/${id}/versions`)).length, 0);
  await api('DELETE', `/assets/${id}/edit-session`, undefined, 200, edit);
  await api('DELETE', `/assets/${id}`, { reason: 'test trash remains charged' });
  assert.equal((await api('GET', '/teams/current/usage')).workspaceBytes, 600000);
  const bin = await api('GET', '/teams/current/recycle-bin');
  await api('POST', `/assets/${id}/restore`, { cycleId: bin.cycles[0].id });
  console.log('PASS public open registration, role safety, recovery secrecy, workspace cap, real MinIO upload/version limits, AI daily allowance, trash accounting and restore');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
