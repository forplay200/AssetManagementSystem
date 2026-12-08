'use strict';
// The file in use keeps its own version note and milestone label; earlier versions keep theirs.
module.exports = {
  async up(q, S) {
    const tables = (await q.showAllTables()).map(t => typeof t === 'string' ? t : t.tableName);
    if (tables.includes('Assets')) {
      const assets = await q.describeTable('Assets');
      if (!assets.versionNote) await q.addColumn('Assets', 'versionNote', { type: S.TEXT, allowNull: true });
      if (!assets.versionMilestone) await q.addColumn('Assets', 'versionMilestone', { type: S.STRING(60), allowNull: true });
    }
    if (tables.includes('Versions')) {
      const versions = await q.describeTable('Versions');
      if (!versions.milestone) await q.addColumn('Versions', 'milestone', { type: S.STRING(60), allowNull: true });
    }
  },
  async down() { throw new Error('Version notes require a reviewed forward migration.'); }
};
