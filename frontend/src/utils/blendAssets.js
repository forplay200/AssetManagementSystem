// Blender source files are stored as-is; their only preview is the thumbnail Blender saved inside the file.
export const BLEND_MIME = 'application/x-blender';
export const isBlendAsset = ({ originalname, filename, mimetype, technical } = {}) =>
  mimetype === BLEND_MIME || technical?.type === 'blend' || /\.blend$/i.test(originalname || filename || '');
