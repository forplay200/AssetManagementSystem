const test = require('node:test');
const assert = require('node:assert/strict');

let members;
let target;
let saved;
let destroyed;

function mockModule(modulePath, exports) {
  const resolved = require.resolve(modulePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

const transaction = { LOCK: { UPDATE: 'UPDATE' }, finished: false, async commit() { this.finished = true; }, async rollback() { this.finished = true; } };
const db = {
  sequelize: { async transaction() { transaction.finished = false; return transaction; } },
  TeamMember: {
    async findOne({ where }) { return target && Number(where.userId) === target.userId ? target : null; },
    async findAll({ where }) { return members.filter(member => member.teamId === where.teamId && member.role === where.role); }
  },
  User: { async findByPk() { return null; } },
  Team: {}
};
mockModule('../src/models', db);
mockModule('../src/utils/logger', { error() {} });
mockModule('../src/services/workspaceAudit', { async ownerContext() { return undefined; }, async record() {} });
const controller = require('../src/controllers/teamController');

const owner = (userId, isActive) => ({ teamId: 4, userId, role: 'workspaceOwner', user: { id: userId, isActive } });
function membership(userId) {
  return { teamId: 4, userId, role: 'workspaceOwner', async save() { saved = true; }, async destroy() { destroyed = true; } };
}
function response() {
  return { statusCode: 200, payload: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.payload = payload; return this; } };
}
const request = (userId, body = {}) => ({ user: { id: 1, teamId: 4, teamRole: 'workspaceOwner' }, params: { userId: String(userId) }, body });

test.beforeEach(() => {
  saved = false;
  destroyed = false;
  members = [owner(1, true), owner(2, false)];
});

test('the only active Owner cannot step down while the other Owner is deactivated', async () => {
  target = membership(1);
  const res = response();
  await controller.updateMemberRole(request(1, { role: 'workspaceManager' }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.message, 'A team must have at least one active owner');
  assert.equal(saved, false);
});

test('the only active Owner cannot be removed while the other Owner is deactivated', async () => {
  target = membership(1);
  const res = response();
  await controller.removeMember(request(1), res);
  assert.equal(res.statusCode, 400);
  assert.equal(destroyed, false);
});

test('a deactivated Owner can be demoted or removed by the active Owner', async () => {
  target = membership(2);
  const demote = response();
  await controller.updateMemberRole(request(2, { role: 'collaborator' }), demote);
  assert.equal(demote.statusCode, 200);
  assert.equal(saved, true);

  target = membership(2);
  const remove = response();
  await controller.removeMember(request(2), remove);
  assert.equal(remove.statusCode, 200);
  assert.equal(destroyed, true);
});

test('an Owner can step down when another active Owner remains', async () => {
  members = [owner(1, true), owner(3, true)];
  target = membership(1);
  const res = response();
  await controller.updateMemberRole(request(1, { role: 'workspaceManager' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(saved, true);
});
