const test = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');

let listOptions;
let detailOptions;
let historyOptions;
let userRecord;
let adminRecord;
let saveCount = 0;
let events = [];
let impact = [];
let impactCalls = [];

const transaction = { LOCK: { UPDATE: 'UPDATE' } };
const models = {
  sequelize: { async transaction(work) { return work(transaction); } },
  User: {
    async findAll(options) { listOptions = options; return []; },
    async findByPk(id, options) {
      if (Number(id) === 1) return adminRecord;
      if (options?.include) detailOptions = options;
      return Number(id) === 8 ? userRecord : null;
    }
  },
  TeamMember: { async findAll() { return []; } },
  Team: {},
  PlatformAuditEvent: {
    async create(values, options) { assert.equal(options.transaction, transaction); events.push(values); return values; },
    async findAll(options) { historyOptions = options; return [{ id: 'e1', action: 'account.deactivated' }]; }
  }
};

function mockModule(modulePath, exports) {
  const resolved = require.resolve(modulePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

mockModule('../src/models', models);
mockModule('../src/utils/logger', { error() {} });
mockModule('../src/utils/workspaceOwners', {
  async soleActiveOwnerWorkspaces(_db, userId, tx, options) { impactCalls.push({ userId, tx, options }); return impact; },
  async workspacesWithoutActiveOwner() { return [{ id: 5, name: 'Orphan Studio', memberCount: 2, owners: [{ id: 9, username: 'bryn', isActive: false }] }]; }
});
const controller = require('../src/controllers/userController');

function response() {
  return { statusCode: 200, payload: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.payload = payload; return this; } };
}

function makeUser(overrides = {}) {
  return {
    id: 8,
    username: 'alex',
    email: 'alex@example.com',
    role: 'user',
    isActive: true,
    resetToken: 'hash',
    resetTokenExpiry: new Date(),
    async save(options) { assert.equal(options.transaction, transaction); saveCount += 1; },
    toJSON() { return { id: this.id, username: this.username, email: this.email, role: this.role, isActive: this.isActive, resetToken: this.resetToken, resetTokenExpiry: this.resetTokenExpiry }; },
    ...overrides
  };
}

const admin = { id: 1, role: 'systemAdministrator' };
async function setStatus(body, user = admin, id = '8') {
  const res = response();
  await controller.updateAccountStatus({ params: { id }, body, user }, res);
  return res;
}

test.beforeEach(() => {
  listOptions = null;
  detailOptions = null;
  historyOptions = null;
  saveCount = 0;
  events = [];
  impact = [];
  impactCalls = [];
  userRecord = makeUser();
  adminRecord = { id: 1, username: 'platform-admin', role: 'systemAdministrator', isActive: true };
});

test('system-user search supports text, status, and canonical role filters', async () => {
  const res = response();
  await controller.getAllUsers({ query: { q: 'alex', status: 'inactive', role: 'systemAdministrator' } }, res);
  assert.equal(listOptions.where.isActive, false);
  assert.ok(listOptions.where[Op.or]);
  assert.equal(listOptions.where.role, 'systemAdministrator');
  assert.deepEqual(res.payload, []);
});

test('user details include read-only workspace role assignments', async () => {
  const res = response();
  await controller.getUserById({ params: { id: '8' } }, res);
  assert.equal(detailOptions.include[0].as, 'teamMemberships');
  assert.equal(detailOptions.include[0].include[0].as, 'team');
  assert.equal(res.payload, userRecord);
});

test('System Administrator can deactivate and reactivate another account without deletion', async () => {
  const deactivate = await setStatus({ status: 'inactive' });
  assert.equal(deactivate.statusCode, 200);
  assert.equal(userRecord.isActive, false);
  assert.equal(userRecord.resetToken, null);
  assert.equal(saveCount, 1);

  const activate = await setStatus({ status: 'active' });
  assert.equal(activate.statusCode, 200);
  assert.equal(userRecord.isActive, true);
  assert.equal(saveCount, 2);
  assert.deepEqual(events.map(event => event.action), ['account.deactivated', 'account.activated']);
});

test('an account with no workspace still gets exactly one platform event when deactivated', async () => {
  const res = await setStatus({ status: 'inactive', reason: '  Requested by the user  ' });
  assert.equal(res.statusCode, 200);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    action: 'account.deactivated', actorId: 1, actorName: 'platform-admin', actorRole: 'systemAdministrator',
    targetUserId: 8, targetName: 'alex', before: { isActive: true }, after: { isActive: false },
    reason: 'Requested by the user', details: null
  });
});

