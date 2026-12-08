const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { Transform, pipeline } = require('stream');
const { fontFormat, FONT_MAX_BYTES } = require('../utils/fontAsset');

const MB = 1024 * 1024;
const storage = {
  _handleFile(req, file, callback) {
    const filename = crypto.randomUUID();
    const target = path.join(req.uploadDirectory, filename);
    // Candidate video extensions may reach 100 MiB; prepareUpload verifies content
    // before persistence. Other main files and all companions keep their quotas.
    const candidateVideo = /\.(mp4|webm|mov)$/i.test(file.originalname);
    const candidateFont = file.fieldname === 'asset' && fontFormat(file.originalname);
    const limit = file.fieldname === 'asset' ? (candidateFont ? FONT_MAX_BYTES : (candidateVideo ? 100 : 50) * MB) : file.fieldname === 'materials' ? 2 * MB : 10 * MB;
    let size = 0;
    const counter = new Transform({ transform(chunk, encoding, done) {
      size += chunk.length; req.uploadBytes = (req.uploadBytes || 0) + chunk.length;
      if (size > limit || req.uploadBytes > 100 * MB) return done(new Error(req.uploadBytes > 100 * MB ? 'The complete package exceeds 100 MB.' : candidateFont ? 'Font files must be 20 MiB or smaller.' : file.originalname + ' exceeds its upload limit.'));
      done(null, chunk);
    } });
    pipeline(file.stream, counter, fs.createWriteStream(target, { flags: 'wx' }), error => callback(error, { destination: req.uploadDirectory, filename, path: target, size }));
  },
  _removeFile(req, file, callback) { fs.unlink(file.path, callback); }
};
// Text fields the upload page can send with one file: sourceName, spriteSheet, metadata, folderId, displayName, namePrefix,
// nameSuffix, resourcePaths, bindings, geometryOnly, reuseSource, expectedFilename, audioContentMode and textureUsage (14).
// The limit leaves room for a few more; each field is still capped by fieldSize.
const UPLOAD_FIELDS = ['sourceName', 'spriteSheet', 'metadata', 'folderId', 'displayName', 'namePrefix', 'nameSuffix',
  'resourcePaths', 'bindings', 'geometryOnly', 'reuseSource', 'expectedFilename', 'audioContentMode', 'textureUsage'];
const MAX_FIELDS = 24;
const parser = multer({ storage, limits: { fileSize: 100 * MB + 1, files: 33, fields: MAX_FIELDS, fieldSize: 128 * 1024 } })
  .fields([{ name: 'asset', maxCount: 1 }, { name: 'materials', maxCount: 32 }, { name: 'textures', maxCount: 32 }]);

module.exports = modelUpload;
module.exports.UPLOAD_FIELDS = UPLOAD_FIELDS;
module.exports.MAX_FIELDS = MAX_FIELDS;

async function modelUpload(req, res, next) {
  try {
    req.uploadDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aether-model-'));
    const clean = () => fs.promises.rm(req.uploadDirectory, { recursive: true, force: true }).catch(() => {});
    res.once('finish', clean);
    res.once('close', clean);
    parser(req, res, async error => {
      if (error) { await clean(); return res.status(400).json({ message: error.code === 'LIMIT_FILE_SIZE' ? 'A file exceeds the 100 MiB parser limit (non-video main files: 50 MiB).'
        : error.code === 'LIMIT_FIELD_COUNT' ? 'The upload sent more form fields than this server accepts. Refresh the page and try again.' : 'Upload rejected: ' + error.message }); }
      const files = Object.values(req.files || {}).flat();
      if (files.reduce((sum, file) => sum + file.size, 0) > 100 * MB) {
        await clean(); return res.status(400).json({ message: 'The complete model package exceeds 100 MB.' });
      }
      req.file = req.files?.asset?.[0];
      next();
    });
  } catch (error) { next(error); }
}
