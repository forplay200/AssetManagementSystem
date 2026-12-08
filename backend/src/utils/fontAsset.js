const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

const FONT_MAX_BYTES = 20 * 1024 * 1024;
const FONT_MIME = Object.freeze({ ttf: 'font/ttf', otf: 'font/otf' });
const fontFormat = name => /\.(ttf|otf)$/i.exec(name || '')?.[1].toLowerCase() || null;
const invalidFont = (message, status = 400) => Object.assign(new Error(message), { status, code: 'INVALID_FONT' });
const run = promisify(execFile);
let active = 0;

async function inspectFont(file, format, size) {
  if (size > FONT_MAX_BYTES) throw invalidFont('Font files must be 20 MiB or smaller.');
  if (active >= 2) throw invalidFont('Font validation is busy. Try again shortly.', 503);
  active++;
  try {
    const { stdout } = await run(process.execPath, ['--max-old-space-size=128', path.join(__dirname, 'fontInspector.js'), file, format], {
      timeout: 6000, maxBuffer: 768 * 1024, windowsHide: true,
    });
    const result = JSON.parse(stdout);
    if (result.error) throw invalidFont(result.error);
    return result.technical;
  } catch (error) {
    if (error.status) throw error;
    throw invalidFont('The font could not be validated within the parsing limits.');
  } finally { active--; }
}

module.exports = { FONT_MAX_BYTES, FONT_MIME, fontFormat, inspectFont };