test('setting the status an account already has writes no platform event', async () => {
  const res = await setStatus({ status: 'active' });
  assert.equal(res.statusCode, 200);
  assert.equal(events.length, 0);
  assert.equal(impactCalls.length, 0);
});

test('deactivating the last active Owner needs a reason and changes nothing without one', async () => {
  impact = [{ id: 4, name: 'Studio One', memberCount: 3 }];
  const res = await setStatus({ status: 'inactive' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'REASON_REQUIRED');
  assert.deepEqual(res.payload.workspaces, impact);
  assert.match(res.payload.message, /only active Owner of 1 workspace/);
  assert.equal(userRecord.isActive, true);
  assert.equal(saveCount, 0);
  assert.equal(events.length, 0);
  assert.equal(impactCalls[0].tx, transaction);
  assert.deepEqual(impactCalls[0].options, { lock: true });
});

test('with a reason, the deactivation records which workspaces lost their last active Owner', async () => {
  impact = [{ id: 4, name: 'Studio One', memberCount: 3 }];
  const res = await setStatus({ status: 'inactive', reason: 'Left the studio' });
  assert.equal(res.statusCode, 200);
  assert.equal(userRecord.isActive, false);
  assert.equal(events.length, 1);
  assert.equal(events[0].reason, 'Left the studio');
  assert.deepEqual(events[0].details, { workspacesWithoutActiveOwner: [{ id: 4, name: 'Studio One' }] });
});

test('reasons longer than 500 characters are rejected before any change', async () => {
  const res = await setStatus({ status: 'inactive', reason: 'x'.repeat(501) });
  assert.equal(res.statusCode, 400);
  assert.equal(saveCount, 0);
  assert.equal(events.length, 0);
});

test('an administrator whose own access changed cannot change accounts', async () => {
  adminRecord.isActive = false;
  const res = await setStatus({ status: 'inactive' });
  assert.equal(res.statusCode, 403);
  assert.equal(saveCount, 0);
  assert.equal(events.length, 0);
});

test('changing an unknown account returns 404', async () => {
  const res = await setStatus({ status: 'inactive' }, admin, '99');
  assert.equal(res.statusCode, 404);
  assert.equal(events.length, 0);
});

test('System Administrator cannot deactivate their own account', async () => {
  const res = await setStatus({ status: 'inactive' }, { id: 8, role: 'systemAdministrator' });
  assert.equal(res.statusCode, 400);
  assert.equal(saveCount, 0);
});

test('deactivation impact lists affected workspaces only for active accounts', async () => {
  impact = [{ id: 4, name: 'Studio One', memberCount: 3 }];
  const res = response();
  await controller.deactivationImpact({ params: { id: '8' } }, res);
  assert.deepEqual(res.payload, { workspaces: impact });
  assert.equal(impactCalls[0].userId, 8);

  userRecord.isActive = false;
  impactCalls = [];
  const inactive = response();
  await controller.deactivationImpact({ params: { id: '8' } }, inactive);
  assert.deepEqual(inactive.payload, { workspaces: [] });
  assert.equal(impactCalls.length, 0);
});

test('account history returns that account\'s platform events, newest first', async () => {
  const res = response();
  await controller.accountHistory({ params: { id: '8' } }, res);
  assert.deepEqual(historyOptions.where, { targetUserId: 8 });
  assert.deepEqual(historyOptions.order, [['occurredAt', 'DESC']]);
  assert.equal(historyOptions.limit, 50);
  assert.equal(res.payload[0].id, 'e1');

  const missing = response();
  await controller.accountHistory({ params: { id: '99' } }, missing);
  assert.equal(missing.statusCode, 404);
});

test('workspaces without an active Owner are listed for administrators', async () => {
  const res = response();
  await controller.workspacesWithoutActiveOwner({}, res);
  assert.equal(res.payload[0].name, 'Orphan Studio');
});
