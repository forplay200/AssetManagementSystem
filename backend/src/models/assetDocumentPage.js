// Text extracted from a PDF, stored per page and bound to one file version.
// Kept out of Asset.metadata so list responses never carry document bodies.
module.exports = (sequelize, D) => sequelize.define('AssetDocumentPage', {
  id: { type: D.BIGINT, primaryKey: true, autoIncrement: true },
  assetId: { type: D.INTEGER, allowNull: false, references: { model: 'Assets', key: 'id' }, onDelete: 'CASCADE' },
  workspaceId: { type: D.INTEGER, allowNull: false },
  contentVersionId: { type: D.UUID, allowNull: false },
  sourceFilename: { type: D.STRING, allowNull: false },
  pageNumber: { type: D.INTEGER, allowNull: false },
  text: { type: D.TEXT, allowNull: false },
  byteLength: { type: D.INTEGER, allowNull: false },
  partial: { type: D.BOOLEAN, allowNull: false, defaultValue: false },
}, { indexes: [
  { unique: true, fields: ['assetId', 'contentVersionId', 'pageNumber'], name: 'asset_document_pages_version_page' },
  { fields: ['workspaceId'] },
] });
