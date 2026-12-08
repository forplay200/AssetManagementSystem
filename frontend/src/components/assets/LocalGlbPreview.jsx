import { lazy, Suspense, useMemo, useState } from 'react';
import { Box } from 'lucide-react';

const ThreeModelPreview = lazy(() => import('./ThreeModelPreview'));

export default function LocalGlbPreview({ file, disabled }) {
  const [open, setOpen] = useState(false);
  const localPackage = useMemo(() => ({ source: file }), [file]);
  const info = useMemo(() => ({ originalname: file.name }), [file]);
  return <div className="mt-4 space-y-3">
    <button type="button" className="secondary-button" disabled={disabled} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <Box size={15} />{open ? 'Hide model preview' : 'Preview model'}
    </button>
    {open && <Suspense fallback={<p className="text-sm text-zinc-400">Loading model viewer…</p>}>
      <ThreeModelPreview localPackage={localPackage} info={info} />
    </Suspense>}
  </div>;
}
