// Create missing presentations only. Original files and database rows are never changed.
import {stat} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {DatabaseService} from '../dist/database.service.js';
import {uploadDirectory} from '../dist/config.js';
import {MediaStore} from '../dist/media-store.js';
const require=createRequire(import.meta.url);
const sharp=require('sharp');
const args=process.argv.slice(2);
if(args.some(arg=>arg!=='--apply'&&!/^--limit=\d+$/.test(arg)))throw new Error('Usage: node scripts/optimize-media.mjs [--apply] [--limit=100]');
const limit=Number(args.find(arg=>arg.startsWith('--limit='))?.slice(8)||100);
if(limit<1||limit>1000)throw new Error('limit must be between 1 and 1000');
const apply=args.includes('--apply');
const db=new DatabaseService(),store=new MediaStore(uploadDirectory,{processVideos:false});
const counts={examined:0,existing:0,eligible:0,preparedImages:0,queuedVideos:0,failed:0,inputBytes:0};
try{
  let cursor;
  while(counts.eligible<limit){
    const rows=await db.mediaUpload.findMany({take:100,orderBy:{id:'asc'},...(cursor?{cursor:{id:cursor},skip:1}:{}),select:{id:true,url:true,type:true}});
    if(!rows.length)break;
    for(const row of rows){
      cursor=row.id;counts.examined++;
      if(!/^\/uploads\/[a-f0-9-]{36}\.(jpe?g|png|webp|avif|mp4|webm)$/.test(row.url)||!['image','video'].includes(row.type)){counts.failed++;continue;}
      if(await store.get(row.url)){counts.existing++;continue;}
      const path=join(uploadDirectory,row.url.slice(9));
      try{
        const input=await stat(path);if(!input.isFile()){counts.failed++;continue;}
        counts.eligible++;counts.inputBytes+=input.size;
        if(apply){
          const size=row.type==='image'?await sharp(path,{limitInputPixels:30_000_000}).metadata():{width:16,height:9};
          if(!size.width||!size.height)throw new Error('Missing image dimensions');
          const rotated=[5,6,7,8].includes(size.orientation||1),height=size.pageHeight||size.height;
          const result=await store.register(row.url,row.type,{width:rotated?height:size.width,height:rotated?size.width:height});
          if(!result)counts.failed++;else if(row.type==='image')counts.preparedImages++;else counts.queuedVideos++;
        }
      }catch{counts.failed++;}
      if(counts.eligible>=limit)break;
    }
  }
  console.log(JSON.stringify({mode:apply?'prepare':'dry-run',...counts}));
}finally{store.stop();await db.$disconnect();}
