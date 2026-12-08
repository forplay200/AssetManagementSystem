import { viewOnlyReason } from './assetPermissions';

test('the view-only reason names the real rule for each role', () => {
  const asset = { uploaderName: 'Aria' };
  expect(viewOnlyReason({ teamRole: 'workspaceManager' }, asset)).toBe('Managers can edit assets they uploaded. This one was uploaded by Aria, so only Aria or a workspace owner can change it.');
  expect(viewOnlyReason({ teamRole: 'collaborator' }, asset)).toBe('Collaborators can view and comment. Only the uploader or a workspace owner can change assets.');
  expect(viewOnlyReason({ teamRole: 'workspaceManager' }, {})).toBe('Managers can edit assets they uploaded. Only the uploader or a workspace owner can change this one.');
  expect(viewOnlyReason(null, asset)).toBe('Only the uploader (Aria) or a workspace owner can change this asset.');
});
