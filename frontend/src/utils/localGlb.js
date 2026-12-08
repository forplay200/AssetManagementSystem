const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const EXTENSIONS = new Set([
  'KHR_texture_transform', 'KHR_materials_unlit', 'KHR_materials_clearcoat', 'KHR_materials_emissive_strength',
  'KHR_materials_ior', 'KHR_materials_specular', 'KHR_materials_transmission', 'KHR_materials_volume',
]);

function imagePixels(view, mime) {
  if (mime === 'image/png' && view.byteLength >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452) {
    return view.getUint32(16) * view.getUint32(20);
  }
  if (mime === 'image/jpeg' && view.byteLength >= 4 && view.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset + 9 < view.byteLength && view.getUint8(offset) === 255) {
      const marker = view.getUint8(offset + 1);
      if (marker === 255) { offset++; continue; }
      if ([0xc0, 0xc1, 0xc2].includes(marker)) return view.getUint16(offset + 5) * view.getUint16(offset + 7);
      const length = view.getUint16(offset + 2);
      if (length < 2) break;
      offset += length + 2;
    }
  }
  return 0;
}

// Keep the optional pre-upload preview bounded before handing bytes to Three.js.
// Upload always runs the complete Khronos validation on the server.
export function checkLocalGlb(buffer) {
  const invalid = message => { throw new Error(message || 'This GLB cannot be previewed. Export a self-contained glTF 2.0 model.'); };
  const bytes = new DataView(buffer);
  if (buffer.byteLength < 28 || buffer.byteLength > 50 * 1024 * 1024 ||
      bytes.getUint32(0) !== 0x676c5446 || bytes.getUint32(4, true) !== 2 ||
      bytes.getUint32(8, true) !== buffer.byteLength) invalid();
  const jsonSize = bytes.getUint32(12, true);
  const start = jsonSize + 28;
  if (jsonSize > 4 * 1024 * 1024 || start > buffer.byteLength ||
      bytes.getUint32(16) !== 0x4a534f4e || bytes.getUint32(start - 4) !== 0x42494e00 ||
      bytes.getUint32(start - 8, true) !== buffer.byteLength - start) invalid();
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonSize)));
  if (doc.asset?.version !== '2.0' || doc.buffers?.length !== 1 || doc.buffers[0].uri !== undefined ||
      ![...(doc.extensionsUsed || []), ...(doc.extensionsRequired || [])].every(extension => EXTENSIONS.has(extension))) {
    invalid('GLB preview requires embedded resources and supported extensions.');
  }
  const { nodes = [], accessors = [], images = [], scenes = [], meshes = [], animations = [], bufferViews = [] } = doc;
  if (nodes.length > 2048 || images.length > 32 || accessors.length > 4096 || scenes.length > 8 ||
      animations.length > 64 || bufferViews.length > 4096) invalid('The GLB exceeds preview limits.');
  const decoded = accessors.reduce((total, entry) => total + entry.count * WIDTHS[entry.type] * 4, 0);
  if (!accessors.every(entry => Number.isSafeInteger(entry.count) && entry.count > 0) ||
      !Number.isSafeInteger(decoded) || decoded > 96 * 1024 * 1024) invalid('The GLB exceeds the geometry preview budget.');
  let pixels = 0;
  for (const image of images) {
    if (image.uri !== undefined || !['image/png', 'image/jpeg'].includes(image.mimeType)) invalid('Use embedded PNG or JPEG textures.');
    const view = bufferViews[image.bufferView];
    const offset = start + (view?.byteOffset || 0);
    if (!view || view.buffer !== 0 || offset < start || offset + view.byteLength > buffer.byteLength) invalid();
    const count = imagePixels(new DataView(buffer, offset, view.byteLength), image.mimeType);
    pixels += count;
    if (!count || count > 16777216 || pixels > 67108864) invalid('The GLB textures exceed preview limits or are invalid.');
  }
  for (const scene of scenes) {
    const visited = new Set();
    let vertices = 0, instances = 0;
    const pending = (scene.nodes || []).map(index => [index, 1]);
    while (pending.length) {
      const [index, depth] = pending.pop();
      const node = nodes[index];
      if (!node || visited.has(index) || depth > 128) invalid('Invalid GLB scene hierarchy.');
      visited.add(index);
      for (const child of node.children || []) pending.push([child, depth + 1]);
      if (node.mesh === undefined) continue;
      for (const primitive of meshes[node.mesh]?.primitives || []) {
        vertices += accessors[primitive.attributes?.POSITION]?.count;
        if (++instances > 1024 || !Number.isFinite(vertices) || vertices > 500000) invalid('The GLB scene exceeds preview limits.');
      }
    }
  }
}
