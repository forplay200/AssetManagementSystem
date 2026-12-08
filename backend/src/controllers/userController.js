const { Op } = require('sequelize');
const db = require('../models');
const logger = require('../utils/logger');
const { ACCOUNT_ROLES } = require('../utils/roles');
const platformAudit = require('../services/platformAudit');
const { soleActiveOwnerWorkspaces, workspacesWithoutActiveOwner } = require('../utils/workspaceOwners');

const { User, TeamMember, Team } = db;
const SAFE_ATTRIBUTES = { exclude: ['passwordHash', 'resetToken', 'resetTokenExpiry'] };
const REASON_MAX = 500;
const governanceEnabled = () => require('../services/assetEditSessions').enabled();
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const workspaceCount = count => count === 1 ? '1 workspace' : `${count} workspaces`;

exports.getAllUsers = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const status = String(req.query.status || '').toLowerCase();
    const role = String(req.query.role || '');
    const where = {};

    if (q) {
      where[Op.or] = [
        { username: { [Op.iLike]: `%${q}%` } },
        { email: { [Op.iLike]: `%${q}%` } }
      ];
    }
    if (status === 'active') where.isActive = true;
    if (status === 'inactive') where.isActive = false;
    if (role && !Object.values(ACCOUNT_ROLES).includes(role)) {
      return res.status(400).json({ message: 'Invalid account role' });
    }
    if (role) where.role = role;

    const users = await User.findAll({
      where,
      attributes: SAFE_ATTRIBUTES,
      order: [['createdAt', 'DESC'], ['id', 'DESC']]
    });
    return res.json(users);
  } catch (error) {
    logger.error(error);
    return res.status(500).json({ message: 'Server error' });
  }
};

exports.getUserById = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id, {
      attributes: SAFE_ATTRIBUTES,
      include: [{
        model: TeamMember,
        as: 'teamMemberships',
        attributes: ['id', 'role', 'createdAt'],
        include: [{ model: Team, as: 'team', attributes: ['id', 'name', 'createdAt'] }]
      }]
    });
    if (!user) return res.status(404).json({ message: 'User not found' });
    return res.json(user);
  } catch (error) {
    logger.error(error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Workspaces that would be left with no Owner who can sign in if this account were deactivated (shown before confirming).
exports.deactivationImpact = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id, { attributes: ['id', 'isActive'] });
    if (!user) return res.status(404).json({ message: 'User not found' });
    const workspaces = user.isActive ? await soleActiveOwnerWorkspaces(db, user.id) : [];
    return res.json({ workspaces });
  } catch (error) {
    logger.error(error);
    return res.status(error.status || 500).json({ message: error.status ? error.message : 'Server error' });
  }
};

exports.accountHistory = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id, { attributes: ['id'] });
    if (!user) return res.status(404).json({ message: 'User not found' });
    return res.json(await platformAudit.forAccount(db, user.id));
  } catch (error) {
    logger.error(error);
    return res.status(500).json({ message: 'Server error' });
  }
};

exports.workspacesWithoutActiveOwner = async (req, res) => {
  try {
    return res.json(await workspacesWithoutActiveOwner(db));
  } catch (error) {
    logger.error(error);
    return res.status(500).json({ message: 'Server error' });
  }
};

exports.updateAccountStatus = async (req, res) => {
  try {
    const status = String(req.body.status || '').toLowerCase();
    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({ message: 'Status must be Active or Inactive' });
    }
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length > REASON_MAX) return res.status(400).json({ message: `Reason must be ${REASON_MAX} characters or fewer` });
    if (status === 'inactive' && Number(req.user.id) === Number(req.params.id)) {
      return res.status(400).json({ message: 'System Administrators cannot deactivate their own account' });
    }

    const nextActive = status === 'active';
    const user = await db.sequelize.transaction(async transaction => {
      const administrator = await User.findByPk(req.user.id, { transaction });
      if (!administrator?.isActive || administrator.role !== ACCOUNT_ROLES.SYSTEM_ADMINISTRATOR) throw fail(403, 'System administrator permission changed.');
      const account = await User.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!account) throw fail(404, 'User not found');
      const previousActive = account.isActive;
      const changed = previousActive !== nextActive;
      // Checked again here, under the workspace row locks, because the warning shown in the dialog may be out of date.
      const workspaces = changed && !nextActive ? await soleActiveOwnerWorkspaces(db, account.id, transaction, { lock: true }) : [];
      if (workspaces.length && !reason) {
        throw fail(400, `This account is the only active Owner of ${workspaceCount(workspaces.length)}. Enter a reason to continue.`, { code: 'REASON_REQUIRED', workspaces });
      }
      account.isActive = nextActive;
      if (!nextActive) {
        // Pending recovery tokens must not remain usable as an indirect account
        // reactivation mechanism.
        account.resetToken = null;
        account.resetTokenExpiry = null;
      }
      await account.save({ transaction });
      if (governanceEnabled()) {
        if (!nextActive) await require('../services/assetLifecycle').holdForUploader(db, account.id, null, transaction);
        if (changed) {
          const memberships = await TeamMember.findAll({ where: { userId: account.id }, transaction });
          // Workspace members see that access changed; the administrator's reason stays in the platform history.
          for (const membership of memberships) await require('../services/auditService').createAuditService(db).append({
            workspaceId: membership.teamId, targetName: account.username,
            actor: { id: administrator.id, username: administrator.username, role: administrator.role, workspaceId: membership.teamId },
            action: 'member.access_changed', before: { userId: account.id, isActive: previousActive }, after: { userId: account.id, isActive: nextActive }, details: { memberId: account.id, memberName: account.username }
          }, transaction);
        }
      }
      if (changed) await platformAudit.record(db, {
        action: nextActive ? 'account.activated' : 'account.deactivated', actor: administrator, target: account,
        before: { isActive: previousActive }, after: { isActive: nextActive }, reason: reason || null,
        details: workspaces.length ? { workspacesWithoutActiveOwner: workspaces.map(({ id, name }) => ({ id, name })) } : null
      }, transaction);
      return account;
    });

    const response = user.toJSON();
    delete response.passwordHash;
    delete response.resetToken;
    delete response.resetTokenExpiry;
    return res.json({ message: `User account ${nextActive ? 'activated' : 'deactivated'}`, user: response });
  } catch (error) {
    if (!error.status) {
      logger.error(error);
      return res.status(500).json({ message: 'Server error' });
    }
    const body = { message: error.message };
    if (error.code) body.code = error.code;
    if (error.workspaces) body.workspaces = error.workspaces;
    return res.status(error.status).json(body);
  }
};
