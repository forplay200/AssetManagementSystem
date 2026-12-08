import { ACCOUNT_ROLES, WORKSPACE_ROLES, isSystemAdministrator } from './roles';
import { hasPermission } from './permissions';

function positiveId(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function matchingWorkspace(user, asset) {
  if (!positiveId(user?.id) || user?.isActive === false || isSystemAdministrator(user)
      || user?.role === ACCOUNT_ROLES.SYSTEM_ADMINISTRATOR) return false;
  const workspaceId = positiveId(user?.team?.id);
  return Boolean(workspaceId && workspaceId === positiveId(asset?.workspaceId));
}

export function canManageAsset(user, asset) {
  if (!matchingWorkspace(user, asset)) return false;
  if (user.teamRole === WORKSPACE_ROLES.OWNER) return true;
  return user.teamRole === WORKSPACE_ROLES.MANAGER
    && positiveId(asset?.userId) === positiveId(user.id);
}

export function canDeleteAsset(user, asset) {
  return canManageAsset(user, asset) && hasPermission(user?.teamRole, 'deleteAsset');
}

export function canDownloadAsset(user, asset) {
  return matchingWorkspace(user, asset) && hasPermission(user?.teamRole, 'downloadAsset');
}

export function canManageWorkspaceVocabulary(user, asset) {
  return matchingWorkspace(user, asset)
    && [WORKSPACE_ROLES.OWNER, WORKSPACE_ROLES.MANAGER].includes(user.teamRole);
}

// Why a member may only view an asset, worded to match canManageAsset: an Owner may change any asset,
// a Manager only the assets they uploaded, and a Collaborator none.
export function viewOnlyReason(user, asset) {
  const uploader = asset?.uploaderName;
  if (user?.teamRole === WORKSPACE_ROLES.COLLABORATOR) return 'Collaborators can view and comment. Only the uploader or a workspace owner can change assets.';
  if (user?.teamRole === WORKSPACE_ROLES.MANAGER) {
    return uploader
      ? `Managers can edit assets they uploaded. This one was uploaded by ${uploader}, so only ${uploader} or a workspace owner can change it.`
      : 'Managers can edit assets they uploaded. Only the uploader or a workspace owner can change this one.';
  }
  return `Only ${uploader ? `the uploader (${uploader})` : 'the uploader'} or a workspace owner can change this asset.`;
}
