const { WORKSPACE_ROLES } = require('./roles');

// An Owner only counts while their account can still sign in: a deactivated Owner cannot manage roles, invite codes or
// the workspace name, so last-Owner rules and the deactivation warning look at active Owners only.
async function activeOwnerIds(db, teamId, transaction) {
  const owners = await db.TeamMember.findAll({
    where: { teamId, role: WORKSPACE_ROLES.OWNER },
    include: [{ model: db.User, as: 'user', attributes: ['id', 'isActive'] }],
    transaction
  });
  return owners.filter(owner => owner.user?.isActive === true).map(owner => Number(owner.userId));
}

// True when this member is the only Owner who can still sign in, so taking the role away would leave nobody to manage the workspace.
async function isLastActiveOwner(db, teamId, userId, transaction) {
  const ids = await activeOwnerIds(db, teamId, transaction);
  return ids.length === 1 && ids[0] === Number(userId);
}

// Workspaces that would have no active Owner once this account is deactivated. With `lock`, each workspace row is locked
// first (in id order) — the same row lock Team page role changes take — so two concurrent changes cannot both pass the check.
async function soleActiveOwnerWorkspaces(db, userId, transaction, { lock = false } = {}) {
  const memberships = await db.TeamMember.findAll({ where: { userId, role: WORKSPACE_ROLES.OWNER }, attributes: ['teamId'], order: [['teamId', 'ASC']], transaction });
  const affected = [];
  for (const { teamId } of memberships) {
    const team = await db.Team.findByPk(teamId, { attributes: ['id', 'name'], transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
    if (!team) continue;
    const others = (await activeOwnerIds(db, teamId, transaction)).filter(id => id !== Number(userId));
    if (!others.length) affected.push({ id: team.id, name: team.name, memberCount: await db.TeamMember.count({ where: { teamId }, transaction }) });
  }
  return affected;
}

// Workspaces where no Owner can sign in. Computed on request rather than stored, so a reactivated Owner clears the entry.
async function workspacesWithoutActiveOwner(db) {
  const teams = await db.Team.findAll({
    attributes: ['id', 'name', 'createdAt'],
    include: [{ model: db.TeamMember, as: 'memberships', attributes: ['userId', 'role'], include: [{ model: db.User, as: 'user', attributes: ['id', 'username', 'isActive'] }] }],
    order: [['id', 'ASC']]
  });
  return teams.map(team => {
    const memberships = team.memberships || [];
    const owners = memberships.filter(member => member.role === WORKSPACE_ROLES.OWNER);
    if (owners.some(member => member.user?.isActive === true)) return null;
    return { id: team.id, name: team.name, memberCount: memberships.length, owners: owners.map(member => ({ id: member.userId, username: member.user?.username || null, isActive: member.user?.isActive === true })) };
  }).filter(Boolean);
}

module.exports = { activeOwnerIds, isLastActiveOwner, soleActiveOwnerWorkspaces, workspacesWithoutActiveOwner };
