const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');

const PSD_MIME = 'image/vnd.adobe.photoshop';
const PROCESSOR = 'psd-v1';
const isPsdAsset = asset => asset?.mimetype === PSD_MIME || asset?.mimeType === PSD_MIME ||
  /\.psd$/i.test(asset?.originalname || asset?.originalName || '');
const sourceOf = record => record.filename || record.fileName;
const validKey = key => typeof key === 'string' && /^[a-f0-9-]{36}\.psd$/i.test(key);
const derivedKey = (key, kind) => validKey(key) ? `psd-derived/${key}/${kind === 'preview' ? 'preview.png' : 'layers.json'}` : null;
const derivedSource = key => /^psd-derived\/([a-f0-9-]{36}\.psd)\/(?:preview\.png|layers\.json)$/i.exec(key)?.[1] || key;
const technicalOf = record => {
  const technical = record?.metadata?.technical;
  return isPsdAsset(record) && technical?.type === 'psd' && technical.sourceContentVersionId &&
    technical.sourceContentVersionId === record.contentVersionId ? technical : null;
};
const derivedKeys = record => {
  const technical = technicalOf(record), source = sourceOf(record);
  return technical && validKey(source) ? [derivedKey(source, 'layers'), ...(technical.preview?.status === 'ready' ? [derivedKey(source, 'preview')] : [])] : [];
};
const canAnalyze = record => {
  const preview = technicalOf(record)?.preview;
  return preview?.status === 'ready' && preview.source === 'embedded_composite' && preview.visible === true;
};
const errors = {
  size: 'PSD files must be 50 MiB or smaller.',
  invalid: 'This PSD is damaged, incomplete, or does not have a valid Photoshop header.',
  version: 'Only standard PSD files are supported. PSB files are not supported.',
  variant: 'Only RGB PSD files with 8 bits per channel are supported.',
  canvas: 'PSD canvases must fit within 16,777,216 pixels and 16,384 pixels per side.',
  structure: 'The PSD exceeds the supported layer or structural limits (1,000 nodes and 32 group levels).',
};
const error = (message, status = 400, code = 'INVALID_PSD') => Object.assign(new Error(message), { status, code });
const run = promisify(execFile);
let active = 0;

async function inspectPsd(source, size) {
  if (!source || !(size > 0) || size > 50 * 1024 * 1024) throw error(size > 0 ? errors.size : errors.invalid);
  if (active >= 2) throw error('PSD processing is busy. Try again shortly.', 503, 'PSD_BUSY');
  const preview = source + '.preview.png', layers = source + '.layers.json';
  const python = process.env.PSD_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const args = ['-I', path.join(__dirname, '..', '..', 'scripts', 'psd_inspect.py'), source, preview, layers];
  active++;
  try {
    const limited = process.platform === 'linux';
    const { stdout } = await run(limited ? 'prlimit' : python, limited
      ? ['--as=1073741824', '--cpu=55', '--fsize=25165824', '--nofile=48', '--', python, ...args] : args,
    { timeout: 60000, maxBuffer: 64 * 1024, windowsHide: true, env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' } });
    const result = JSON.parse(stdout);
    if (!result.technical) throw error(errors[result.error] || errors.invalid);
    const outputs = [['layers', layers, 'application/json'], ...(result.technical.preview.status === 'ready' ? [['preview', preview, 'image/png']] : [])];
    const derivatives = await Promise.all(outputs.map(async ([kind, file, mime]) => ({ kind, file, mime, size: (await fs.stat(file)).size })));
    return { technical: result.technical, derivatives };
  } catch (e) {
    if (e.status) throw e;
    if (e.code === 'ENOENT' || /No module named/.test(e.stderr || '')) throw error('PSD validation is unavailable on this server.', 503, 'PSD_UNAVAILABLE');
    throw error('The PSD could not be validated within the processing limits.');
  } finally { active--; }
}

module.exports = { PSD_MIME, PROCESSOR, isPsdAsset, sourceOf, derivedKey, derivedSource, derivedKeys, technicalOf, canAnalyze, inspectPsd, error };
