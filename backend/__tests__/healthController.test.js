const test = require('node:test');
const assert = require('node:assert/strict');

let liveness = 'offline';

function mockModule(modulePath, exports) {
  const resolved = require.resolve(modulePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

mockModule('../src/models', { sequelize: { async authenticate() {} } });
mockModule('../src/redisClient', { async ping() { return 'PONG'; } });
mockModule('../src/utils/minioClient', { minioClient: { async bucketExists() { return true; } } });
mockModule('../src/services/systemHealth', { async workerLiveness() { return liveness; } });
const controller = require('../src/controllers/healthController');

function response() {
  return { statusCode: 200, payload: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.payload = payload; return this; } };
}

test('an offline AI worker is reported without making the API unhealthy', async () => {
  liveness = 'offline';
  const res = response();
  await controller.getHealth({}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.status, 'ok');
  assert.deepEqual(res.payload.ai, { worker: 'offline' });
});

test('an online AI worker is reported as online', async () => {
  liveness = 'online';
  const res = response();
  await controller.getHealth({}, res);
  assert.deepEqual(res.payload.ai, { worker: 'online' });
});
