const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function mockModule(modulePath, exports) {
  const resolved = require.resolve(modulePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

function routeSignatures(router) {
  return router.stack.filter((layer) => layer.route).flatMap((layer) => Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${layer.route.path}`));
}

test('mounts password recovery routes', () => {
  mockModule('../src/controllers/authController', { register() {}, login() {}, forgotPassword() {}, resetPassword() {}, logout() {} });
  mockModule('../src/middleware/auth', (_req, _res, next) => next());
  const router = require('../src/routes/auth');
  const signatures = routeSignatures(router);
  assert.ok(signatures.includes('POST /forgot-password'));
  assert.ok(signatures.includes('POST /reset-password'));
});

test('user router exposes protected System Administration routes and is mounted by the app', () => {
  mockModule('../src/controllers/userController', { getAllUsers() {}, getUserById() {}, updateAccountStatus() {}, deactivationImpact() {}, accountHistory() {}, workspacesWithoutActiveOwner() {} });
  mockModule('../src/middleware/auth', (_req, _res, next) => next());
  const router = require('../src/routes/users');
  const signatures = routeSignatures(router);
  assert.deepEqual(signatures.sort(), ['GET /', 'GET /:id', 'GET /:id/deactivation-impact', 'GET /:id/audit-events', 'PATCH /:id/status'].sort());
  const adminSignatures = routeSignatures(require('../src/routes/admin'));
  assert.deepEqual(adminSignatures.sort(), ['GET /system-health', 'GET /workspaces/without-active-owner']);
  const indexSource = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
  assert.match(indexSource, /app\.use\('\/api\/users', apiLimiter, userRoutes\)/);
  assert.match(indexSource, /app\.use\('\/api\/admin', apiLimiter, require\('\.\/routes\/admin'\)\)/);
});

test('asset router exposes the backward-compatible replacement upload route', () => {
  const routeSource = fs.readFileSync(path.join(__dirname, '../src/routes/assets.js'), 'utf8');
  assert.match(routeSource, /const workspaceAuth = \[auth, denySystemAdministrator, requireWorkspace\]/);
  assert.match(routeSource, /workspaceAssetAccess/);
  assert.match(routeSource, /router\.post\('\/:id\/ai-result', internalAiAuth, storeAiResult\)/);
  assert.match(routeSource, /router\.get\('\/:id\/info', internalAiAuth, getAssetInfo\)/);
  assert.match(routeSource, /router\.post\('\/:id\/versions\/upload'.*assetWriteAccess, trialUploadLimit, modelUpload, uploadNewVersion\)/);
  assert.match(routeSource, /router\.post\('\/:id\/versions'.*createVersion\)/);
});

test('team router exposes onboarding and owner-management routes', () => {
  const routeSource = fs.readFileSync(path.join(__dirname, '../src/routes/teams.js'), 'utf8');
  assert.match(routeSource, /router\.post\('\/'/);
  assert.match(routeSource, /router\.post\('\/join'/);
  assert.match(routeSource, /router\.get\('\/current'/);
  assert.match(routeSource, /router\.patch\('\/current\/members\/:userId'/);
  assert.match(routeSource, /router\.delete\('\/current\/members\/:userId'/);
  const indexSource = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
  assert.match(indexSource, /app\.use\('\/api\/teams', apiLimiter, teamRoutes\)/);
});

test('comment router exposes workspace-protected edit and delete routes', () => {
  mockModule('../src/controllers/commentsController', { updateComment() {}, deleteComment() {} });
  mockModule('../src/middleware/auth', (_req, _res, next) => next());
  mockModule('../src/middleware/requireWorkspace', (_req, _res, next) => next());
  mockModule('../src/middleware/rbac', { authorizePermission: () => (_req, _res, next) => next(), denySystemAdministrator: (_req, _res, next) => next() });
  const router = require('../src/routes/comments');
  assert.deepEqual(routeSignatures(router).sort(), ['DELETE /:id', 'PUT /:id']);
  const indexSource = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
  assert.match(indexSource, /app\.use\('\/api\/comments', apiLimiter, commentRoutes\)/);
});
