import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {MediaStore} from '../src/media-store.js';
import {decodeUpload} from '../src/media.js';
import {defaultDocument,siteDocumentSchema} from '@yp666/shared';

test('original image metadata survives restarts without creating or advertising thumbnails',async()=>{
  const root=await mkdtemp(join(tmpdir(),'yp666-media-test-')),directory=join(root,'uploads');await mkdir(directory);
  const name='00000000-0000-4000-8000-000000000001.jpg',url='/uploads/'+name;
  try{
    const source=await sharp({create:{width:3200,height:1800,channels:3,background:'#dc2345'}}).jpeg({quality:95}).toBuffer();
    const master=await decodeUpload(source,'photo.jpg');await writeFile(join(directory,name),master.data);
    const store=new MediaStore(directory,{processVideos:false});
    const presentation=await store.register(url,'image',master);
    assert.deepEqual(presentation,{width:3200,height:1800});assert.deepEqual(await readdir(directory),[name]);
    assert.deepEqual(await readFile(join(directory,name)),source);
    const fresh=new MediaStore(directory,{processVideos:false});assert.deepEqual(await fresh.get(url),presentation);
    assert.equal(await fresh.get('/uploads/../private.json'),undefined);assert.equal(await fresh.get('https://example.com/photo.webp'),undefined);
    const document=structuredClone(defaultDocument);document.blocks[0]!.imageUrl=url;
    const decorated=await fresh.document(document);assert.deepEqual(decorated.media?.[url],presentation);
    assert.equal('media' in siteDocumentSchema.parse(decorated),false);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('legacy image variants are ignored for every supported primary image extension',async()=>{
  const root=await mkdtemp(join(tmpdir(),'yp666-media-test-')),directory=join(root,'uploads');await mkdir(directory);await mkdir(join(root,'media-metadata'));
  try{
    for(const extension of ['jpg','jpeg','png','avif','webp']){
      const base='00000000-0000-4000-8000-000000000001',name=`${base}.${extension}`,url='/uploads/'+name;
      await writeFile(join(directory,name),'original');
      const thumbnail=`${base}.w640.webp`;await writeFile(join(directory,thumbnail),'legacy thumbnail');
      await writeFile(join(root,'media-metadata',name+'.json'),JSON.stringify({version:1,status:'complete',presentation:{width:3200,height:1800,sources:[{url:'/uploads/'+thumbnail,width:640},{url,width:3200}]}}));
      const store=new MediaStore(directory,{processVideos:false});
      assert.deepEqual(await store.get(url),{width:3200,height:1800});
      assert.deepEqual(await store.register(url,'image',{width:3200,height:1800}),{width:3200,height:1800});
      assert.equal(await readFile(join(directory,thumbnail),'utf8'),'legacy thumbnail');
    }
  }finally{await rm(root,{recursive:true,force:true});}
});

test('small and long images retain the entire original file and transparent pixels',async()=>{
  const small=await sharp({create:{width:40,height:20,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).png().toBuffer();
  const decoded=await decodeUpload(small,'small.png');assert.equal(decoded.width,40);assert.equal(decoded.height,20);
  assert.strictEqual(decoded.data,small);
  const raw=await sharp(decoded.data).raw().toBuffer();assert.equal(raw[3],0);
  const long=await sharp({create:{width:600,height:6000,channels:3,background:'#f0f0f0'}}).png().toBuffer();
  const result=await decodeUpload(long,'screenshot.png');assert.equal(result.width,600);assert.equal(result.height,6000);
  assert.strictEqual(result.data,long);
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
