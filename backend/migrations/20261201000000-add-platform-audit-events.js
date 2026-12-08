'use strict';
// Platform audit history for System Administrator account actions (account status changes).
module.exports = {
  async up(q, S) {
    const tables = (await q.showAllTables()).map(t => typeof t === 'string' ? t : t.tableName);
    if (tables.includes('PlatformAuditEvents')) return;
    await q.createTable('PlatformAuditEvents', {
      id: { type: S.UUID, primaryKey: true, allowNull: false },
      action: { type: S.STRING(80), allowNull: false },
      actorId: { type: S.INTEGER, allowNull: true },
      actorName: { type: S.STRING(200), allowNull: true },
      actorRole: { type: S.STRING(40), allowNull: true },
      targetUserId: { type: S.INTEGER, allowNull: true },
      targetName: { type: S.STRING(200), allowNull: true },
      before: { type: S.JSONB, allowNull: true },
      after: { type: S.JSONB, allowNull: true },
      reason: { type: S.STRING(500), allowNull: true },
      details: { type: S.JSONB, allowNull: true },
      occurredAt: { type: S.DATE, allowNull: false }
    });
    await q.addIndex('PlatformAuditEvents', ['targetUserId', 'occurredAt']);
  },
  async down() { throw new Error('Platform audit history requires a reviewed forward migration.'); }
};
