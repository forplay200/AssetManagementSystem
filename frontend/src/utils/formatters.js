import { isWorkbook, textFormat, textTypeLabel } from './textAssets';
import { isFontAsset } from './fontAssets';

export function formatBytes(bytes = 0) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) === 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  const exponent = Math.min(Math.floor(Math.log(Number(bytes)) / Math.log(1024)), units.length - 1);
  return `${(Number(bytes) / 1024 ** exponent).toFixed(exponent ? 1 : 0)} ${units[exponent]}`;
}

export function formatDate(value) {
  if (!value) return 'Unknown date';
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(value));
}

export function formatDateTime(value, timeStyle = 'short') {
  if (!value) return 'Unknown time';
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle }).format(new Date(value));
}

export function assetType(info = {}) {
  if (isWorkbook(info)) return 'Data & Configuration';
  const format = textFormat(info);
  if (format) return textTypeLabel(format);
  if (isFontAsset(info)) return 'Fonts';
  const mime = (info.mimetype || '').toLowerCase();
  if (mime === 'application/pdf' || /\.pdf$/i.test(info.originalname || '')) return 'Documents';
  if (mime.startsWith('video/')) return 'Video';
  if (mime.startsWith('image/')) return 'Image';
  if (mime.startsWith('audio/')) return 'Audio';
  if (mime.startsWith('model/') || /\.(obj|fbx|glb|blend)$/i.test(info.originalname || '')) return '3D Model';
  return 'Asset';
}
