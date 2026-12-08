import { AlertTriangle, CheckCircle2, ChevronDown, Info, LoaderCircle } from 'lucide-react';

const STEPS = [
  ['Secure file storage', 'Stored in the protected object repository.'],
  ['AI metadata extraction', 'Tags and keywords are generated asynchronously.'],
  ['Search indexing', 'The asset becomes available to your team.'],
];

const REQUIREMENTS = [
  ['batch', 'Several files or a folder', 'Select several files at once (hold Ctrl or Shift), or drag files or a whole folder onto the page. Each file becomes its own asset with the metadata you enter, and files upload one at a time. Use Settings on a file for its sprite sheet grid, model materials and textures, audio content or texture use. An OBJ dropped with its MTL picks up the MTL and the textures it names automatically. Hidden and system files are left out, and unsupported files are listed as skipped.'],
  ['video', 'Video', 'MP4 with 8-bit H.264 (Baseline/Main/High, level ≤ 4.2) and AAC-LC audio; WebM with VP8 / 8-bit VP9 profile 0 and Opus / Vorbis audio; or MOV with H.264 and AAC audio, like MP4. Audio is optional, up to two channels. Up to 100 MiB, 180 seconds, 1920 × 1080 in either orientation, 60 fps and square pixels. Transparent/HDR video and unknown duration are unsupported. Other codecs need re-exporting. AI video suggestions require review.'],
  ['model', '3D models', 'Use a self-contained GLB with embedded PNG or JPEG textures. OBJ and FBX packages can include an MTL material file and PNG, JPEG or TGA textures. Blender (.blend) files are stored as source files: they show the thumbnail Blender saved in the file, with no 3D preview or AI tagging, so upload a GLB export as well.'],
  ['image', 'Images', 'TGA works as an image or as an OBJ/FBX companion texture.'],
  ['audio', 'Audio', 'OGG audio must use Vorbis, and M4A audio must use AAC.'],
  ['fonts', 'Fonts', 'TTF and OTF files up to 20 MiB.'],
  ['documents', 'Documents', 'PDFs must be unencrypted, up to 500 pages and 50 MiB.'],
  ['data', 'Excel workbooks', 'Upload a standard, unencrypted .xlsx up to 50 MiB. Preview up to 32 visible worksheets, with up to 200 rows and 50 columns per sheet. English sheet names, headings and cell text can produce AI tag suggestions.'],
];

const TONES = {
  idle: ['border-white/[0.08] bg-white/[0.03] text-zinc-400', Info],
  warning: ['border-amber-400/20 bg-amber-400/[0.08] text-amber-200', AlertTriangle],
  ready: ['border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200', CheckCircle2],
  busy: ['border-violet-400/20 bg-violet-400/[0.08] text-violet-200', LoaderCircle],
};

export default function UploadGuide({ activeGroup, status }) {
  const [toneClass, Icon] = TONES[status.tone] || TONES.idle;
  return (
    <aside className="panel h-fit overflow-hidden">
      <div className="p-4">
        <div role="status" className={`flex items-start gap-2 rounded border p-3 text-xs leading-5 ${toneClass}`}>
          <Icon size={15} className={`mt-0.5 shrink-0 ${status.tone === 'busy' ? 'animate-spin' : ''}`} aria-hidden="true" />
          {status.message}
        </div>
      </div>
      <div className="border-t border-white/[0.08] p-5">
        <h2 className="font-display text-sm font-semibold text-zinc-100">What happens next</h2>
        <ol className="mt-4 space-y-4">
          {STEPS.map(([title, detail], index) => (
            <li key={title} className="flex gap-3">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded border border-white/10 bg-zinc-900 font-mono text-xs text-zinc-400">0{index + 1}</span>
              <div><p className="text-sm text-zinc-300">{title}</p><p className="mt-1 text-xs leading-5 text-zinc-400">{detail}</p></div>
            </li>
          ))}
        </ol>
      </div>
      <div className="border-t border-white/[0.08] p-5">
        <h2 className="font-display text-sm font-semibold text-zinc-100">Format requirements</h2>
        <p className="mt-1 text-xs leading-5 text-zinc-500">Formats with extra rules. The one that matches your file opens automatically.</p>
        <div className="mt-3 divide-y divide-white/[0.06] border-y border-white/[0.06]">
          {REQUIREMENTS.map(([id, label, detail]) => (
            <details key={`${id}-${activeGroup === id}`} open={activeGroup === id} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2.5 text-sm text-zinc-300 transition hover:text-zinc-100 [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-2">{label}{activeGroup === id && <span className="rounded-full border border-violet-400/20 bg-violet-400/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-violet-300">{id === 'batch' ? 'Your files' : 'Your file'}</span>}</span>
                <ChevronDown size={14} className="shrink-0 text-zinc-500 transition group-open:rotate-180" aria-hidden="true" />
              </summary>
              <p className="pb-3 text-xs leading-5 text-zinc-400">{detail}</p>
            </details>
          ))}
        </div>
      </div>
    </aside>
  );
}
