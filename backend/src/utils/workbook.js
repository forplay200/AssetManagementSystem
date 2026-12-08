const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { stat } = require('node:fs/promises');
const path = require('node:path');

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const isWorkbook = record => /\.xlsx$/i.test(record?.originalname || record?.originalName || '');
const previewKey = source => /^[a-f0-9-]{36}\.xlsx$/i.test(source) ? `workbook-derived/${source}/preview.json` : null;
const derivedKeys = record => {
  const key = previewKey(record.filename || record.fileName);
  return isWorkbook(record) && key ? [key] : [];
};
const derivedSource = key => /^workbook-derived\/([a-f0-9-]{36}\.xlsx)\/preview\.json$/i.exec(key)?.[1] || key;
const run = promisify(execFile);
let active = 0;

async function inspectWorkbook(source) {
  if (active >= 2) throw Object.assign(new Error('Workbook processing is busy. Try again shortly.'), { status: 503 });
  const file = source + '.preview.json';
  const python = process.env.WORKBOOK_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const args = ['-I', path.join(__dirname, '../../scripts/workbook_preview.py'), source, file];
  const limited = process.platform === 'linux';
  active++;
  try {
    const { stdout } = await run(limited ? 'prlimit' : python, limited
      ? ['--as=805306368', '--cpu=35', '--fsize=16777216', '--nofile=48', '--', python, ...args] : args,
    { windowsHide: true, timeout: 40000, maxBuffer: 65536, env: { ...process.env, OPENBLAS_NUM_THREADS: '1' } });
    const { technical, error } = JSON.parse(stdout);
    if (!technical) throw Object.assign(new Error(error), { status: 400 });
    return { technical, derivatives: [{ kind: 'preview', file, mime: 'application/json', size: (await stat(file)).size }] };
  } catch (error) {
    if (error.status) throw error;
    if (error.code === 'ENOENT' || /No module named/.test(error.stderr || '')) {
      throw Object.assign(new Error('Workbook processing is unavailable on this server.'), { status: 503 });
    }
    throw Object.assign(new Error('The workbook exceeds the processing limits or cannot be read.'), { status: 400 });
  } finally { active--; }
}

module.exports = { MIME, isWorkbook, previewKey, derivedKeys, derivedSource, inspectWorkbook };
