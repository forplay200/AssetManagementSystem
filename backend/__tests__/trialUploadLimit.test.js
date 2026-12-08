const test = require('node:test');
const assert = require('node:assert/strict');

const KEYS = ['PUBLIC_TRIAL_ENABLED', 'TRIAL_UPLOADS_PER_15_MIN'];

test('a trial upload allowance of 0 lets every upload through without counting', async t => {
  const previous = Object.fromEntries(KEYS.map(key => [key, process.env[key]]));
  t.after(() => { for (const key of KEYS) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } });
  process.env.PUBLIC_TRIAL_ENABLED = 'true';
  process.env.TRIAL_UPLOADS_PER_15_MIN = '0';
  const middleware = require('../src/middleware/trialUploadLimit');
  let passed = false;
  const res = { status() { throw new Error('the upload should not be rejected'); }, setHeader() {} };
  await middleware({ user: { id: 7 } }, res, () => { passed = true; });
  assert.equal(passed, true);
});
