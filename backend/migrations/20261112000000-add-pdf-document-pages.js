'use strict';
// Extracted PDF text lives in its own table, keyed by asset, file content version and page.
module.exports = {
  async up(q, S) {
    const tables = (await q.showAllTables()).map(t => typeof t === 'string' ? t : t.tableName);
    // On a fresh database the startup sync creates both Assets and this table from the models.
    if (tables.includes('AssetDocumentPages') || !tables.includes('Assets')) return;
    await q.createTable('AssetDocumentPages', {
      id: { type: S.BIGINT, primaryKey: true, autoIncrement: true },
      assetId: { type: S.INTEGER, allowNull: false, references: { model: 'Assets', key: 'id' }, onDelete: 'CASCADE' },
      workspaceId: { type: S.INTEGER, allowNull: false },
      contentVersionId: { type: S.UUID, allowNull: false },
      sourceFilename: { type: S.STRING, allowNull: false },
      pageNumber: { type: S.INTEGER, allowNull: false },
      text: { type: S.TEXT, allowNull: false },
      byteLength: { type: S.INTEGER, allowNull: false },
      partial: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: S.DATE, allowNull: false }, updatedAt: { type: S.DATE, allowNull: false },
    });
    await q.addIndex('AssetDocumentPages', ['assetId', 'contentVersionId', 'pageNumber'], { unique: true, name: 'asset_document_pages_version_page' });
    await q.addIndex('AssetDocumentPages', ['workspaceId'], { name: 'asset_document_pages_workspace_id' });
  },
  async down(q) {
    const tables = (await q.showAllTables()).map(t => typeof t === 'string' ? t : t.tableName);
    if (tables.includes('AssetDocumentPages')) await q.dropTable('AssetDocumentPages');
  }
};
