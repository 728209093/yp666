import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {MediaStore} from '../src/media-store.js';
import {decodeUpload} from '../src/media.js';
import {defaultDocument,siteDocumentSchema} from '@yp666/shared';

test('responsive images keep the master, actual width descriptors and smaller previews',async()=>{
  const root=await mkdtemp(join(tmpdir(),'yp666-media-test-')),directory=join(root,'uploads');await mkdir(directory);
  const name='00000000-0000-4000-8000-000000000001.webp',url='/uploads/'+name;
  try{
    const pixels=Buffer.alloc(2200*1400*3);
    for(let y=0;y<1400;y++)for(let x=0;x<2200;x++){const i=(y*2200+x)*3;pixels[i]=(x*3+y)%256;pixels[i+1]=(x+y*2)%256;pixels[i+2]=(x*2+y*3)%256;}
    const source=await sharp(pixels,{raw:{width:2200,height:1400,channels:3}}).composite([{input:Buffer.from('<svg width="2200" height="1400"><text x="80" y="600" font-size="140">Clear text 123</text></svg>')}]).jpeg({quality:95}).toBuffer();
    const master=await decodeUpload(source,'photo.jpg');await writeFile(join(directory,name),master.data);
    const store=new MediaStore(directory,{processVideos:false});
    const presentation=await store.register(url,'image',master);
    assert.deepEqual(presentation?.sources?.map(s=>s.width),[640,1280,2200]);
    for(const item of presentation!.sources!.slice(0,-1)){
      const bytes=await readFile(join(directory,item.url.slice(9)));const metadata=await sharp(bytes).metadata();
      assert.equal(metadata.width,item.width);assert.ok(bytes.length<master.data.length);
    }
    assert.deepEqual(await readFile(join(directory,name)),master.data);
    const fresh=new MediaStore(directory,{processVideos:false});assert.deepEqual(await fresh.get(url),presentation);
    assert.equal(await fresh.get('/uploads/../private.json'),undefined);assert.equal(await fresh.get('https://example.com/photo.webp'),undefined);
    const document=structuredClone(defaultDocument);document.blocks[0]!.imageUrl=url;
    const decorated=await fresh.document(document);assert.deepEqual(decorated.media?.[url],presentation);
    assert.equal('media' in siteDocumentSchema.parse(decorated),false);
    await unlink(join(directory,presentation!.sources![0]!.url.slice(9)));
    const restored=new MediaStore(directory,{processVideos:false});assert.equal((await restored.get(url))?.sources?.length,2);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('small images are not enlarged; long screenshots keep readable width and transparent pixels',async()=>{
  const small=await sharp({create:{width:40,height:20,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).png().toBuffer();
  const decoded=await decodeUpload(small,'small.png');assert.equal(decoded.width,40);assert.equal(decoded.height,20);
  const raw=await sharp(decoded.data).raw().toBuffer();assert.equal(raw[3],0);
  const long=await sharp({create:{width:600,height:6000,channels:3,background:'#f0f0f0'}}).png().toBuffer();
  const result=await decodeUpload(long,'screenshot.png');assert.equal(result.width,600);assert.equal(result.height,6000);
});

test('video queue metadata survives restarts and never trusts foreign derivative paths',async()=>{
  const root=await mkdtemp(join(tmpdir(),'yp666-media-test-')),directory=join(root,'uploads');await mkdir(directory);
  const name='00000000-0000-4000-8000-000000000002.mp4',url='/uploads/'+name;
  try{
    const store=new MediaStore(directory,{processVideos:false});await writeFile(join(directory,name),'untouched original');
    await store.register(url,'video',{width:1920,height:1080});
    const metadata=join(root,'media-metadata',name+'.json'),record=JSON.parse(await readFile(metadata,'utf8'));
    assert.equal(record.status,'pending');assert.equal(await readFile(join(directory,name),'utf8'),'untouched original');
    record.presentation.playbackUrl='/uploads/other.playback.mp4';await writeFile(metadata,JSON.stringify(record));
    assert.equal(await new MediaStore(directory,{processVideos:false}).get(url),undefined);
  }finally{await rm(root,{recursive:true,force:true});}
});
