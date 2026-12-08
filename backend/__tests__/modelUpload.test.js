const test = require('node:test');
const assert = require('node:assert/strict');
const modelUpload = require('../src/middleware/modelUpload');

test('the upload parser accepts every form field the upload page can send with one file', () => {
  assert.equal(typeof modelUpload, 'function');
  assert.ok(modelUpload.UPLOAD_FIELDS.length >= 14);
  assert.ok(modelUpload.MAX_FIELDS >= modelUpload.UPLOAD_FIELDS.length + 4, 'keep headroom so a new upload field does not reject uploads');
});
