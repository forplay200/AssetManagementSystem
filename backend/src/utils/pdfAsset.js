const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// PDF parsing uses pypdfium2 in a separate, resource-limited Python process so a
// hostile document cannot block or exhaust the Node request thread.
const PDF_MIME = 'application/pdf';
const MAX_PAGES = 500;
const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'pdf_inspect.py');
const ERRORS = {
  encrypted: ['PDF_ENCRYPTED', 'Password-protected or encrypted PDFs are not supported. Save an unencrypted copy and try again.'],
  too_many_pages: ['PDF_TOO_MANY_PAGES', `PDFs can have at most ${MAX_PAGES} pages.`],
  empty: ['PDF_EMPTY', 'This PDF has no pages.'],
  unreadable: ['PDF_INVALID', 'This file could not be opened as a PDF.'],
};
let active = 0;
const waiting = [];

function fail(code, message, status = 400) { return Object.assign(new Error(message), { status, code }); }
const isPdfAsset = asset => asset?.mimetype === PDF_MIME || /\.pdf$/i.test(asset?.originalname || asset?.originalName || '');

function run(args, timeout) {
  let binary = process.env.PDF_PYTHON || 'python3';
  let argv = ['-I', SCRIPT, ...args];
  if (process.platform === 'linux' && process.env.PDF_PRLIMIT !== 'false') {
    argv = ['--as=1073741824', '--cpu=30', '--fsize=33554432', '--nofile=32', '--', binary, ...argv];
    binary = 'prlimit';
  }
  return new Promise((resolve, reject) => execFile(binary, argv, { timeout, maxBuffer: 256 * 1024, windowsHide: true }, (error, stdout) => {
    if (error) {
      return reject(error.code === 'ENOENT'
        ? fail('PDF_VALIDATION_UNAVAILABLE', 'PDF validation is unavailable on this server.', 503)
        : fail('PDF_INVALID', 'This PDF could not be processed within the supported limits.'));
    }
    try { resolve(JSON.parse(stdout)); } catch { reject(fail('PDF_INVALID', 'This file could not be opened as a PDF.')); }
  }));
}

// At most two PDF helper processes run at once. A short queue absorbs bursts such as a
// library page requesting several thumbnails; beyond it the request is refused as busy.
async function bounded(task) {
  if (active >= 2) {
    if (waiting.length >= 8) throw fail('PDF_VALIDATION_BUSY', 'PDF processing is busy. Try again shortly.', 503);
    await new Promise(resolve => waiting.push(resolve));
  }
  active++;
  try { return await task(); } finally { active--; waiting.shift()?.(); }
}

async function hasPdfHeader(file) {
  const handle = await fs.open(file, 'r');
  try {
    const header = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return header.subarray(0, bytesRead).includes('%PDF-');
  } finally { await handle.close(); }
}

async function inspectPdf(file, size) {
  if (!(size > 0)) throw fail('PDF_EMPTY', 'The PDF file is empty.');
  // The header check rejects renamed files before starting a parser process.
  if (!await hasPdfHeader(file)) throw fail('PDF_INVALID', 'This file is not a PDF; renaming a file does not convert it.');
  const result = await bounded(() => run(['inspect', file, String(MAX_PAGES)], 30000));
  if (!result?.ok) {
    const [code, message] = ERRORS[result?.error] || ERRORS.unreadable;
    throw fail(code, message);
  }
  if (!Number.isInteger(result.pageCount) || result.pageCount < 1 || result.pageCount > MAX_PAGES) throw fail(...ERRORS.unreadable);
  return { type: 'pdf', format: 'pdf', pageCount: result.pageCount, pdfVersion: result.pdfVersion || null,
    firstPageWidth: result.firstPageWidth, firstPageHeight: result.firstPageHeight,
    ...(result.title && { title: result.title }), ...(result.author && { author: result.author }) };
}

// Renders page 1 for list thumbnails; the caller resizes and caches the PNG.
async function renderPdfFirstPage(bytes) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aether-pdf-'));
  const source = path.join(directory, crypto.randomUUID() + '.pdf');
  const target = path.join(directory, 'page-1.png');
  try {
    await fs.writeFile(source, bytes);
    const result = await bounded(() => run(['thumbnail', source, target], 20000));
    if (!result?.ok) throw fail('PDF_THUMBNAIL_UNAVAILABLE', 'This PDF does not have a thumbnail.', 422);
    return await fs.readFile(target);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

module.exports = { PDF_MIME, MAX_PAGES, isPdfAsset, inspectPdf, renderPdfFirstPage };
