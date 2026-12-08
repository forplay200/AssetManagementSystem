import { Box, FileAudio, FileCode2, FileJson, FileText, Image, Film, Type } from 'lucide-react';
import { assetType } from '../../utils/formatters';

const icons = { Image, Video: Film, Audio: FileAudio, Scripts: FileCode2, 'Data & Configuration': FileJson, Documents: FileText, Fonts: Type, '3D Model': Box, Asset: Box };

export default function AssetTypeIcon({ asset, size = 28 }) {
  const type = assetType(asset);
  const Icon = icons[type];
  return <Icon size={size} strokeWidth={1.5} />;
}
