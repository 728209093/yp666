import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {optimizeVideoFile} from '../src/video-optimizer.js';

const execute = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH;
const ffprobe = process.env.FFPROBE_PATH;
const toolsMissing = !ffmpeg || !ffprobe;
const options = {ffmpegPath: ffmpeg, ffprobePath: ffprobe};
const hash = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
async function fixture(path: string, extra: string[] = [], size = '320x180', seconds = '2') {
  await execute(ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', seconds,
    '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', ...extra, path], {timeout:60_000, maxBuffer:256*1024, windowsHide:true});
}
async function inspect(path: string) {
  const {stdout} = await execute(ffprobe!, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], {windowsHide:true});
  return JSON.parse(stdout) as {streams:{codec_type:string;codec_name:string;width:number;height:number;pix_fmt:string}[];format:{duration:string}};
}
async function packetHashes(path: string) {
  const {stdout} = await execute(ffprobe!, ['-v','error','-show_packets','-show_data_hash','sha256','-show_entries','packet=stream_index,data_hash','-of','json',path],{windowsHide:true,maxBuffer:1024*1024});
  return JSON.parse(stdout).packets;
}

test('optional optimization tolerates missing tools and never touches the original', async () => {
  const directory=await mkdtemp(join(tmpdir(),'video-no-tool-'));
  try {
    const path=join(directory,'original.mp4');
    const bytes=Buffer.from('original remains untouched');
    await writeFile(path,bytes);
    assert.deepEqual(await optimizeVideoFile(path,{ffmpegPath:join(directory,'missing-ffmpeg'),ffprobePath:join(directory,'missing-ffprobe')}),{width:0,height:0});
    assert.deepEqual(await readFile(path),bytes);
    assert.deepEqual(await readdir(directory),['original.mp4']);
    assert.deepEqual(await optimizeVideoFile(join(directory,'missing.mp4')),{width:0,height:0});
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('low bitrate MP4 faststart keeps encoded video/audio intact and publishes immutable files', {skip:toolsMissing}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'video-remux-'));
  try {
    const path=join(directory,'source.mp4');
    await fixture(path);
    const original=await readFile(path);
    assert.ok(original.indexOf('mdat')<original.indexOf('moov'));
    const result=await optimizeVideoFile(path,options);
    assert.deepEqual({width:result.width,height:result.height},{width:320,height:180});
    assert.ok(result.poster);assert.ok(result.playback);
    const playback=await readFile(result.playback.path);
    assert.ok(playback.indexOf('moov')<playback.indexOf('mdat'));
    assert.deepEqual(await packetHashes(result.playback.path),await packetHashes(path));
    assert.equal(hash(await readFile(path)),hash(original));
    const before=await stat(result.playback.path);
    const again=await optimizeVideoFile(path,options);
    assert.equal(again.playback?.path,result.playback.path);
    assert.equal((await stat(result.playback.path)).mtimeMs,before.mtimeMs);
    assert.ok(!(await readdir(directory)).some(name=>name.startsWith('.video-opt-')));
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('already streamable low bitrate video is not re-encoded or duplicated', {skip:toolsMissing}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'video-ready-'));
  try {
    const path=join(directory,'source.mp4');
    await fixture(path,['-movflags','+faststart']);
    const original=hash(await readFile(path));
    const result=await optimizeVideoFile(path,options);
    assert.ok(result.poster);
    assert.equal(result.playback,undefined);
    assert.equal(hash(await readFile(path)),original);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('high bitrate portrait video gets a smaller faithful playback copy with its audio', {skip:toolsMissing}, async t => {
  const directory=await mkdtemp(join(tmpdir(),'video-portrait-'));
  try {
    const path=join(directory,'source.mp4');
    await fixture(path,['-crf','0'],'1080x1920','2');
    const original=await readFile(path);
    const result=await optimizeVideoFile(path,options);
    assert.ok(result.playback);assert.ok(result.poster);
    assert.equal(result.width,1080);assert.equal(result.height,1920);
    assert.equal(result.poster.width,540);assert.equal(result.poster.height,960);
    const candidate=await inspect(result.playback.path);
    const video=candidate.streams.find(stream=>stream.codec_type==='video')!;
    assert.equal(video.codec_name,'h264');assert.equal(video.pix_fmt,'yuv420p');
    assert.equal(video.width,1080);assert.equal(video.height,1920);
    assert.equal(candidate.streams.filter(stream=>stream.codec_type==='audio').length,1);
    assert.ok(Math.abs(Number(candidate.format.duration)-2)<.15);
    const bytes=(await stat(result.playback.path)).size;
    assert.ok(bytes<original.length*.9);
    assert.equal(hash(await readFile(path)),hash(original));
    const quality=await execute(ffmpeg!,['-hide_banner','-nostdin','-threads','1','-i',path,'-threads','1','-i',result.playback.path,'-filter_complex_threads','1','-lavfi','[0:v][1:v]ssim','-an','-f','null','-'],{timeout:30_000,maxBuffer:256*1024,windowsHide:true});
    const similarity=Number(quality.stderr.match(/All:([0-9.]+)/)?.[1]);
    assert.ok(similarity>.97,`Unexpectedly low sample SSIM: ${similarity}`);
    t.diagnostic(`Portrait sample: ${original.length} bytes -> ${bytes} bytes (${Math.round((1-bytes/original.length)*100)}% smaller), H.264 1080x1920 with AAC preserved.`);
    t.diagnostic(`Synthetic sample SSIM: ${similarity}; this measures this fixture, not a guarantee for every source.`);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('rotation metadata is reflected in the poster and preserved by lossless startup optimization', {skip:toolsMissing}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'video-rotated-'));
  try {
    const initial=join(directory,'initial.mp4');await fixture(initial);
    const path=join(directory,'rotated.mp4');
    // ISO BMFF track display matrix; works with FFmpeg versions before and after -display_rotation.
    const movie=await readFile(initial), header=movie.indexOf('tkhd');
    assert.ok(header>0);assert.equal(movie[header+4],0);
    const matrix=header+44;
    assert.equal(movie.readInt32BE(matrix),65536);
    [0,65536,0,-65536,0,0,0,0,1073741824].forEach((value,index)=>movie.writeInt32BE(value,matrix+index*4));
    await writeFile(path,movie);
    const original=hash(await readFile(path));
    const result=await optimizeVideoFile(path,options);
    assert.equal(result.width,180);assert.equal(result.height,320);
    assert.equal(result.poster?.width,180);assert.equal(result.poster?.height,320);
    assert.ok(result.playback);
    assert.equal(result.playback.width,180);assert.equal(result.playback.height,320);
    assert.deepEqual(await packetHashes(path),await packetHashes(result.playback.path));
    assert.equal(hash(await readFile(path)),original);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('HDR signaling is never silently converted into a washed out SDR poster or transcode', {skip:toolsMissing}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'video-hdr-'));
  try {
    const path=join(directory,'source.mp4');
    await fixture(path,['-color_trc','smpte2084','-color_primaries','bt2020','-movflags','+faststart']);
    const original=hash(await readFile(path));
    const result=await optimizeVideoFile(path,options);
    assert.equal(result.poster,undefined);assert.equal(result.playback,undefined);
    assert.equal(hash(await readFile(path)),original);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('non-square source pixels become a correctly proportioned square-pixel poster', {skip:toolsMissing}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'video-aspect-'));
  try {
    const path=join(directory,'source.mp4');await fixture(path,['-vf','setsar=2','-movflags','+faststart']);
    const result=await optimizeVideoFile(path,options);
    assert.equal(result.width,640);assert.equal(result.height,180);
    assert.equal(result.poster?.width,640);assert.equal(result.poster?.height,180);
    assert.equal(result.playback,undefined);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('an interrupted or unrelated existing derivative is never adopted or overwritten', {skip:toolsMissing}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'video-partial-'));
  try {
    const path=join(directory,'source.mp4');await fixture(path);
    const partial=Buffer.from('incomplete prior copy');
    await writeFile(join(directory,'source.playback.mp4'),partial);
    await writeFile(join(directory,'source.poster.webp'),partial);
    const result=await optimizeVideoFile(path,options);
    assert.equal(result.playback,undefined);assert.equal(result.poster,undefined);
    assert.deepEqual(await readFile(join(directory,'source.playback.mp4')),partial);
    assert.deepEqual(await readFile(join(directory,'source.poster.webp')),partial);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('missing ffmpeg preserves valid source dimensions and leaves no temporary files', {skip:toolsMissing}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'video-fallback-'));
  try {
    const path=join(directory,'source.mp4');await fixture(path);
    const original=hash(await readFile(path));
    const result=await optimizeVideoFile(path,{ffprobePath:ffprobe,ffmpegPath:join(directory,'not-installed')});
    assert.deepEqual(result,{width:320,height:180});
    assert.equal(hash(await readFile(path)),original);
    assert.deepEqual(await readdir(directory),['source.mp4']);
  } finally {await rm(directory,{recursive:true,force:true});}
});
