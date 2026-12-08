'use strict';

const ACTIONS = new Set(['account.activated', 'account.deactivated']);
const text = (value, max) => value == null ? null : String(value).slice(0, max);

// Writes one platform event inside the transaction that makes the change, so the history can neither miss nor invent a change.
async function record(db, { action, actor, target, before = null, after = null, reason = null, details = null }, transaction) {
  if (!ACTIONS.has(action)) throw new TypeError('Unsupported platform audit action');
  if (!transaction) throw new TypeError('Platform audit events must be written in the transaction that makes the change');
  return db.PlatformAuditEvent.create({
    action,
    actorId: actor?.id ?? null, actorName: text(actor?.username, 200), actorRole: text(actor?.role, 40),
    targetUserId: target?.id ?? null, targetName: text(target?.username, 200),
    before, after, reason: reason ? text(reason, 500) : null, details
  }, { transaction });
}

function forAccount(db, userId, limit = 50) {
  return db.PlatformAuditEvent.findAll({ where: { targetUserId: userId }, order: [['occurredAt', 'DESC']], limit });
}

module.exports = { ACTIONS, record, forAccount };
