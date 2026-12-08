const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');
const sharp = require('sharp');
const validator = require('gltf-validator');

const EXTENSIONS = new Set([
  'KHR_texture_transform', 'KHR_materials_unlit', 'KHR_materials_clearcoat', 'KHR_materials_emissive_strength',
  'KHR_materials_ior', 'KHR_materials_specular', 'KHR_materials_transmission', 'KHR_materials_volume',
]);
const ACCESSOR_WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
let activeValidations = 0;

async function inspect(bytes) {
  const requireValid = (condition, message) => { if (!condition) throw new Error(message); };
  requireValid(bytes.length >= 28 && bytes.toString('ascii', 0, 4) === 'glTF' &&
    bytes.readUInt32LE(4) === 2 && bytes.readUInt32LE(8) === bytes.length, 'Invalid GLB 2.0 header.');
  const jsonSize = bytes.readUInt32LE(12);
  const binStart = 20 + jsonSize + 8;
  requireValid(jsonSize <= 4 * 1024 * 1024 && jsonSize % 4 === 0 && binStart <= bytes.length &&
    bytes.toString('ascii', 16, 20) === 'JSON' && bytes.toString('ascii', binStart - 4, binStart) === 'BIN\0' &&
    bytes.readUInt32LE(binStart - 8) === bytes.length - binStart, 'Invalid or oversized GLB JSON/BIN chunks.');
  let gltf;
  try { gltf = JSON.parse(bytes.toString('utf8', 20, 20 + jsonSize)); } catch { throw new Error('Invalid GLB JSON.'); }
  requireValid(gltf?.asset?.version === '2.0', 'Export the model as glTF 2.0.');
  requireValid([...(gltf.extensionsUsed || []), ...(gltf.extensionsRequired || [])].every(ext => EXTENSIONS.has(ext)),
    'Unsupported GLB extension. Export without Draco, Meshopt, or compressed textures.');
  requireValid(gltf.buffers?.length === 1 && gltf.buffers[0].uri === undefined &&
    (gltf.images || []).every(image => image.uri === undefined && ['image/png', 'image/jpeg'].includes(image.mimeType)),
  'Use a self-contained GLB with embedded PNG/JPEG textures.');
  const { nodes = [], accessors = [], meshes = [], images = [], animations = [], bufferViews = [] } = gltf;
  requireValid(nodes.length <= 2048 && accessors.length <= 4096 && bufferViews.length <= 4096 &&
    images.length <= 32 && animations.length <= 64 && (gltf.scenes?.length || 0) <= 8, 'GLB exceeds the model complexity limits.');
  const primitiveCount = meshes.reduce((count, mesh) => count + (mesh.primitives?.length || 0), 0);
  requireValid(primitiveCount > 0 && primitiveCount <= 512 && meshes.every(mesh =>
    mesh.primitives.every(primitive => (primitive.mode ?? 4) === 4)), 'GLB must contain up to 512 triangle mesh primitives.');
  const elements = accessors.reduce((count, accessor) => count + accessor.count, 0);
  requireValid(Number.isSafeInteger(elements) && elements <= 6000000, 'GLB exceeds the six million accessor-element limit.');
  const decodedBytes = accessors.reduce((size, accessor) => size + accessor.count * ACCESSOR_WIDTH[accessor.type] * 4, 0);
  requireValid(Number.isSafeInteger(decodedBytes) && decodedBytes <= 96 * 1024 * 1024, 'GLB exceeds the 96 MiB decoded accessor budget.');
  const report = await validator.validateBytes(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), { maxIssues: 32 });
  if (report.issues.numErrors) throw new Error('Invalid GLB: ' + report.issues.messages.find(issue => issue.severity === 0)?.message);

  const scene = gltf.scenes?.[gltf.scene ?? 0];
  const pending = (scene?.nodes || []).map(index => ({ index, depth: 1 }));
  let vertices = 0, triangles = 0, instances = 0;
  while (pending.length) {
    const { index, depth } = pending.pop();
    requireValid(depth <= 128, 'GLB scene nesting exceeds 128 levels.');
    const node = nodes[index];
    for (const child of node.children || []) pending.push({ index: child, depth: depth + 1 });
    if (node.mesh === undefined) continue;
    for (const primitive of meshes[node.mesh].primitives) {
      const count = accessors[primitive.attributes.POSITION].count;
      vertices += count;
      triangles += (primitive.indices === undefined ? count : accessors[primitive.indices].count) / 3;
      instances++;
      requireValid(instances <= 1024 && vertices <= 500000 && triangles <= 1000000, 'GLB scene exceeds the mesh, vertex or triangle budget.');
    }
  }
  requireValid(triangles > 0, 'GLB default scene contains no renderable mesh.');

  let texturePixels = 0;
  for (const image of images) {
    const view = bufferViews[image.bufferView];
    const start = binStart + (view.byteOffset || 0);
    const texture = sharp(bytes.subarray(start, start + view.byteLength), { limitInputPixels: 16777216 });
    const info = await texture.metadata();
    requireValid(info.format === (image.mimeType === 'image/png' ? 'png' : 'jpeg') && info.width && info.height &&
      (info.pages || 1) === 1, 'Invalid embedded GLB texture.');
    texturePixels += info.width * info.height;
    requireValid(texturePixels <= 67108864, 'GLB exceeds the 67,108,864 embedded texture pixel budget.');
    await texture.resize({ width: 1, height: 1 }).toBuffer();
  }
  return { type: 'model', format: 'glb', meshCount: instances, vertexCount: vertices, triangleCount: triangles,
    hasSkin: Boolean(gltf.skins?.length), animations: animations.map((clip, index) => ({
      name: clip.name?.trim() || `Animation ${index + 1}`,
      durationSeconds: Math.max(...clip.samplers.map(sampler => accessors[sampler.input].max[0])),
    })) };
}

function inspectGlb(file) {
  return new Promise((resolve, reject) => {
    if (activeValidations >= 2) {
      reject(Object.assign(new Error('GLB validation is busy. Try again.'), { status: 503 }));
      return;
    }
    const worker = new Worker(__filename, { workerData: file, resourceLimits: { maxOldGenerationSizeMb: 160 } });
    activeValidations++;
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error('GLB validation exceeded 15 seconds.'));
    }, 15000);
    worker.once('message', ({ result, error }) => { clearTimeout(timer); if (error) reject(new Error(error)); else resolve(result); });
    worker.once('error', error => { clearTimeout(timer); reject(error); });
    worker.once('exit', () => { activeValidations--; clearTimeout(timer); reject(new Error('GLB validation stopped.')); });
  });
}

if (!isMainThread && typeof workerData === 'string') {
  require('node:fs/promises').readFile(workerData).then(inspect)
    .then(result => parentPort.postMessage({ result }), error => parentPort.postMessage({ error: error.message }));
}

module.exports = { inspectGlb };
