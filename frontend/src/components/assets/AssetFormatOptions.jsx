import { assetTypeOptions } from '../../utils/textAssets';
import { isPngFilename } from '../../utils/spriteSheet';
import SpriteSheetFields from './SpriteSheetFields';

export const acceptedAssetExtensions = assetTypeOptions.flatMap(([, , extensions]) => extensions);
export const isAudioFilename = filename => /\.(mp3|wav|ogg|m4a)$/i.test(filename || '');

export function AudioContentSelect({ value, onChange, disabled }) {
  return <label className="block">
    <span className="label">Audio content</span>
    <select className="input mt-2 w-full" value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
      <option value="auto">Auto</option>
      <option value="speech">Speech / Mixed</option>
      <option value="music">Music / Sound effects</option>
    </select>
  </label>;
}

export default function AssetFormatOptions({ filename, file, audioContentMode, setAudioContentMode, textureUsage, setTextureUsage, sprite, disabled }) {
  if (isPngFilename(filename) && sprite) return <SpriteSheetFields {...sprite} disabled={disabled} image={file ? { key: `${file.name}:${file.size}:${file.lastModified}`, name: file.name, load: () => Promise.resolve(file) } : undefined} />;
  if (isAudioFilename(filename)) return <AudioContentSelect value={audioContentMode} onChange={setAudioContentMode} disabled={disabled} />;
  if (!/\.tga$/i.test(filename || '')) return null;
  return <TextureUsageSelect value={textureUsage} onChange={setTextureUsage} disabled={disabled} />;
}

export function TextureUsageSelect({ value, onChange, disabled }) {
  return <label className="block">
    <span className="label">Texture use</span>
    <select className="input mt-2 w-full" value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
      <option value="unspecified">Unspecified</option>
      <option value="color">Color</option>
      <option value="normal">Normal</option>
      <option value="roughness">Roughness</option>
      <option value="metallic">Metallic</option>
      <option value="mask">Mask</option>
    </select>
  </label>;
}
