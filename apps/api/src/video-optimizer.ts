import {execFile} from 'node:child_process';
import {constants, createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {chmod, copyFile, link, lstat, mkdtemp, open, rm, stat} from 'node:fs/promises';
import {dirname, extname, join, parse, resolve} from 'node:path';
import {tmpdir} from 'node:os';

const execute = promisify(execFile);
const maximumInputBytes = 200 * 1024 * 1024;
const maximumProcessingMs = 180_000;
const maximumDuration = 600;

interface StreamInfo {
  codec_type?: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string;
  bit_rate?: string; duration?: string; avg_frame_rate?: string; sample_aspect_ratio?: string;
  color_transfer?: string; color_primaries?: string; channels?: number;
  tags?: {rotate?: string}; side_data_list?: {rotation?: number}[];
}
interface ProbeInfo {streams?: StreamInfo[]; format?: {duration?: string; bit_rate?: string}}
export interface VideoAsset {path: string; width: number; height: number}
export interface OptimizedVideo {
  width: number; height: number; poster?: VideoAsset; playback?: VideoAsset;
}
export interface VideoOptimizerOptions {ffmpegPath?: string; ffprobePath?: string}

async function fileHash(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function publish(source: string, target: string): Promise<boolean> {
  await chmod(source, 0o640);
  try {
    try {await link(source, target);}
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
      await copyFile(source, target, constants.COPYFILE_EXCL);
    }
    return true;
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false;
    const existing = await lstat(target).catch(() => null);
    if (!existing?.isFile() || existing.isSymbolicLink() || existing.size !== (await stat(source)).size) return false;
    // A crash during a cross-device copy may leave an incomplete target with a readable MP4 header.
    // Only reuse the complete same candidate, never overwrite an immutable media URL.
    return await fileHash(source) === await fileHash(target);
  }
}

function ratio(value?: string): number {
  const parts = value?.split(/[/:]/).map(Number);
  return parts?.length === 2 && parts[1] && Number.isFinite(parts[0] / parts[1]) ? parts[0] / parts[1] : 1;
}
function dimensions(stream: StreamInfo): {width: number; height: number} {
  const sar = ratio(stream.sample_aspect_ratio);
  const width = Math.round((stream.width || 0) * (sar > 0 && sar <= 8 ? sar : 1));
  const height = stream.height || 0;
  const rotation = stream.side_data_list?.find(item => Number.isFinite(item.rotation))?.rotation ?? Number(stream.tags?.rotate || 0);
  return Math.abs(Math.round(rotation / 90)) % 2 ? {width: height, height: width} : {width, height};
}
function fit(width: number, height: number, longest: number, shortest: number) {
  const scale = Math.min(1, longest / Math.max(width, height), shortest / Math.min(width, height));
  return {width: Math.max(2, Math.floor(width * scale / 2) * 2), height: Math.max(2, Math.floor(height * scale / 2) * 2)};
}
function duration(info: ProbeInfo): number {
  const candidates = [info.format?.duration, info.streams?.find(stream => stream.codec_type === 'video')?.duration];
  return candidates.map(Number).find(value => Number.isFinite(value) && value > 0) || 0;
}
function isSdr(stream: StreamInfo): boolean {
  return !/10|12|16/.test(stream.pix_fmt || '') && !['smpte2084', 'arib-std-b67'].includes(stream.color_transfer || '') && stream.color_primaries !== 'bt2020';
}

/** Only inspect the top-level MP4 boxes; never read the full movie into memory. */
async function needsFastStart(path: string): Promise<boolean> {
  const file = await open(path, 'r');
  try {
    const length = (await file.stat()).size;
    const header = Buffer.alloc(16);
    let offset = 0, mediaSeen = false;
    for (let boxes = 0; offset + 8 <= length && boxes < 4096; boxes++) {
      const {bytesRead} = await file.read(header, 0, 16, offset);
      if (bytesRead < 8) return false;
      const type = header.toString('ascii', 4, 8);
      let size = header.readUInt32BE(0);
      if (size === 1) {
        if (bytesRead < 16) return false;
        const largeSize = header.readBigUInt64BE(8);
        if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) return false;
        size = Number(largeSize);
      }
      if (size === 0) size = length - offset;
      if (size < 8 || offset + size > length) return false;
      if (type === 'mdat') mediaSeen = true;
      if (type === 'moov') return mediaSeen;
      offset += size;
    }
    return false;
  } finally {await file.close();}
}

