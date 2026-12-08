export const isPngFilename = name => /\.png$/i.test(name || '');
export function spriteConfig(asset) {
  const config = asset?.spriteSheet ?? asset?.metadata?.spriteSheet;
  if (!isPngFilename(asset?.originalname) || !asset.contentVersionId || config?.sourceContentVersionId !== asset.contentVersionId ||
      config?.schemaVersion !== 1 || config?.order !== 'row-major' || !/^[a-f0-9]{64}$/.test(config?.configHash || '')) return null;
  return config;
}
export function spriteDraft(config) {
  return { frameWidth: config ? String(config.frameWidth) : '', frameHeight: config ? String(config.frameHeight) : '',
    startFrame: String((config?.startFrame ?? 0) + 1), frameCount: String(config?.frameCount ?? 1), fps: String(config?.fps ?? 12), loop: config?.loop ?? true };
}
export function spriteInput(draft) {
  const asNumber = key => /^\d+$/.test(draft?.[key] || '') ? Number(draft[key]) : NaN;
  const values = Object.fromEntries(['frameWidth', 'frameHeight', 'startFrame', 'frameCount', 'fps'].map(key => [key, asNumber(key)]));
  if (Object.values(values).some(number => !Number.isSafeInteger(number) || number < 1) || values.frameCount > 256 || values.fps > 60) return null;
  return { ...values, startFrame: values.startFrame - 1, loop: Boolean(draft.loop) };
}
export function spriteFrameRect(config, index) {
  const { frameWidth, frameHeight, width, startFrame } = config;
  const columns = width / frameWidth;
  const cell = startFrame + index;
  return [cell % columns * frameWidth, Math.floor(cell / columns) * frameHeight, frameWidth, frameHeight];
}
export function spriteFrameAt(initial, elapsedMs, fps, speed, count, loop) {
  const target = initial + Math.floor(elapsedMs * fps * speed / 1000);
  return { frame: loop ? target % count : Math.min(count - 1, target), done: !loop && target >= count - 1 };
}
