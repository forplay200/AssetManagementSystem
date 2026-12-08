'use strict';
// Workspace folders for organising assets. Deleting a folder leaves its assets unfiled (folderId becomes null).
module.exports = {
  async up(q, S) {
    const tables = (await q.showAllTables()).map(t => typeof t === 'string' ? t : t.tableName);
    if (!tables.includes('Teams')) return;
    if (!tables.includes('Folders')) {
      await q.createTable('Folders', {
        id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        workspaceId: { type: S.INTEGER, allowNull: false, references: { model: 'Teams', key: 'id' }, onDelete: 'CASCADE' },
        parentId: { type: S.INTEGER, allowNull: true, references: { model: 'Folders', key: 'id' }, onDelete: 'RESTRICT' },
        name: { type: S.STRING(80), allowNull: false },
        createdBy: { type: S.INTEGER, allowNull: true },
        createdAt: { type: S.DATE, allowNull: false },
        updatedAt: { type: S.DATE, allowNull: false }
      });
      await q.addIndex('Folders', ['workspaceId', 'parentId']);
    }
    if (tables.includes('Assets')) {
      const assets = await q.describeTable('Assets');
      if (!assets.folderId) await q.addColumn('Assets', 'folderId', { type: S.INTEGER, allowNull: true, references: { model: 'Folders', key: 'id' }, onDelete: 'SET NULL' });
    }
  },
  async down() { throw new Error('Folders require a reviewed forward migration.'); }
};
