const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const AUDIO_MIME = { ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4' };
// M4A is an ISO-BMFF container read by FFmpeg's mov demuxer; external data references stay disabled.
const DEMUXER = { ogg: ['-f', 'ogg'], mp3: ['-f', 'mp3'], wav: ['-f', 'wav'], m4a: ['-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0'] };
const MODES = ['auto', 'speech', 'music'];

function audioMode(value = 'auto') {
  if (!MODES.includes(value)) throw Object.assign(new Error('Choose Auto, Speech / Mixed, or Music / Sound effects.'), { status: 400 });
  return value;
}

async function inspectAudio(file, format, mode) {
  const maximum = Number(process.env.AUDIO_MAX_SECONDS || 600);
  const maxSeconds = Number.isFinite(maximum) && maximum > 0 && maximum <= 1800 ? maximum : 600;
  const options = { timeout: 20000, maxBuffer: 256 * 1024, windowsHide: true };
  let probe;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-max_alloc', '67108864',
      ...DEMUXER[format], '-show_entries', 'format=duration:stream=codec_type,codec_name,channels,sample_rate:stream_disposition=attached_pic', '-of', 'json', file], options);
    probe = JSON.parse(stdout);
  } catch (error) {
    throw Object.assign(new Error(error.code === 'ENOENT' ? 'Audio validation is unavailable.' : 'The audio file could not be decoded.'), { status: error.code === 'ENOENT' ? 503 : 400 });
  }
  const streams = (probe.streams || []).filter(stream => !['mp3', 'm4a'].includes(format) || stream.disposition?.attached_pic !== 1);
  const [stream] = streams;
  const durationSeconds = Number(probe.format?.duration);
  const sampleRate = Number(stream?.sample_rate);
  const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };
  if (format === 'ogg' && (streams.length !== 1 || stream?.codec_name !== 'vorbis')) invalid('OGG must contain one Vorbis audio stream. Theora, Opus and other codecs are unsupported.');
  if (format === 'm4a' && (streams.length !== 1 || stream?.codec_name !== 'aac')) invalid('M4A must contain one AAC audio stream. ALAC and other codecs are unsupported.');
  if (streams.length !== 1 || stream?.codec_type !== 'audio' || ![1, 2].includes(stream.channels)) invalid('Use a single mono or stereo audio stream.');
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > maxSeconds ||
      !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) invalid(`Audio must be at most ${maxSeconds} seconds at 8–96 kHz.`);
  if (format === 'ogg' || format === 'm4a') {
    try {
      await run('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-protocol_whitelist', 'file', '-max_alloc', '67108864',
        ...DEMUXER[format], '-i', file, '-t', String(maxSeconds + 1), '-map', '0:a:0', '-threads', '1', '-f', 'null', '-'], options);
    } catch { invalid(`The ${format === 'ogg' ? 'Ogg Vorbis' : 'M4A AAC'} stream is damaged or could not be decoded within the validation limits.`); }
  }
  return { type: 'audio', format, codec: stream.codec_name, durationSeconds, sampleRate, channels: stream.channels, audioContentMode: mode };
}

module.exports = { AUDIO_MIME, audioMode, inspectAudio };
