const test = require('node:test');
const assert = require('node:assert/strict');
const { activeOwnerIds, isLastActiveOwner, soleActiveOwnerWorkspaces, workspacesWithoutActiveOwner } = require('../src/utils/workspaceOwners');
const platformAudit = require('../src/services/platformAudit');

const owner = (teamId, userId, isActive) => ({ teamId, userId, role: 'workspaceOwner', user: { id: userId, isActive } });
const collaborator = (teamId, userId) => ({ teamId, userId, role: 'collaborator', user: { id: userId, isActive: true } });

function ownersDb(membersByTeam, teams = {}) {
  const lockCalls = [];
  return {
    lockCalls,
    TeamMember: {
      async findAll({ where }) {
        if (where.teamId != null) return (membersByTeam[where.teamId] || []).filter(member => member.role === where.role);
        return Object.values(membersByTeam).flat().filter(member => member.userId === where.userId && member.role === where.role).map(member => ({ teamId: member.teamId }));
      },
      async count({ where }) { return (membersByTeam[where.teamId] || []).length; }
    },
    Team: { async findByPk(id, options = {}) { lockCalls.push(options.lock); return teams[id] || null; } },
    User: {}
  };
}

test('only Owners whose account is active count as active Owners', async () => {
  const db = ownersDb({ 4: [owner(4, 1, true), owner(4, 2, false), collaborator(4, 3)] });
  assert.deepEqual(await activeOwnerIds(db, 4), [1]);
});

test('the last active Owner is recognised even when a deactivated Owner remains', async () => {
  const db = ownersDb({ 4: [owner(4, 1, true), owner(4, 2, false)], 5: [owner(5, 1, true), owner(5, 3, true)] });
  assert.equal(await isLastActiveOwner(db, 4, '1'), true);
  assert.equal(await isLastActiveOwner(db, 4, 2), false);
  assert.equal(await isLastActiveOwner(db, 5, 1), false);
});

test('deactivation impact lists only workspaces with no other active Owner, locking each workspace row', async () => {
  const db = ownersDb({
    4: [owner(4, 8, true), owner(4, 9, true), collaborator(4, 10)],
    5: [owner(5, 8, true), owner(5, 11, false), collaborator(5, 12)]
  }, { 4: { id: 4, name: 'Shared Studio' }, 5: { id: 5, name: 'Solo Studio' } });
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  assert.deepEqual(await soleActiveOwnerWorkspaces(db, 8, transaction, { lock: true }), [{ id: 5, name: 'Solo Studio', memberCount: 3 }]);
  assert.deepEqual(db.lockCalls, ['UPDATE', 'UPDATE']);
});

test('the impact check without a lock does not lock workspace rows', async () => {
  const db = ownersDb({ 5: [owner(5, 8, true)] }, { 5: { id: 5, name: 'Solo Studio' } });
  assert.deepEqual(await soleActiveOwnerWorkspaces(db, 8), [{ id: 5, name: 'Solo Studio', memberCount: 1 }]);
  assert.deepEqual(db.lockCalls, [undefined]);
});

test('workspaces where no Owner can sign in are listed with their inactive Owners', async () => {
  const db = {
    Team: {
      async findAll() {
        return [
          { id: 4, name: 'Active Studio', memberships: [{ userId: 1, role: 'workspaceOwner', user: { id: 1, username: 'aria', isActive: true } }] },
          { id: 5, name: 'Orphan Studio', memberships: [{ userId: 2, role: 'workspaceOwner', user: { id: 2, username: 'bryn', isActive: false } }, { userId: 3, role: 'collaborator', user: { id: 3, username: 'cara', isActive: true } }] }
        ];
      }
    },
    TeamMember: {},
    User: {}
  };
  assert.deepEqual(await workspacesWithoutActiveOwner(db), [{ id: 5, name: 'Orphan Studio', memberCount: 2, owners: [{ id: 2, username: 'bryn', isActive: false }] }]);
});

test('platform events are written only inside the change transaction and only for known actions', async () => {
  const created = [];
  const db = { PlatformAuditEvent: { async create(values, options) { created.push({ values, options }); return values; } } };
  const actor = { id: 1, username: 'platform-admin', role: 'systemAdministrator' };
  const target = { id: 8, username: 'alex' };
  await assert.rejects(platformAudit.record(db, { action: 'account.deleted', actor, target }, {}), TypeError);
  await assert.rejects(platformAudit.record(db, { action: 'account.deactivated', actor, target }), TypeError);
  const transaction = {};
  await platformAudit.record(db, { action: 'account.deactivated', actor, target, reason: 'r'.repeat(600) }, transaction);
  assert.equal(created.length, 1);
  assert.equal(created[0].options.transaction, transaction);
  assert.equal(created[0].values.reason.length, 500);
});
