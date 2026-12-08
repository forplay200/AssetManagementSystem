import { searchCoverage } from '../../utils/pdfAssets';

const labels = {
  videoTags: 'Video tag', imageTags: 'Image tag', semanticTags: 'Visual tag',
  modelTags: 'Model tag', audioTags: 'Audio tag', keywords: 'Keyword', transcript: 'Transcript', summary: 'Summary',
};
const kindLabels = { name: 'Name', metadata: 'Metadata', tag: 'Tag', ai: 'AI metadata', document: 'Document' };

// Highlights a server-provided range as plain text; extracted PDF text is never rendered as HTML.
function Highlighted({ value, range }) {
  if (!Array.isArray(range) || range[0] < 0 || range[0] + range[1] > value.length) return value;
  // Start shortly before the hit so the highlighted text survives single-line truncation.
  const start = range[0] > 24 ? range[0] - 24 : 0;
  return <>{start ? '…' : ''}{value.slice(start, range[0])}<mark className="rounded-sm bg-violet-400/25 px-0.5 text-violet-100">{value.slice(range[0], range[0] + range[1])}</mark>{value.slice(range[0] + range[1])}</>;
}

export default function AssetMatch({ asset }) {
  const [match] = asset.matches || [];
  if (!match) return null;
  const remaining = (asset.matchCount || 1) - 1;
  const label = match.kind === 'document' ? `Document p. ${match.pageNumber}` : labels[match.field] || kindLabels[match.kind];
  const description = [label, match.value].filter(Boolean).join(' · ');
  return <span className="asset-match">
    <span className="truncate" title={[description, searchCoverage(asset)].filter(Boolean).join(' — ')}>{match.kind === 'document' && match.value ? <>{label} · <Highlighted value={match.value} range={match.highlight} /></> : description}</span>
    {remaining > 0 && <span className="shrink-0" aria-label={`${remaining} more matches`}>+{remaining}</span>}
  </span>;
}
