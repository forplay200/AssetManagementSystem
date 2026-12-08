export const isPsdAsset = ({ originalname, filename, mimetype, technical } = {}) =>
  mimetype === 'image/vnd.adobe.photoshop' || technical?.type === 'psd' || /\.psd$/i.test(originalname || filename || '');

export function psdAnalysisAvailability(technical) {
  const preview = technical?.preview;
  if (preview?.status === 'failed') return 'AI skipped: the saved PSD preview could not be processed.';
  if (preview?.source !== 'embedded_composite') return 'AI skipped: this PSD has no saved composite.';
  if (preview.visible !== true) return 'AI skipped: the saved composite is fully transparent.';
  return '';
}
