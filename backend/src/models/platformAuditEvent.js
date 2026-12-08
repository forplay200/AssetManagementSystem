// Platform-level history of System Administrator actions on accounts. Kept apart from workspace audit events so an
// account with no workspace still has a record, and so the administrator's reason is not shown to workspace members.
module.exports = (sequelize, D) => sequelize.define('PlatformAuditEvent', {
  id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
  action: { type: D.STRING(80), allowNull: false },
  actorId: D.INTEGER, actorName: D.STRING(200), actorRole: D.STRING(40),
  targetUserId: D.INTEGER, targetName: D.STRING(200),
  before: D.JSONB, after: D.JSONB, reason: D.STRING(500), details: D.JSONB,
  occurredAt: { type: D.DATE, allowNull: false, defaultValue: D.NOW }
}, { timestamps: false, indexes: [{ fields: ['targetUserId', 'occurredAt'] }] });
