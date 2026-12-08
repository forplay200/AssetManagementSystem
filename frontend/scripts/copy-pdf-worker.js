// Copies the PDF.js worker and its data files (CMaps for CJK and other non-embedded fonts,
// standard font data, WASM image decoders, ICC profiles) into public/pdfjs/ unchanged.
// Bundling the worker through the CRA/Babel pipeline rewrites the module and breaks it.
const fs = require('node:fs');
const path = require('node:path');

const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
const target = path.join(__dirname, '..', 'public', 'pdfjs');
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
fs.copyFileSync(path.join(root, 'build', 'pdf.worker.min.mjs'), path.join(target, 'pdf.worker.min.mjs'));
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  fs.cpSync(path.join(root, folder), path.join(target, folder), { recursive: true });
}
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(target, 'LICENSE'));
console.log(`Copied PDF.js ${require('pdfjs-dist/package.json').version} worker and data files to public/pdfjs/.`);