/**
 * Creates optional presentation copies of an immutable, already validated upload.
 * The caller owns admission/queueing. Missing tools or failed optimization leave the source usable.
 */
export async function optimizeVideoFile(inputPath: string, options: VideoOptimizerOptions = {}): Promise<OptimizedVideo> {
  const input = resolve(inputPath);
  const extension = extname(input).toLowerCase();
  const fallback: OptimizedVideo = {width: 0, height: 0};
  if (!['.mp4', '.webm'].includes(extension)) return fallback;
  let sourceSize: number;
  try {
    const source = await lstat(input);
    if (!source.isFile() || source.isSymbolicLink() || source.size <= 0 || source.size > maximumInputBytes) return fallback;
    sourceSize = source.size;
  } catch {return fallback;}
  const ffmpeg = options.ffmpegPath || process.env.FFMPEG_PATH || 'ffmpeg';
  const ffprobe = options.ffprobePath || process.env.FFPROBE_PATH || 'ffprobe';
  const started = Date.now();
  const remaining = (cap = maximumProcessingMs) => Math.max(1, Math.min(cap, maximumProcessingMs - (Date.now() - started)));
  const probe = async (path: string): Promise<ProbeInfo> => {
    const result = await execute(ffprobe, ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-threads', '1',
      '-show_entries', 'stream=codec_type,codec_name,width,height,pix_fmt,bit_rate,duration,avg_frame_rate,sample_aspect_ratio,color_transfer,color_primaries,channels:stream_tags=rotate:stream_side_data=rotation:format=duration,bit_rate', '-of', 'json', path],
    {timeout: remaining(15_000), maxBuffer: 256 * 1024, windowsHide: true, killSignal: 'SIGKILL'});
    return JSON.parse(result.stdout) as ProbeInfo;
  };
  let info: ProbeInfo;
  try {info = await probe(input);} catch {return fallback;}
  const video = info.streams?.find(stream => stream.codec_type === 'video');
  if (!video?.width || !video.height || video.width > 7680 || video.height > 4320) return fallback;
  const display = dimensions(video);
  if (!display.width || !display.height) return fallback;
  const result: OptimizedVideo = {...display};
  const audio = info.streams?.filter(stream => stream.codec_type === 'audio') || [];
  const seconds = duration(info);
  const sdr = isSdr(video);
  const compatible = video.codec_name === 'h264' && video.pix_fmt === 'yuv420p' && audio.every(stream => stream.codec_name === 'aac');
  const fps = ratio(video.avg_frame_rate);
  const bitsPerSecond = Number(video.bit_rate) || Number(info.format?.bit_rate) || (seconds ? sourceSize * 8 / seconds : 0);
  const above1080p = Math.max(display.width, display.height) > 1920 || Math.min(display.width, display.height) > 1080;
  const expensive = sourceSize > 2 * 1024 * 1024 && (above1080p || bitsPerSecond > Math.max(1_500_000, display.width * display.height * Math.min(60, Math.max(24, fps)) * .12));
  const hasAlpha = /^(?:yuva|rgba|bgra|argb|abgr|gbrap)/.test(video.pix_fmt || '');
  const canTranscode = sdr && !hasAlpha && seconds > 0 && seconds <= maximumDuration && display.width >= 2 && display.height >= 2 && Math.max(display.width, display.height) <= 4096 && display.width * display.height <= 4096 * 2160 && fps <= 120;
  const transcode = canTranscode && (!compatible || expensive);
  const remux = extension === '.mp4' && compatible && await needsFastStart(input).catch(() => false);
  let temporary: string;
  try {temporary = await mkdtemp(join(tmpdir(), 'yp666-video-opt-'));} catch {return result;}
  const stem = join(dirname(input), parse(input).name);
  const command = async (args: string[], cap: number) => {
    if (Date.now() - started >= maximumProcessingMs) throw new Error('Optimization budget exhausted');
    return execute(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror', '-y', '-filter_threads', '1', '-filter_complex_threads', '1', ...args],
      {timeout: remaining(cap), maxBuffer: 256 * 1024, windowsHide: true, killSignal: 'SIGKILL'});
  };
  try {
    // Avoid washed-out HDR previews; the original video remains available in its native color space.
    if (sdr) {
      try {
        const posterSize = fit(display.width, display.height, 960, 960);
        const poster = join(temporary, 'poster.webp');
        await command(['-protocol_whitelist', 'file,pipe', '-threads', '1', '-i', input, '-ss', String(seconds ? Math.min(1, seconds / 10) : 0), '-map', '0:v:0', '-an', '-sn', '-dn',
          '-frames:v', '1', '-vf', `scale=${posterSize.width}:${posterSize.height}:flags=lanczos,setsar=1`, '-c:v', 'libwebp', '-quality', '82', '-compression_level', '4', '-threads', '1', poster], 20_000);
        const posterInfo = await probe(poster);
        const stream = posterInfo.streams?.find(item => item.codec_type === 'video');
        if (stream?.width !== posterSize.width || stream?.height !== posterSize.height || (await stat(poster)).size > 1024 * 1024) throw new Error('Invalid poster');
        const path = stem + '.poster.webp';
        if (await publish(poster, path)) {
          const existing = (await probe(path)).streams?.find(item => item.codec_type === 'video');
          if (existing?.width === posterSize.width && existing?.height === posterSize.height) result.poster = {path, ...posterSize};
        }
      } catch { /* Optional poster failure does not prevent playback. */ }
    }
    if (transcode || remux) {
      try {
        const output = join(temporary, 'playback.mp4');
        const sizeLimit = Math.min(maximumInputBytes, Math.ceil(sourceSize * 1.25) + 65536);
        const outputSize = transcode ? fit(display.width, display.height, 1920, 1080) : display;
        const inputArgs = ['-protocol_whitelist', 'file,pipe', '-threads', '1', ...(transcode ? [] : ['-noautorotate']), '-i', input, '-map', '0:v:0', '-map', '0:a?', '-sn', '-dn', '-map_chapters', '-1'];
        const audioArgs = audio.every(stream => stream.codec_name === 'aac') ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', audio.some(stream => (stream.channels || 0) > 2) ? '256k' : '192k'];
        const codecArgs = transcode ? ['-map_metadata', '-1', '-vf', `scale=${outputSize.width}:${outputSize.height}:flags=lanczos,setsar=1`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-threads', '1', ...audioArgs] : ['-c', 'copy'];
        await command([...inputArgs, ...codecArgs, '-movflags', '+faststart', '-fs', String(sizeLimit), output], transcode ? 160_000 : 30_000);
        const candidateSize = (await stat(output)).size;
        const allowedSize = transcode ? sourceSize * (compatible ? .9 : 1.25) : sourceSize * 1.02 + 4096;
        if (candidateSize <= 0 || candidateSize > allowedSize || candidateSize >= sizeLimit * .98) throw new Error('No useful size improvement');
        const candidate = await probe(output);
        const outputVideo = candidate.streams?.find(stream => stream.codec_type === 'video');
        const outputAudio = candidate.streams?.filter(stream => stream.codec_type === 'audio') || [];
        const candidateDuration = duration(candidate);
        if (!outputVideo || outputVideo.codec_name !== 'h264' || outputVideo.pix_fmt !== 'yuv420p' || outputAudio.length !== audio.length || outputAudio.some(stream => stream.codec_name !== 'aac')) throw new Error('Incomplete playback copy');
        if (!seconds || !candidateDuration || Math.abs(candidateDuration - seconds) > .25) throw new Error('Playback duration changed');
        const actualSize = dimensions(outputVideo);
        if (actualSize.width !== outputSize.width || actualSize.height !== outputSize.height || await needsFastStart(output)) throw new Error('Invalid playback dimensions or startup layout');
        const path = stem + '.playback.mp4';
        if (await publish(output, path)) {
          const existing = await probe(path);
          const existingVideo = existing.streams?.find(item => item.codec_type === 'video');
          if (existingVideo && Math.abs(duration(existing) - seconds) <= .25) result.playback = {path, ...dimensions(existingVideo)};
        }
      } catch { /* Keep the original for timeouts, unsupported codecs or larger copies. */ }
    }
    return result;
  } finally {await rm(temporary, {recursive: true, force: true}).catch(() => {});}
}
