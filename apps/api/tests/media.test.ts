import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { decodeUpload, maximumUploadBytes } from '../src/media.js';

test('image uploads retain exact original bytes and detected browser-compatible formats',async()=>{
  const input=sharp({create:{width:24,height:16,channels:4,background:{r:220,g:35,b:69,alpha:.5}}});
  for(const [extension,source] of [
    ['jpg',await input.clone().jpeg().toBuffer()],
    ['png',await input.clone().png().toBuffer()],
    ['webp',await input.clone().webp().toBuffer()],
    ['avif',await input.clone().avif().toBuffer()],
  ] as const){
    // A misleading filename must not control the stored image format or file type.
    const decoded=await decodeUpload(source,'pretend-video.mp4');
    assert.equal(decoded.type,'image');assert.equal(decoded.extension,extension);
    assert.strictEqual(decoded.data,source);assert.equal(decoded.width,24);assert.equal(decoded.height,16);
  }
});

test('large original images retain EXIF orientation, original dimensions and transparency',async()=>{
  const jpeg=await sharp({create:{width:3200,height:1800,channels:3,background:'#dc2345'}}).withMetadata({orientation:6}).jpeg().toBuffer();
  const photo=await decodeUpload(jpeg,'photo.jpeg');
  assert.strictEqual(photo.data,jpeg);assert.equal(photo.width,1800);assert.equal(photo.height,3200);
  const metadata=await sharp(photo.data).metadata();
  assert.equal(metadata.orientation,6);assert.equal(metadata.width,3200);assert.equal(metadata.height,1800);
  assert.ok(metadata.exif?.length);
  const png=await sharp({create:{width:3600,height:1400,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).png().toBuffer();
  const transparent=await decodeUpload(png,'transparent.png');
  assert.strictEqual(transparent.data,png);assert.equal(transparent.width,3600);assert.equal(transparent.height,1400);
  assert.equal((await sharp(transparent.data).stats()).isOpaque,false);
});

test('a readable image header does not bypass full decode validation',async()=>{
  const pixels=Buffer.alloc(128*128*3);for(let i=0;i<pixels.length;i++)pixels[i]=(i*19+Math.floor(i/13))%256;
  const png=await sharp(pixels,{raw:{width:128,height:128,channels:3}}).png().toBuffer();
  const truncated=png.subarray(0,Math.floor(png.length*.6));
  assert.equal((await sharp(truncated).metadata()).width,128);
  await assert.rejects(()=>decodeUpload(truncated,'truncated.png'),/图片解码失败/);
  const tiff=await sharp({create:{width:24,height:16,channels:3,background:'#dc2345'}}).tiff().toBuffer();
  await assert.rejects(()=>decodeUpload(tiff,'image.tiff'),/仅支持 JPG、PNG、WebP、AVIF/);
});

test('SVG, HTML, fake videos and oversized uploads are rejected',async()=>{
  for(const [content,name] of [['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>','fake.png'],['<html>unsafe</html>','fake.mp4'],['not a real video','video.webm']]) {
    await assert.rejects(()=>decodeUpload(Buffer.from(content),name));
  }
  await assert.rejects(()=>decodeUpload(Buffer.alloc(maximumUploadBytes+1),'big.mp4'));
  const fakeMp4=Buffer.from('000000186674797069736f6d0000020069736f6d69736f32','hex');
  await assert.rejects(()=>decodeUpload(fakeMp4,'clip.mp4'));
});

test('upload limits reject videos above 50 MB while images remain limited to 5 MB', async()=>{
  await assert.rejects(()=>decodeUpload(Buffer.alloc(50*1024*1024+1),'large.webm'), /视频最大支持 50 MB/);
  const png=await sharp({create:{width:24,height:16,channels:3,background:'#dc2345'}}).png().toBuffer();
  const oversizedImage=Buffer.alloc(5*1024*1024+1);
  png.copy(oversizedImage);
  await assert.rejects(()=>decodeUpload(oversizedImage,'large.png'), /图片最大支持 5 MB/);
});

test('image limits follow detected content even when a larger video allowance or misleading filename is supplied',async()=>{
  const png=await sharp({create:{width:24,height:16,channels:3,background:'#dc2345'}}).png().toBuffer();
  const image=Buffer.alloc(2*1024*1024);png.copy(image);
  await assert.rejects(()=>decodeUpload(image,'pretend-video.mp4',{imageMaxUploadMb:1,videoMaxUploadMb:100}),/图片最大支持 1 MB/);
  const accepted=await decodeUpload(image,'large.png',{imageMaxUploadMb:2,videoMaxUploadMb:1});
  assert.equal(accepted.type,'image');
  const larger=Buffer.alloc(6*1024*1024);png.copy(larger);
  assert.equal((await decodeUpload(larger,'large.png',{imageMaxUploadMb:8,videoMaxUploadMb:50})).type,'image');
});

test('video size cannot bypass its published limit through a larger image allowance',async()=>{
  const mp4=Buffer.alloc(2*1024*1024);
  Buffer.from('000000186674797069736f6d0000020069736f6d69736f32','hex').copy(mp4);
  await assert.rejects(()=>decodeUpload(mp4,'video.mp4',{imageMaxUploadMb:20,videoMaxUploadMb:1}),/视频最大支持 1 MB/);
});

test('valid videos follow configurable limits below, at and above the old 50 MB boundary', {skip: !process.env.FFPROBE_PATH}, async()=>{
  const fixture=await readFile(new URL('../../../tests/fixtures/browser-recorded.webm',import.meta.url));
  const segment=fixture.indexOf(Buffer.from('18538067','hex'));
  assert.ok(segment>=0);
  let sizeLength=1;
  for(let mask=0x80; !(fixture[segment+4]!&mask); mask>>=1) sizeLength++;
  // Unknown-length EBML segment permits a trailing Void without changing the video frames.
  fixture.fill(0xff,segment+4,segment+4+sizeLength);
  fixture[segment+4]=(1<<(9-sizeLength))-1;
  for(const megabytes of [26,50,60]) {
    const video=Buffer.alloc(megabytes*1024*1024);
    fixture.copy(video);
    video[fixture.length]=0xec;
    video.writeUInt32BE(0x10000000|(video.length-fixture.length-5),fixture.length+1);
    const decoded=await decodeUpload(video,'boundary.webm',{imageMaxUploadMb:5,videoMaxUploadMb:megabytes});
    assert.equal(decoded.type,'video');
    assert.equal(decoded.extension,'webm');
    assert.equal(decoded.data.length,video.length);
    assert.strictEqual(decoded.data,video);
    await assert.rejects(()=>decodeUpload(video,'boundary.webm',{imageMaxUploadMb:5,videoMaxUploadMb:megabytes-1}),/视频最大支持/);
  }
});

test('decoded uploads use configured size messages for the actual media type',async()=>{
  const messages={imageTooLarge:'照片请缩小到 {size} MB',videoTooLarge:'作品请控制在 {size} MB'};
  const png=await sharp({create:{width:24,height:16,channels:3,background:'#dc2345'}}).png().toBuffer();
  const image=Buffer.alloc(2*1024*1024);png.copy(image);
  await assert.rejects(()=>decodeUpload(image,'pretend-video.mp4',{imageMaxUploadMb:1,videoMaxUploadMb:3},messages),/照片请缩小到 1 MB/);
  const video=Buffer.alloc(2*1024*1024);
  Buffer.from('000000186674797069736f6d0000020069736f6d69736f32','hex').copy(video);
  await assert.rejects(()=>decodeUpload(video,'clip.mp4',{imageMaxUploadMb:3,videoMaxUploadMb:1},messages),/作品请控制在 1 MB/);
});

test('browser-recorded WebM without a duration header is accepted after frame decoding', {skip: !process.env.FFPROBE_PATH}, async()=>{
  // Chromium-recorded VP8; replace Duration with an equal-length EBML Void to model a live stream.
  const fixture=Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAMaEU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZUrmtTrIGTTbuLU6uEH0O2dVOsgdRNu4xTq4QcU7trU6yCAwjsrgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkDshQAAAAAATYCGQ2hyb21lV0GGQ2hyb21lFlSua7yuuteBAXPFh6gB/KfN5fSDgQFV7oEBhoVWX1ZQOOCdsIGguoF4U8CBAVWwkFWxgQFVuYECVbqBDVW7gQEfQ7Z1AQAAAAAAAijngQCgQLWh6YEAAACQCACdASqgAHgACQcIhYWImYSIMIIDQXK7F5roLfz5LX4vP1rqDX2IjVpJMbdQd8DA60r0Xpb73tqN1ikEt951YfnyXTz3yj/PnJL8+ID+y110l0uPjdN+tula7BMVXKc7nhzxwHWhx6bF7oEBpcBQBgCdASqgAHgACocIhYWImYSIOAIABiIPBRCcUtKhOKWlQnFLSoTilpUJxS0qE4paVCcUtKhOKWlQmwD+664AoPKhz4EAewDxBAAkEUgAGAgxkr0VVtwBTZx68448S2EA40BILr0HgPb3/Zz+Ej67h3D+15Q9nwZ1Q3WxFziFk8DEu0A68RR5xsaqsWTBkkDaPgB1oZumme6BAaWUEQIAKhHAABgAGFgv9AAIgIEMsAD7gQCgQI6h64EA+ADxBQAkERgAGBBgP6AgNydv6AAbvWNVXrGrw6lUsHScmKu+uu/bfh9Xw4DXNGtSCon0AP7cULKfr1I1eod+duHPC4a/5m3+Vvo/6FEuQAekV00EkTDYJt4teUPoP+Bql5P0ojueAWwAdaGbppnugQGllBECACoRwAAYABhYL/QACICBDLAA+4F7oOahw4EBcwCRBAAkEPQAGAAa58f0AAdCDkHIOQcg5Bx1w4S+XN3jU7LE8xKvegD+339n3+cNPbEorXm7OQAUPM1EKdJdCyB1oZumme6BAaWUEQIAKhG0ABgAGFgv9AAIgIEMsAD7gfgcU7trjbuLs4EAt4b3gQHxgdQ=','base64');
  const result=await decodeUpload(fixture,'recording.webm');
  assert.equal(result.type,'video');
  assert.equal(result.extension,'webm');
});
