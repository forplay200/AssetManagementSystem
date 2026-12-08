import { classifySelection, droppedEntries, filesFromEntries, pairModelCompanions, queueItems } from './uploadQueue';

const file = (name, size = 1) => {
  const value = new File(['x'], name);
  Object.defineProperty(value, 'size', { value: size });
  return value;
};

test('one file stays a single asset, a model with only its companions stays a package, anything else is a batch', () => {
  const art = file('hero.png');
  expect(classifySelection([art, file('.DS_Store')])).toEqual({ mode: 'single', main: art, companions: [] });
  const model = file('crate.obj');
  const material = file('crate.mtl');
  const texture = file('crate.png');
  expect(classifySelection([texture, model, material])).toEqual({ mode: 'package', main: model, companions: [texture, material] });
  const sound = file('step.wav');
  expect(classifySelection([art, sound]).mode).toBe('batch');
  expect(classifySelection([model, sound]).mode).toBe('batch');
  expect(classifySelection([file('Thumbs.db')]).mode).toBe('none');
});

test('batch rows explain skipped files and leave out duplicates and system files', () => {
  const art = file('hero.png');
  const items = queueItems([art, art, file('tool.exe'), file('crate.fbx'), file('huge.png', 50 * 1048576 + 1), file('clip.mp4', 100 * 1048576), file('.hidden.png')]);
  expect(items.map(({ path, status }) => [path, status])).toEqual([['hero.png', 'ready'], ['tool.exe', 'skipped'], ['crate.fbx', 'ready'], ['huge.png', 'skipped'], ['clip.mp4', 'ready']]);
  expect(items[1].reason).toBe('.exe files are not supported.');
  expect(items[2].reason).toBe('');
  expect(queueItems([art], items)).toEqual([]);
});

test('dropped folders are read completely, including entries returned in several chunks', async () => {
  const entry = path => ({ isFile: true, isDirectory: false, fullPath: `/${path}`, file: done => done(new File(['x'], path.split('/').pop())) });
  const chunks = [[entry('art/a.png')], [entry('art/b.png')], []];
  const folder = { isFile: false, isDirectory: true, fullPath: '/art', createReader: () => ({ readEntries: done => done(chunks.shift()) }) };
  const files = await filesFromEntries(droppedEntries({ items: [{ webkitGetAsEntry: () => folder }] }));
  expect(files.map(value => value.relativePath)).toEqual(['art/a.png', 'art/b.png']);
  expect(droppedEntries({ items: [{ webkitGetAsEntry: () => entry('loose.png') }] })).toBeNull();
});

test('an OBJ dropped with its MTL takes the MTL and the textures it names; other images stay separate', async () => {
  const named = (name, content, path) => {
    const value = new File([content], name);
    Object.defineProperty(value, 'relativePath', { value: path });
    return value;
  };
  const model = named('crate.obj', 'o crate', 'pack/crate.obj');
  const material = named('crate.mtl', 'newmtl wood\nmap_Kd textures/crate_diffuse.png\nmap_Bump -bm 1 crate_normal.png', 'pack/crate.mtl');
  const diffuse = named('crate_diffuse.png', 'x', 'pack/textures/crate_diffuse.png');
  const normal = named('crate_normal.png', 'x', 'pack/crate_normal.png');
  const other = named('hero.png', 'x', 'pack/hero.png');
  const { files, companions } = await pairModelCompanions([model, material, diffuse, normal, other]);
  expect(files).toEqual([model, other]);
  expect(companions.get(model).map(({ path, kind }) => [path, kind])).toEqual([['crate.mtl', 'material'], ['textures/crate_diffuse.png', 'texture'], ['crate_normal.png', 'texture']]);
});
