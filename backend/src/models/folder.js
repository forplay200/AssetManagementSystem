// A folder in a workspace's asset library. Folders only organise assets; they never own or delete them.
module.exports = (sequelize, DataTypes) => {
  const Folder = sequelize.define('Folder', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    workspaceId: { type: DataTypes.INTEGER, allowNull: false },
    parentId: { type: DataTypes.INTEGER, allowNull: true },
    name: { type: DataTypes.STRING(80), allowNull: false },
    createdBy: { type: DataTypes.INTEGER, allowNull: true }
  }, { indexes: [{ fields: ['workspaceId', 'parentId'] }] });
  return Folder;
};
