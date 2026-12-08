import { formatBytes } from '../../utils/formatters';

export default function AssetTechnicalInfo({ technical }) {
  if (!technical?.format) return null;
  const details = [['Format', technical.format.toUpperCase()]];
  if (technical.type === 'audio') {
    details.push(['Codec', technical.codec], ['Duration', `${technical.durationSeconds.toFixed(2)} s`],
      ['Sample rate', `${technical.sampleRate.toLocaleString()} Hz`], ['Channels', technical.channels]);
  } else if (technical.type === 'image') {
    details.push(['Dimensions', `${technical.width} × ${technical.height}`], ['Bit depth', technical.depth],
      ['Encoding', technical.rle ? 'RLE' : 'Uncompressed'], ['Texture use', technical.textureUsage]);
  } else if (technical.type === 'model') {
    details.push(['Mesh primitives', technical.meshCount], ['Vertices', technical.vertexCount], ['Triangles', technical.triangleCount],
      ['Skin', technical.hasSkin ? 'Included' : 'None'], ['Animation clips', technical.animations.length]);
  } else if (technical.type === 'text') {
    details.push(['File extension', '.' + technical.extension], ['Encoding', technical.encoding],
      ['File size', formatBytes(technical.byteCount) + ' · ' + technical.byteCount.toLocaleString() + ' bytes']);
  } else if (technical.type === 'psd') {
    details.push(['Canvas', `${technical.width} × ${technical.height} px`], ['Color', `${technical.colorMode} · ${technical.bitDepth} bits/channel`],
      ['Layers', technical.layerCount], ['Groups', technical.groupCount], ['Saved composite', technical.hasComposite ? 'Yes' : 'No'],
      ['Embedded thumbnail', technical.hasThumbnail ? 'Yes' : 'No'],
      ['Preview', technical.preview?.status === 'ready' ? (technical.preview.source === 'embedded_composite' ? 'Saved composite' : 'Thumbnail only') :
        technical.preview?.status === 'failed' ? 'Processing failed' : 'Unavailable']);
  } else if (technical.type === 'workbook') {
    details.push(['Visible worksheets', technical.visibleSheetCount]);
  } else if (technical.type === 'pdf') {
    details.push(['Pages', technical.pageCount], ['PDF version', technical.pdfVersion],
      ['First page size', technical.firstPageWidth && `${Math.round(technical.firstPageWidth)} × ${Math.round(technical.firstPageHeight)} pt`]);
  } else if (technical.type === 'font') {
    details.push(['Outline', technical.outline], ['Family', technical.family], ['Style', technical.style],
      ['Full name', technical.fullName], ['PostScript name', technical.postScriptName], ['Weight class', technical.weightClass],
      ['Italic', technical.italic == null ? null : technical.italic ? 'Yes' : 'No'],
      ['Glyphs', technical.glyphCount], ['Mapped Unicode characters', technical.unicodeCount]);
  }
  return <details className="panel p-4">
    <summary className="cursor-pointer text-sm font-semibold text-zinc-200">Technical information</summary>
    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-zinc-400">
      {details.map(([label, value]) => <div key={label} className="min-w-0"><dt>{label}</dt><dd className="mt-1 text-zinc-200 [overflow-wrap:anywhere]">{value ?? 'Unknown'}</dd></div>)}
    </dl>
    {technical.type === 'model' && <p className="mt-3 text-xs text-zinc-400">Geometry counts include each instance in the default scene.</p>}
  </details>;
}
