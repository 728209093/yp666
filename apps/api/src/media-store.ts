import {mkdir,readFile,writeFile,rename,unlink,readdir,stat,link,lstat} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import type {ChatMessage,MediaPresentation,SiteDocument} from '@yp666/shared';
import {uploadDirectory} from './config.js';
import {assertUploadStorage} from './media.js';
import {optimizeVideoFile} from './video-optimizer.js';

const uploadName=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(webp|mp4|webm)$/;
type Manifest={version:1;status:'ready'|'pending'|'complete'|'failed';presentation:MediaPresentation};
export class MediaStore {
  private readonly metadataDirectory:string;
  private readonly cache=new Map<string,{expires:number;value:MediaPresentation|undefined}>();
  private readonly pending=new Set<string>();
  private working=false;
  private stopped=false;
  private timer:ReturnType<typeof setInterval>|undefined;
  constructor(private readonly directory:string,private readonly options:{processVideos?:boolean}={}){this.metadataDirectory=join(dirname(directory),'media-metadata');}
  private fileName(url:string|undefined){const name=url?.startsWith('/uploads/')?url.slice(9):'';return uploadName.test(name)?name:undefined;}
  private manifestPath(name:string){return join(this.metadataDirectory,name+'.json');}
  private cacheValue(name:string,value:MediaPresentation|undefined){
    this.cache.delete(name);if(this.cache.size>=1000)this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(name,{value,expires:Date.now()+30000});
  }
  private async manifest(name:string):Promise<Manifest|undefined>{
    try{
      const file=this.manifestPath(name);if((await stat(file)).size>16384)return;
      const record=JSON.parse(await readFile(file,'utf8')) as Manifest;
      const p=record.presentation;
      if(record.version!==1||!p||!Number.isInteger(p.width)||!Number.isInteger(p.height)||p.width<1||p.height<1||p.width*p.height>100_000_000)return;
      const base=name.slice(0,name.lastIndexOf('.'));
      const allowed=(url:string)=>url===`/uploads/${name}`||new RegExp(`^/uploads/${base}\\.(?:w(?:640|1280)\\.webp|poster\\.webp|playback\\.mp4)$`).test(url);
      if(p.posterUrl&&!allowed(p.posterUrl)||p.playbackUrl&&!allowed(p.playbackUrl)||p.sources?.some(s=>!allowed(s.url)||!Number.isInteger(s.width)||s.width<1))return;
      // A partial backup or manual cleanup must never advertise missing derivatives.
      const exists=async(url:string)=>(await stat(join(this.directory,basename(url))).catch(()=>undefined))?.isFile()===true;
      if(p.posterUrl&&!await exists(p.posterUrl))delete p.posterUrl;
      if(p.playbackUrl&&!await exists(p.playbackUrl))delete p.playbackUrl;
      if(p.sources)p.sources=(await Promise.all(p.sources.map(async source=>await exists(source.url)?source:undefined))).filter((source):source is {url:string;width:number}=>!!source);
      return record;
    }catch{return;}
  }
  async get(url:string|undefined):Promise<MediaPresentation|undefined>{
    const name=this.fileName(url);if(!name)return;
    const cached=this.cache.get(name);if(cached&&cached.expires>Date.now())return cached.value;
    const record=await this.manifest(name);this.cacheValue(name,record?.presentation);return record?.presentation;
  }
  async document(document:SiteDocument):Promise<SiteDocument>{
    const urls=[...new Set([document.settings.avatarUrl,document.settings.faviconUrl,document.settings.chatBackgroundUrl,document.settings.verificationBackgroundUrl,...document.blocks.flatMap(block=>[block.imageUrl,block.videoUrl])].filter(Boolean))];
    const media:Record<string,MediaPresentation>={};
    // Bound parallel disk work even with 100 content blocks.
    for(let offset=0;offset<urls.length;offset+=12)await Promise.all(urls.slice(offset,offset+12).map(async url=>{const value=await this.get(url);if(value)media[url]=value;}));
    return Object.keys(media).length?{...document,media}:document;
  }
  async messages(messages:ChatMessage[]):Promise<ChatMessage[]>{
    const values=new Map<string,MediaPresentation|undefined>();
    const urls=[...new Set(messages.map(message=>message.mediaUrl).filter((url):url is string=>!!url))];
    for(let offset=0;offset<urls.length;offset+=12)await Promise.all(urls.slice(offset,offset+12).map(async url=>values.set(url,await this.get(url))));
    return messages.map(message=>{const presentation=message.mediaUrl&&values.get(message.mediaUrl);return presentation?{...message,presentation}:message;});
  }
  private async save(name:string,record:Manifest){
    await mkdir(this.metadataDirectory,{recursive:true,mode:0o750});
    const temporary=this.manifestPath(name)+'.'+randomUUID()+'.tmp';
    try{await writeFile(temporary,JSON.stringify(record),{flag:'wx',mode:0o640});await rename(temporary,this.manifestPath(name));this.cacheValue(name,record.presentation);}
    finally{await unlink(temporary).catch(()=>{});}
  }
  private async publishImage(name:string,data:Buffer,width:number,height:number){
    await mkdir(this.metadataDirectory,{recursive:true,mode:0o750});
    const temporary=join(this.metadataDirectory,randomUUID()+'.tmp'),target=join(this.directory,name);
    try{
      await writeFile(temporary,data,{flag:'wx',mode:0o640});
      try{await link(temporary,target);}catch(error){
        if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
        const info=await lstat(target);if(!info.isFile()||info.isSymbolicLink())throw new Error('Invalid existing image');
        const existing=await readFile(target),metadata=await sharp(existing).metadata();
        if(metadata.width!==width||metadata.height!==height)throw new Error('Existing image differs');
        await sharp(existing,{failOn:'error'}).stats();
      }
    }finally{await unlink(temporary).catch(()=>{});}
  }
  /** Called only after the primary file and database ownership record are committed. */
  async register(url:string,type:'image'|'video',dimensions:{width:number;height:number}):Promise<MediaPresentation|undefined>{
    const name=this.fileName(url);if(!name)return;
    const existing=await this.manifest(name);if(existing)return existing.presentation;
    const presentation:MediaPresentation={width:dimensions.width,height:dimensions.height};
    try{
      if(type==='image'){
        const source=await readFile(join(this.directory,name)),base=name.slice(0,-5);
        const sources:{url:string;width:number}[]=[];
        for(const width of [640,1280]){
          if(dimensions.width<=width)continue;
          const {data:thumbnail,info}=await sharp(source,{limitInputPixels:30_000_000}).resize({width,withoutEnlargement:true}).webp({quality:84,smartSubsample:true,effort:4}).toBuffer({resolveWithObject:true});
          if(thumbnail.length>=source.length)continue;
          const variant=`${base}.w${width}.webp`;
          // UUID variants never change once published: safe for immutable caching.
          await this.publishImage(variant,thumbnail,info.width,info.height);
          sources.push({url:`/uploads/${variant}`,width});
        }
        if(sources.length)presentation.sources=[...sources,{url,width:dimensions.width}];
      }
      await this.save(name,{version:1,status:type==='video'?'pending':'complete',presentation});
      if(type==='video')this.enqueue(name);
      return presentation;
    }catch{console.warn('Media presentation preparation skipped; original upload remains available');return;}
  }
  private enqueue(name:string){if(this.options.processVideos!==false&&!this.stopped&&this.pending.size<100){this.pending.add(name);void this.process();}}
  private async process(){
    if(this.working||this.stopped)return;this.working=true;
    try{
      while(this.pending.size&&!this.stopped){
        const name=this.pending.values().next().value!;this.pending.delete(name);
        const record=await this.manifest(name);if(!record||record.status!=='pending')continue;
        try{
          const source=join(this.directory,name);
          await assertUploadStorage(this.directory,(await stat(source)).size*3);
          const result=await optimizeVideoFile(source);
          const presentation:MediaPresentation={width:result.width||record.presentation.width,height:result.height||record.presentation.height,
            ...(result.poster?{posterUrl:'/uploads/'+basename(result.poster.path)}:{}),
            ...(result.playback?{playbackUrl:'/uploads/'+basename(result.playback.path)}:{})};
          await this.save(name,{version:1,status:'complete',presentation});
        }catch{await this.save(name,{...record,status:'failed'}).catch(()=>{});console.warn('Media optimization skipped; original video remains available');}
      }
    }finally{this.working=false;}
  }
  private async resume(){
    try{for(const name of await readdir(this.metadataDirectory)){
      if(this.pending.size>=100||this.stopped)break;
      const upload=name.endsWith('.json')?name.slice(0,-5):'';
      if(uploadName.test(upload)&&(await this.manifest(upload))?.status==='pending')this.enqueue(upload);
    }}catch{/* No media have been uploaded yet. */}
  }
  start(){if(this.timer)return;this.stopped=false;void this.resume();this.timer=setInterval(()=>void this.resume(),60000);this.timer.unref();}
  stop(){this.stopped=true;if(this.timer)clearInterval(this.timer);this.timer=undefined;}
}
export const mediaStore=new MediaStore(uploadDirectory);
