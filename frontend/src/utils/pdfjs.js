// PDF.js is loaded only when a PDF preview opens. Requires pdfjs-dist >= 4.2.67
// (CVE-2024-4367). The worker and data files are copied unchanged to public/pdfjs/ by
// scripts/copy-pdf-worker.js (run before start/build) and served from the same origin.
import { AnnotationMode, getDocument, GlobalWorkerOptions, version } from 'pdfjs-dist';

const base = `${process.env.PUBLIC_URL || ''}/pdfjs/`;
GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs?v=${version}`;

export function openPdf(data) {
  // XFA forms and annotations stay off and PDF scripts are never run: the viewer shows page content only.
  // CMaps and standard font data let pages with non-embedded fonts (for example CJK text) render.
  return getDocument({ data, enableXfa: false, stopAtErrors: false, disableAutoFetch: true,
    cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`, iccUrl: `${base}iccs/` });
}

export { AnnotationMode };
