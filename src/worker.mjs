import {proxySceneReview} from './scene-review-proxy.mjs';
import family from './family.mjs';
import {uploadRecording} from './voices-route.mjs';
import {journeyFilm} from './journey-films.mjs';
import {uploadFamilyDocument,deleteFamilyDocument,setDocumentCategory} from './family-content-route.mjs';
import {nakashProjection,nakashRoute} from './nakash.mjs';
import {NAKASH_WRITE_TOKEN,nakashShell} from './nakash-shell.mjs';
import {extendedKehaRoute} from './extended-keha.mjs';
import {HttpError,json,fail,text,uid,readJSON,boundedBody,checkOrigin,equal,stateFailure,sha256} from './http.mjs';
import {configured,putObject,getObject,deleteObject} from './hf.mjs';
import {videoSourceRoute,expireVideoSources} from './video-source-route.mjs';
import {multipartVideo} from './video-multipart.mjs';
import {videoClipRoute,videoEditRoute,videoUploadFinalize} from './video-clip-route.mjs';
import {recycleRoute} from './recycle-route.mjs';
import {couple,weddingCollection} from './weddings.mjs';
import {calendarResponse} from './calendar.mjs';
import {updatesRoute,dispatchUpdates,headRequestRoute,storySubmissionRoute} from './updates.mjs';
import {nurseryCollection} from './nursery.mjs';
import {galleryRevision} from './gallery.mjs';
import {personPageParams,personPageRevision} from './person-albums.mjs';
import {collectionPageRevision} from './collection-pages.mjs';
import {saveVideoAssetRoute,resolveVideoAsset} from './video-assets.mjs';
import {multipartVideoAsset} from './video-assets-multipart.mjs';
import {familyAiRoute,familyAiTick} from './family-ai-route.mjs';
import {livingFamilyRoute} from './living-family-route.mjs';
import {CUTOUT_MODEL_PATH,cutoutModelResponse} from './photo-cutout-model.mjs';
import {zipStream} from './zip.mjs';
import {PHOTO_METADATA_HEADER,MAX_PHOTO_METADATA_BYTES,decodeUploadMetadata} from '../public/assets/photo-upload-metadata.mjs';
export {FamilyState} from './state.mjs';
export {FamilyUpdates} from './updates.mjs';
export const LIMITS={photo:50*1024*1024,video:90*1024*1024,nostalgiaVideo:500*1024*1024,story:22*1024*1024,attachment:10*1024*1024,attachmentTotal:20*1024*1024};
// Public visitors receive this request marker with the page. It is not a password.
export const PUBLIC_WRITE_TOKEN='family-public-v1';

function client(db){return async(action,p={})=>{
  let response;
  try{response=await db.fetch(new Request('https://state.internal/',{method:'POST',body:JSON.stringify({...p,action}),headers:{'Content-Type':'application/json'}}));}
  catch(error){throw stateFailure(error);}
  let result;try{result=await response.json();}catch{throw new HttpError(503,'לא ניתן להשלים את הפעולה כרגע. נסו שוב.','STATE_INVALID_RESPONSE');}
  if(!response.ok){const error=new HttpError(response.status,result.error||'לא ניתן לשמור את השינוי.',result.code||(response.status>=500?'STATE_REQUEST_FAILED':null));if(Number.isInteger(result.retryAfter)&&result.retryAfter>0)error.retryAfter=result.retryAfter;throw error;}return result;
};}
export function sniff(head,video=false){
  const starts=bytes=>bytes.every((byte,index)=>head[index]===byte),word=(a,b)=>new TextDecoder().decode(head.slice(a,b));
  if(video){
    if(word(4,8)==='ftyp'&&!['avif','avis','heic','heix','mif1','msf1'].includes(word(8,12)))return word(8,12)==='qt  '?{ext:'.mov',mime:'video/quicktime'}:{ext:'.mp4',mime:'video/mp4'};
    if(starts([0x1a,0x45,0xdf,0xa3])&&word(0,128).toLowerCase().includes('webm'))return {ext:'.webm',mime:'video/webm'};
    throw new HttpError(415,'בחרו סרטון MP4, WebM או MOV. לתאימות רחבה מומלץ MP4 עם קידוד H.264.');
  }
  if(starts([255,216,255]))return {ext:'.jpg',mime:'image/jpeg'};
  if(starts([137,80,78,71,13,10,26,10]))return {ext:'.png',mime:'image/png'};
  if(['GIF87a','GIF89a'].includes(word(0,6)))return {ext:'.gif',mime:'image/gif'};
  if(word(0,4)==='RIFF'&&word(8,12)==='WEBP')return {ext:'.webp',mime:'image/webp'};
  if(word(4,8)==='ftyp'&&['avif','avis'].includes(word(8,12)))return {ext:'.avif',mime:'image/avif'};
  throw new HttpError(415,'בחרו תמונת JPG, PNG, WebP, GIF או AVIF. תמונות HEIC יש להמיר ל־JPG.');
}
function archiveFormat(head,name){
  try{return {...sniff(head),kind:'photo',maximum:LIMITS.photo};}catch{}
  try{return {...sniff(head,true),kind:'video',maximum:LIMITS.video};}catch{}
  const ext=name.match(/\.[^.]+$/)?.[0].toLowerCase(),word=new TextDecoder().decode(head);
  const starts=bytes=>bytes.every((byte,index)=>head[index]===byte);
  const types={'.pdf':'application/pdf','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.doc':'application/msword','.txt':'text/plain','.md':'text/markdown'};
  const valid=ext==='.pdf'?word.trimStart().startsWith('%PDF-'):ext==='.docx'?starts([80,75,3,4]):ext==='.doc'?starts([208,207,17,224,161,177,26,225]):['.txt','.md'].includes(ext)&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(word);
  if(valid)return {ext,mime:types[ext],kind:'document',maximum:LIMITS.attachment};
  throw new HttpError(415,'בחרו תמונה, סרטון MP4, WebM או MOV, או מסמך PDF, Word, TXT או Markdown.');
}
function filename(value){return String(value||'family').split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"|?*]/g,'_').slice(0,200)||'family';}
async function saveThumbnail(request,env,db,ctx,id,variant='thumbnail'){
  const item=await db('media.get',{id}),params=new URL(request.url).searchParams,revision=params.get('revision'),replace=params.get('replace')==='1';
  if((item.kind||(item.mime?.startsWith('image/')?'photo':null))!=='photo'||item.provider)throw new HttpError(400,'אפשר להכין תצוגה מקדימה לתמונה בלבד.');
  if(revision!==(item.photoRevision||'original'))throw new HttpError(409,'התמונה השתנתה בינתיים.');
  if(item[variant]?.revision===revision&&!replace)return json({saved:false,item:(await db('media.public',{id})).item});
  const bytes=await boundedBody(request,(variant==='preview'?4:1)*1024*1024),format=sniff(new Uint8Array(bytes).subarray(0,128));
  if(!['image/jpeg','image/webp'].includes(format.mime)||!bytes.byteLength||item.size&&bytes.byteLength>=item.size)throw new HttpError(400,'התצוגה המקדימה אינה קטנה מהמקור.');
  const key=(variant==='preview'?'previews/':'thumbnails/')+id+'/'+uid()+format.ext;
  await putObject(env,key,bytes,bytes.byteLength,format.mime);
  try{
    const result=await db('photo.thumbnail',{id,revision,variant,replace,thumbnail:{key,size:bytes.byteLength,mime:format.mime,revision}});
    if(!result.saved)ctx.waitUntil(deleteObject(env,key).catch(()=>{}));
    if(result.obsoleteKey)ctx.waitUntil(deleteObject(env,result.obsoleteKey).catch(()=>{}));
    const {obsoleteKey,...publicResult}=result;return json(publicResult);
  }catch(error){ctx.waitUntil(deleteObject(env,key).catch(()=>{}));throw error;}
}
async function photoAsset(env,item,request,ctx,derived){
  const cache=typeof caches!=='undefined'&&caches.default;
  if(!derived||!cache||request.headers.has('Range'))return getObject(env,item,request);
  // Authorization/existence was already checked in the live database. Only a
  // derived pixel key enters this internal edge cache, never a family record.
  const key=new Request(new URL('/.photo-cache/'+await sha256(item.key),request.url));
  let cached;try{cached=await cache.match(key);}catch{}
  if(cached){
    const headers=new Headers(cached.headers);headers.set('Cache-Control','private, max-age=300, must-revalidate');
    const etag=headers.get('ETag'),matched=request.headers.get('If-None-Match')?.split(',').some(value=>value.trim().replace(/^W\//,'')===etag||value.trim()==='*');
    return new Response(matched||request.method==='HEAD'?null:cached.body,{status:matched?304:200,headers});
  }
  const response=await getObject(env,item,request);
  if(response.status===200&&request.method==='GET'){
    const copy=response.clone(),headers=new Headers(copy.headers);headers.set('Cache-Control','public, max-age=2592000');
    ctx.waitUntil(cache.put(key,new Response(copy.body,{headers})).catch(()=>{}));
  }
  return response;
}
async function streamUpload(request,maximum,withPhotoMetadata=false){
  const prefix=withPhotoMetadata?request.headers.get(PHOTO_METADATA_HEADER):null,metadataLength=prefix===null?0:Number(prefix);
  if(prefix!==null&&(!/^[0-9]+$/.test(prefix)||!Number.isSafeInteger(metadataLength)||metadataLength<2||metadataLength>MAX_PHOTO_METADATA_BYTES))throw new HttpError(400,'פרטי התמונה אינם תקינים. בחרו את התמונה מחדש.');
  const raw=request.headers.get('Content-Length'),declared=Number(raw),size=declared-metadataLength;
  if(raw===null||!Number.isSafeInteger(declared))throw new HttpError(411,'לא התקבל גודל הקובץ. בחרו את הקובץ מחדש ונסו שוב.');
  if(size<=0)throw new HttpError(400,'הקובץ ריק.');if(size>maximum)throw new HttpError(413,'אפשר להעלות עד 50MB לתמונה ועד 90MB לסרטון.');
  const reader=request.body?.getReader();if(!reader)throw new HttpError(400,'הקובץ לא התקבל.');
  const first=[],metadata=metadataLength?new Uint8Array(metadataLength):null;let firstLength=0,metadataRead=0;
  while(firstLength<Math.min(128,size)){
    const part=await reader.read();if(part.done){await reader.cancel();throw new HttpError(400,'ההעלאה הופסקה לפני סיומה.');}
    let bytes=part.value;
    if(metadataRead<metadataLength){const amount=Math.min(metadataLength-metadataRead,bytes.byteLength);metadata.set(bytes.subarray(0,amount),metadataRead);metadataRead+=amount;bytes=bytes.subarray(amount);}
    if(bytes.byteLength){first.push(bytes);firstLength+=bytes.byteLength;}
    if(firstLength>size){await reader.cancel();throw new HttpError(400,'גודל הקובץ אינו מתאים לנתונים שהתקבלו.');}
  }
  const head=new Uint8Array(Math.min(128,firstLength));let offset=0;
  for(const part of first){const amount=Math.min(part.byteLength,head.length-offset);head.set(part.subarray(0,amount),offset);offset+=amount;if(offset===head.length)break;}
  let total=0,index=0;
  const body=new ReadableStream({
    async pull(controller){
      try{
        const next=index<first.length?{value:first[index++],done:false}:await reader.read();
        if(next.done){if(total!==size)throw new HttpError(400,'ההעלאה לא הושלמה.');controller.close();return;}
        total+=next.value.byteLength;if(total>size)throw new HttpError(400,'גודל הקובץ אינו תקין.');controller.enqueue(next.value);
      }catch(error){await reader.cancel().catch(()=>{});controller.error(error);}
    },cancel(reason){return reader.cancel(reason);}
  });
  return {size,head,body,metadata};
}
async function upload(request,env,db,ctx,{category,personId=null,mixed=false,mediaType='photo'}){
  const videoCategory=new URL(request.url).searchParams.get('group')||'family';
  if(category==='videos')await db('video.category',{id:videoCategory});
  if(!configured(env))throw new HttpError(503,'יש להשלים את חיבור האחסון לפני העלאת קבצים.');
  if(personId)await db('person',{id:personId});
  const eventId=category==='nostalgia'?new URL(request.url).searchParams.get('event'):null;
  if(eventId)await db('nostalgia.event',{id:eventId});
  const uploadId=new URL(request.url).searchParams.get('uploadId');
  if(uploadId){
    if(!/^[a-f0-9]{32}$/.test(uploadId))throw new HttpError(400,'אישור ההעלאה אינו תקין.');
    let existing;try{existing=await db('media.get',{id:uploadId});}catch(error){if(error.status!==404)throw error;}
    if(existing){
      await request.body?.cancel();
      if(existing.category!==category||existing.personId!==(personId||null)||existing.filename!==filename(new URL(request.url).searchParams.get('filename'))||existing.size!==Number(request.headers.get('Content-Length')))throw new HttpError(409,'הסרטון השתנה. בחרו אותו מחדש.');
      if(personId)return json({saved:true,file:existing.file,person:await db('person',{id:personId})});
      return json({saved:true,file:existing.file,collection:await db('collection',{kind:category})});
    }
  }
  const media=await streamUpload(request,mediaType==='document'?LIMITS.attachment:mixed||category==='videos'||mediaType==='video'?LIMITS.video:LIMITS.photo,true);
  const id=uploadId||uid(),original=filename(new URL(request.url).searchParams.get('filename'));
  let format,metadata=null;
  try{
    format=mixed||mediaType==='document'?archiveFormat(media.head,original):sniff(media.head,category==='videos'||mediaType==='video');
    if(mediaType==='document'){if(!['document','photo'].includes(format.kind))throw new HttpError(415,'בחרו מסמך או צילום תעודה.');format={...format,kind:'document',maximum:LIMITS.attachment};}
    if(format.maximum&&media.size>format.maximum)throw new HttpError(413,format.kind==='document'?'אפשר להעלות מסמך עד 10MB.':'אפשר להעלות תמונה עד 50MB.');
    if(media.metadata){
      if(format.kind&&format.kind!=='photo'||!format.mime.startsWith('image/'))throw new HttpError(400,'אפשר לצרף תאריך ותיאור בהעלאה של תמונה בלבד.');
      try{metadata=decodeUploadMetadata(media.metadata);metadata.caption=text(metadata.caption,'תיאור',5000);}catch{throw new HttpError(400,'תאריך הצילום או התיאור אינם תקינים. אפשר להשאיר שדות תאריך לא ידועים ריקים.');}
    }
  }catch(error){await media.body.cancel();throw error;}
  const prefix=category.startsWith('wedding:')?['weddings',category.slice(8)]:category.startsWith('nursery:')?['nursery',category.slice(8)]:[category,personId||'shared'];
  const item={id,category,personId,filename:original,name:original.replace(/\.[^.]*$/,'').replaceAll('_',' '),file:(personId?'gallery/':'')+id+format.ext,key:[...prefix,(uploadId?uid():id)+format.ext].join('/'),mime:format.mime,kind:format.kind||(format.mime.startsWith('image/')?'photo':'video'),size:media.size,caption:'',createdAt:new Date().toISOString()};
  if(category==='videos')item.videoCategory=videoCategory;
  if(eventId)item.nostalgiaEventIds=[eventId];
  if(metadata){item.caption=metadata.caption;item.takenDate=metadata.date;item.takenDateRevision=uid();if(metadata.labels)item.labels=metadata.labels;}
  let transfer=Promise.resolve(),body=media.body;
  if(typeof FixedLengthStream!=='undefined'){
    const fixed=new FixedLengthStream(media.size);transfer=body.pipeTo(fixed.writable);body=fixed.readable;
    // Catch immediately; Promise.all below still observes the original rejection.
    transfer.catch(()=>{});
  }
  await Promise.all([putObject(env,item.key,body,item.size,item.mime),transfer]);
  try{const registered=await db('media.add',{item,idempotentUpload:Boolean(uploadId),familyPhoto:metadata?.familyPhoto===true,faces:metadata?.faces,complete:metadata?.complete===true});if(registered.existingKey&&registered.existingKey!==item.key)ctx.waitUntil(deleteObject(env,item.key).catch(()=>{}));}
  catch(error){ctx.waitUntil(deleteObject(env,item.key).catch(()=>{}));throw error;}
  if(personId){const url=new URL(request.url);if(url.searchParams.get('layout')==='page')return json({saved:true,file:item.file,...await db('person.page',{id:personId,...personPageParams(url.searchParams)})},201);return json({saved:true,file:item.file,person:await db('person',{id:personId})},201);}
  return json({saved:true,file:item.file,collection:await db('collection',{kind:category})},201);
}
async function editPhoto(request,env,db,ctx,id){
  if(!configured(env))throw new HttpError(503,'יש להשלים את חיבור האחסון לפני שמירת תמונות.');
  const params=new URL(request.url).searchParams;let crop;
  try{crop=JSON.parse(params.get('crop'));}catch{throw new HttpError(400,'פרטי החיתוך אינם תקינים.');}
  const change={id,expectedVersion:params.get('expectedVersion'),baseVersion:params.get('baseVersion'),rotation:Number(params.get('rotation')),crop};
  await db('photo.prepare',change);
  const media=await streamUpload(request,LIMITS.photo);let format;
  try{format=sniff(media.head);}catch(error){await media.body.cancel();throw error;}
  const asCopy=params.get('saveAs')==='copy',versionId=uid(),version={id:versionId,key:(asCopy?'photo-copies/':'photo-versions/'+id+'/')+versionId+format.ext,mime:format.mime,size:media.size,filename:filename(params.get('filename'))};
  let body=media.body,transfer=Promise.resolve();
  if(typeof FixedLengthStream!=='undefined'){const fixed=new FixedLengthStream(media.size);transfer=body.pipeTo(fixed.writable);body=fixed.readable;transfer.catch(()=>{});}
  try{await Promise.all([putObject(env,version.key,body,media.size,format.mime),transfer]);}
  catch(error){ctx.waitUntil(deleteObject(env,version.key).catch(()=>{}));throw error;}
  try{return json(await db(asCopy?'photo.copy':'photo.save',{...change,version}),201);}
  catch(error){
    // A known transaction rejection cannot reference this unique staged file.
    // Keep bytes after an uncertain state-service failure: its commit may have succeeded.
    if(error.status>=400&&error.status<500)ctx.waitUntil(deleteObject(env,version.key).catch(()=>{}));
    throw error;
  }
}
async function story(request,env,db,ctx,id){
  const bytes=await boundedBody(request,LIMITS.story),contentType=request.headers.get('Content-Type')||'';
  let fields={},files=[];
  if(contentType.startsWith('application/json')){
    try{fields=JSON.parse(new TextDecoder().decode(bytes));if(!fields||Array.isArray(fields)||typeof fields!=='object')throw Error();}catch{throw new HttpError(400,'פרטי הסיפור אינם תקינים.');}
  }else if(contentType.startsWith('multipart/form-data')){
    let form;try{form=await new Response(bytes,{headers:{'Content-Type':contentType}}).formData();}catch{throw new HttpError(400,'הטופס לא נקלט. נסו שוב.');}
    for(const key of ['title','body','author','year','expectedUpdatedAt']){const value=form.get(key);if(value!==null&&typeof value!=='string')throw new HttpError(400,'פרטי הסיפור אינם תקינים.');fields[key]=value||'';}
    if(form.has('category'))fields.category=form.get('category');
    if(form.has('personIds')){try{fields.personIds=JSON.parse(form.get('personIds'));}catch{throw new HttpError(400,'בחרו אנשים מהרשימה.');}}
    files=form.getAll('files').filter(file=>typeof file!=='string'&&file.size>0);
  }else throw new HttpError(415,'יש לשלוח טופס סיפור תקין.');
  fields.title=text(fields.title,'כותרת',200,true);fields.author=text(fields.author||'','שם המספר או המספרת',100);fields.body=text(fields.body||'','תוכן הסיפור',100000);
  if(files.length>10||files.some(file=>file.size>LIMITS.attachment)||files.reduce((n,file)=>n+file.size,0)>LIMITS.attachmentTotal)throw new HttpError(413,'אפשר לצרף עד עשרה מסמכים, עד 10MB לקובץ ועד 20MB יחד.');
  if(files.length&&!configured(env))throw new HttpError(503,'יש להשלים את חיבור האחסון לפני צירוף מסמכים.');
  const uploaded=[],attachments=[],texts=[],metadata=[];
  try{
    for(const file of files){
      const name=filename(file.name),ext=name.match(/\.[^.]+$/)?.[0].toLowerCase();
      const types={'.txt':'text/plain','.md':'text/markdown','.pdf':'application/pdf','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
      if(!types[ext])throw new HttpError(415,'אפשר לצרף TXT, Markdown, PDF או Word מסוג DOCX.');
      const buffer=new Uint8Array(await file.arrayBuffer());
      if(ext==='.pdf'&&!new TextDecoder().decode(buffer.subarray(0,20)).trimStart().startsWith('%PDF-'))throw new HttpError(415,'קובץ ה־PDF אינו תקין.');
      if(ext==='.docx'&&!(buffer[0]===0x50&&buffer[1]===0x4b&&buffer[2]===3&&buffer[3]===4))throw new HttpError(415,'מסמך ה־Word אינו תקין.');
      if(['.txt','.md'].includes(ext)){
        let imported;try{imported=new TextDecoder('utf-8',{fatal:true}).decode(buffer);}catch{imported=new TextDecoder('windows-1255').decode(buffer);}
        if(imported.length>100000)throw new HttpError(413,'טקסט הסיפור ארוך מדי. אפשר עד 100,000 תווים.');texts.push(imported);
      }
      const mediaId=uid(),key='stories/'+mediaId+ext;
      await putObject(env,key,buffer,file.size,types[ext]);uploaded.push(key);
      metadata.push({id:mediaId,key,category:'attachment',filename:name,mime:types[ext],size:file.size,createdAt:new Date().toISOString()});
      attachments.push({name,size:file.size,src:'/media/'+mediaId});
    }
    if(!fields.body&&texts.length)fields.body=text(texts.join('\n\n'),'תוכן הסיפור',100000);
    // Older active state objects must reject new tagged memories, rather than
    // silently saving their text while dropping chapter/person fields.
    const action=fields.category!==undefined||fields.personIds!==undefined?'memory.story.save':'story.save';
    let result;
    try{result=await db(action,{id,fields,attachments,files:metadata});}
    catch(error){if(action==='memory.story.save'&&error.status===404&&error.message==='הפעולה אינה זמינה.')throw new HttpError(503,'לא ניתן לשמור כרגע. הזיכרון נשאר בטופס; נסו שוב בעוד רגע.','MEMORY_UPDATING');throw error;}
    return json(result,id?200:201);
  }catch(error){if(error.status>=400&&error.status<500||error.code==='MEMORY_UPDATING')for(const key of uploaded)ctx.waitUntil(deleteObject(env,key).catch(()=>{}));throw error;}
}
function snapshot(request,result){const etag='"'+result.revision+'"';return request.headers.get('If-None-Match')===etag?new Response(null,{status:304,headers:{ETag:etag,'Cache-Control':'no-store'}}):json(result,200,{ETag:etag});}
function secure(response){
  const headers=new Headers(response.headers);headers.set('X-Content-Type-Options','nosniff');headers.set('Referrer-Policy','same-origin');headers.set('X-Frame-Options','SAMEORIGIN');
  headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://i.ytimg.com; media-src 'self' blob:; frame-src 'self' https://www.youtube-nocookie.com; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'");
  headers.set('Cache-Control','private, no-store');return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
const worker = {
  async fetch(request,env,ctx){
    try{
      const scene=proxySceneReview(request);
      if(scene)return await scene;
      const url=new URL(request.url),path=url.pathname;
      if(path===CUTOUT_MODEL_PATH&&['GET','HEAD'].includes(request.method))return await cutoutModelResponse(request);
      if(!env.FAMILY_STATE)throw new HttpError(503,'צריך להשלים את הגדרת השמירה באתר.');
      const db=client(env.FAMILY_STATE.get(env.FAMILY_STATE.idFromName('keha-family')));
      if(!['GET','HEAD','POST'].includes(request.method))throw new HttpError(405,'הפעולה אינה נתמכת.');
      if(path==='/keha-extended'||path.startsWith('/keha-extended/')){
        const result=await extendedKehaRoute(request,env,db,ctx,{family,sniff,archiveFormat,streamUpload,saveThumbnail,editPhoto,story,limits:LIMITS,recycleRoute,
          nativeRoute:async(source,path)=>{
            const target=new URL(source.url);target.pathname=path;
            const headers=new Headers(source.headers);headers.set('X-Family-Token',PUBLIC_WRITE_TOKEN);
            return worker.fetch(new Request(target,new Request(source,{headers})),env,ctx);
          }});
        if(result)return secure(result);
      }
      if(path==='/nakash'||path.startsWith('/nakash/')){
        const options={family,sniff,archiveFormat,streamUpload,saveThumbnail,editPhoto,story,limits:LIMITS,recycleRoute,nakashToken:NAKASH_WRITE_TOKEN,
          nativeRoute:async(source,path)=>{
            const target=new URL(source.url);target.pathname=path;
            const headers=new Headers(source.headers);headers.set('X-Family-Token',PUBLIC_WRITE_TOKEN);
            return worker.fetch(new Request(target,new Request(source,{headers})),env,ctx);
          }};
        const shell=await nakashShell(request,env,async()=>{
          const dataRequest=new Request(new URL('/nakash/api/family',url));
          try {
            return await (await nakashRoute(dataRequest,env,db,ctx,options)).json();
          } catch {
            return nakashProjection(family,new Map());
          }
        });
        if(shell)return secure(shell);
        const result=await nakashRoute(request,env,db,ctx,options);
        if(result)return secure(result);
      }
      if(['/api/gallery/download','/api/media/download'].includes(path)&&request.method==='POST'){
        checkOrigin(request);
        const form=new URLSearchParams(new TextDecoder().decode(await boundedBody(request,4_000_000)));
        if(!equal(form.get('token'),PUBLIC_WRITE_TOKEN))throw new HttpError(403,'יש לרענן את הדף לפני ההורדה.');
        let ids;try{ids=JSON.parse(form.get('ids'));}catch{throw new HttpError(400,'בחרו תמונות להורדה.');}
        const {items}=await db(path==='/api/gallery/download'?'gallery.download':'media.download',{ids});
        const entries=items.map(item=>item.provider==='youtube'?{name:(item.name||'video')+'.url',open:async()=>new Response('[InternetShortcut]\r\nURL=https://www.youtube.com/watch?v='+item.youtubeId+'&t='+Math.floor(item.youtubeStart||0)+'\r\n')}:{name:item.filename||item.name||item.file,open:signal=>getObject(env,item,new Request(url.origin+'/media/'+item.id),r=>fetch(r,{signal}))});
        return new Response(zipStream(entries),{headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="Keha-Family-'+(path==='/api/gallery/download'?'Photos':'Media')+'-'+new Date().toISOString().slice(0,10)+'.zip"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
      }
      if(path==='/api/story-submissions'){
        checkOrigin(request);
        return await storySubmissionRoute(request,env);
      }
      if(request.method==='POST'&&path!=='/api/updates/one-click'){
        checkOrigin(request);
        if(!equal(request.headers.get('X-Family-Token'),PUBLIC_WRITE_TOKEN))throw new HttpError(403,'יש לרענן את הדף לפני שמירת השינוי.');
      }
      if(path.startsWith('/api/journey-films/'))return await journeyFilm(request,env,path.slice('/api/journey-films/'.length));
      if(path==='/api/family-ai'&&request.method==='GET')return json(await db('family-ai.list',{page:url.searchParams.get('page'),size:url.searchParams.get('size'),filter:url.searchParams.get('filter')||'all',query:url.searchParams.get('q')||'',excluded:url.searchParams.get('excluded')==='1'}));
      if(path==='/api/family-ai/removal/setup'&&request.method==='POST')return json(await db('family-ai.removal.setup',await readJSON(request,2000)));
      if(path==='/api/family-ai/exclude'&&request.method==='POST')return json(await db('family-ai.exclude',{...await readJSON(request,2000),client:request.headers.get('CF-Connecting-IP')||'unknown'}));
      if(path.startsWith('/api/family-ai/'))return await livingFamilyRoute(request,env,db,ctx)||await familyAiRoute(request,env,db,ctx);
      if(path==='/api/trash'||path.startsWith('/api/trash/'))return await recycleRoute(request,env,db);
      if(path.startsWith('/api/updates/'))return await updatesRoute(request,env,db);
      if(path==='/api/games/jachnun/head-request')return await headRequestRoute(request,env);
      const quizScores=/^\/api\/games\/(who-is-it|relationships|who-is-missing|trivia)\/scores$/.exec(path);
      if(quizScores){
        const game={'who-is-it':'photos',relationships:'kinship','who-is-missing':'missing',trivia:'trivia'}[quizScores[1]];
        if(request.method==='GET')return json(await db('game.quiz.scores',{game}));
        if(request.method==='POST')return json(await db('game.quiz.score.add',{...await readJSON(request,8192),game}));
        throw new HttpError(405,'הפעולה אינה נתמכת.');
      }
      if(path==='/api/games/jachnun/scores'){
        if(request.method==='GET')return json(await db('game.jachnun.scores'));
        if(request.method==='POST')return json(await db('game.jachnun.score.add',await readJSON(request,4096)));
        throw new HttpError(405,'הפעולה אינה נתמכת.');
      }
      if(path==='/api/games/rex/scores'){
        if(request.method==='GET')return json(await db('game.rex.scores'));
        if(request.method==='POST')return json(await db('game.rex.score.add',await readJSON(request,4096)));
        throw new HttpError(405,'הפעולה אינה נתמכת.');
      }
      if(path==='/api/games/neto-tetris/scores'){
        if(request.method==='GET')return json(await db('game.neto-tetris.scores'));
        if(request.method==='POST')return json(await db('game.neto-tetris.score.add',await readJSON(request,4096)));
        throw new HttpError(405,'הפעולה אינה נתמכת.');
      }
      if(path==='/api/games/ruti-house/scores'){
        if(request.method==='GET')return json(await db('game.ruti-house.scores'));
        if(request.method==='POST')return json(await db('game.ruti-house.score.add',await readJSON(request,4096)));
        throw new HttpError(405,'הפעולה אינה נתמכת.');
      }
      if(path==='/family-data.js'&&request.method==='GET'){
        let people={},dataAvailable=true;
        try{people=Object.fromEntries((await db('dates')).people.map(p=>[p.id,p]));}catch{dataAvailable=false;}
        const merged={...family,people:Object.fromEntries(Object.entries(family.people).map(([id,p])=>[id,{...p,name:people[id]?.name||p.name,birthday:people[id]?.birthday||p.birthday,deathDate:people[id]?.deathDate===undefined?p.deathDate||null:people[id].deathDate}]))};
        for(const person of Object.values(people))if(person.extra)merged.people[person.id]={id:person.id,name:person.name,firstName:person.name,lastName:'',birthday:person.birthday,extra:true,branch:null,generation:null,placeholder:false};
        return new Response('window.FAMILY_DATA='+JSON.stringify(merged)+';\nwindow.LOCAL_FAMILY_SERVER=true;\nwindow.FAMILY_API_TOKEN='+JSON.stringify(PUBLIC_WRITE_TOKEN)+';\nwindow.FAMILY_DATA_AVAILABLE='+dataAvailable+';\nwindow.FAMILY_CLOUD=true;\n',{headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
      }
      if(path==='/api/setup'&&request.method==='GET')return json({database:true,mediaConfigured:Boolean(configured(env)),limits:LIMITS});
      if(path==='/api/health'&&request.method==='GET')return json(await db('health'));
      if(path==='/api/search'&&request.method==='GET')return json(await db('site.search',Object.fromEntries(['q','person','type','branch','year','label','sort','page','size'].map(key=>[key,url.searchParams.get(key)||'']))));
      if(path==='/api/media'&&request.method==='GET'){
        if(request.headers.has('If-None-Match')){const {revision}=await db('people.revision');if(request.headers.get('If-None-Match')==='"'+revision+'"')return new Response(null,{status:304,headers:{ETag:'"'+revision+'"','Cache-Control':'no-store'}});}
        return snapshot(request,await db('people'));
      }
      if(path==='/api/tag-people'&&request.method==='GET'){
        if(request.headers.has('If-None-Match')){const {revision}=await db('tag.people.revision');if(request.headers.get('If-None-Match')==='"'+revision+'"')return new Response(null,{status:304,headers:{ETag:'"'+revision+'"','Cache-Control':'no-store'}});}
        return snapshot(request,await db('tag.people'));
      }
      if(path==='/api/photo-labels'&&request.method==='GET')return json(await db('photo.labels.catalog'));
      if(path==='/api/nursery'&&request.method==='GET')return json(await db('nursery'));
      if(path==='/api/memorial'&&request.method==='GET')return json(await db('memorial',{visitorId:/^[a-f0-9]{32}$/.test(request.headers.get('X-Candle-Visitor')||'')?request.headers.get('X-Candle-Visitor'):null}));
      if(path==='/api/games/who-is-it'&&request.method==='GET')return json(await db('game.quiz'));
      if(path==='/api/games/relationships'&&request.method==='GET')return json(await db('game.kinship'));
      if(path==='/api/games/who-is-missing'&&request.method==='GET')return json(await db('game.missing'));
      if(path==='/api/games/trivia'&&request.method==='GET')return json(await db('game.trivia',{language:url.searchParams.get('lang')||'he'}));
      if(path==='/api/games/trivia/questions'&&request.method==='POST')return json(await db('trivia.question.add',await request.json()));
      if(path==='/api/calendar'&&request.method==='GET'){
        const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        const people=Object.fromEntries((await db('dates')).people.map(p=>[p.id,p]));
        return json(await calendarResponse(url.searchParams.get('date')||today,url.searchParams.get('mode')||'gregorian',people,ctx,url.searchParams.get('lang')||'he'));
      }
      if(path==='/api/export'&&request.method==='GET')return json(await db('export'),200,{'Content-Disposition':'attachment; filename="family-backup.json"'});
      let match;
      if(path==='/api/photo-assets'&&request.method==='GET')return json(await db('photo.assets.queue',{after:url.searchParams.get('after'),limit:url.searchParams.get('limit')}));
      if(path==='/api/video-assets'&&request.method==='GET')return json(await db('video.assets.queue',{after:url.searchParams.get('after'),limit:url.searchParams.get('limit')}));
      if(path==='/api/gallery/face-scan'&&request.method==='GET')return json(await db('gallery.face.scan',{after:url.searchParams.get('after')}));
      if(path==='/api/gallery/selection'&&request.method==='GET')return json(await db('gallery.selection',{person:url.searchParams.get('person'),unit:url.searchParams.get('unit'),labels:url.searchParams.get('labels'),query:url.searchParams.get('q'),filter:url.searchParams.get('filter')||'all'}));
      if((match=/^\/api\/media\/([a-f0-9]{32})\/versions$/.exec(path))&&request.method==='GET')return json(await db('photo.versions',{id:match[1]}));
      if((match=/^\/api\/media\/([a-f0-9]{32})\/faces$/.exec(path))&&request.method==='GET')return json(await db('media.faces',{id:match[1]}));
      if((match=/^\/api\/nursery\/([^/]+)$/.exec(path))&&request.method==='GET')return snapshot(request,await db('collection',{kind:nurseryCollection(decodeURIComponent(match[1])),page:url.searchParams.get('page'),focus:url.searchParams.get('focus')}));
      if((match=/^\/api\/media\/([a-f0-9]{32})\/tags$/.exec(path))&&request.method==='GET')return json(await db('media.tags',{id:match[1]}));
      if((match=/^\/api\/media\/([a-f0-9]{32})\/view$/.exec(path))&&request.method==='GET')return json(await db('media.public',{id:match[1]}));
      if((match=/^\/api\/people\/([^/]+)\/selection$/.exec(path))&&request.method==='GET')return json(await db('person.selection',{id:decodeURIComponent(match[1]),kind:url.searchParams.get('kind'),...personPageParams(url.searchParams)}));
      if((match=/^\/api\/people\/([^/]+)\/page$/.exec(path))&&request.method==='GET'){
        const id=decodeURIComponent(match[1]),pages=personPageParams(url.searchParams),focus=url.searchParams.get('focus');
        if(!focus&&request.headers.has('If-None-Match')){const current=await db('person.revision',{id}),revision=personPageRevision(current.revision,pages);if(request.headers.get('If-None-Match')==='"'+revision+'"')return new Response(null,{status:304,headers:{ETag:'"'+revision+'"','Cache-Control':'no-store'}});}
        const result=await db('person.page',{id,...pages,focus}),resolved={...pages,...Object.fromEntries(['photos','videos','documents'].map(key=>[key,result.albums[key].page]))};return snapshot(request,{...result,revision:personPageRevision(result.person.revision,resolved)+(focus?':focus:'+focus:'')});
      }
      if((match=/^\/api\/people\/([^/]+)$/.exec(path))&&request.method==='GET')return snapshot(request,await db('person',{id:decodeURIComponent(match[1])}));
      if((match=/^\/api\/collections\/(photos|videos|gallery)$/.exec(path))&&request.method==='GET'){
        const kind=match[1],page=url.searchParams.get('page'),size=url.searchParams.get('size'),paged=url.searchParams.get('paged')==='1',query=url.searchParams.get('q'),filter=url.searchParams.get('filter')||'all',person=url.searchParams.get('person'),unit=url.searchParams.get('unit'),labels=url.searchParams.get('labels'),sort=url.searchParams.get('sort'),seed=url.searchParams.get('seed');
        if(kind==='gallery'&&!['all','untagged','partial','complete'].includes(filter))throw new HttpError(400,'בחרו סינון תמונות תקין.');
        if(request.headers.has('If-None-Match')){
          const current=await db('collection.revision',{kind});
          const revision=kind==='gallery'?galleryRevision(current.revision,{page,size,query,filter,person,unit,labels,sort,seed}):collectionPageRevision(current.revision,{paged,page,size});
          if(request.headers.get('If-None-Match')==='"'+revision+'"')return new Response(null,{status:304,headers:{ETag:'"'+revision+'"','Cache-Control':'no-store'}});
        }
        return snapshot(request,await db('collection',{kind,page,size,paged,query,filter,person,unit,labels,sort,seed}));
      }
      if(path==='/api/stories'&&request.method==='GET')return snapshot(request,await db('content.stories',{branch:'original'}));
      if(path==='/api/documents'&&request.method==='GET')return json(await db('content.documents',{branch:'original'}));
      if(path==='/api/documents/upload'&&request.method==='POST')return uploadFamilyDocument(request,env,db,ctx,{streamUpload,archiveFormat},'original');
      if((match=/^\/api\/documents\/([a-f0-9]{32})\/category$/.exec(path))&&request.method==='POST')return await setDocumentCategory(request,db,'original',match[1]);
      if((match=/^\/api\/documents\/([a-f0-9]{32})\/delete$/.exec(path))&&request.method==='POST')return deleteFamilyDocument(request,db,'original',match[1]);
      if(path==='/api/voices'&&request.method==='GET')return snapshot(request,await db('recordings'));
      if((match=/^\/api\/voices\/([a-f0-9]{32})\/audio$/.exec(path))&&['GET','HEAD'].includes(request.method)){
        const scope=request.headers.get('X-Family-Content-Scope')||url.searchParams.get('familyScope');if(scope)await db('content.voice.authorize',{branch:scope,id:match[1]});
        const item=await db('recording.get',{id:match[1]}),response=await getObject(env,item,request);
        if(!url.searchParams.has('download'))return response;
        const headers=new Headers(response.headers);headers.set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(item.filename));return new Response(response.body,{status:response.status,headers});
      }
      if(path==='/api/weddings'&&request.method==='GET')return json(await db('weddings'));
      if((match=/^\/api\/weddings\/([^/]+)$/.exec(path))&&request.method==='GET')return json(await db('wedding',{id:decodeURIComponent(match[1]),paged:url.searchParams.get('paged')==='1',page:url.searchParams.get('page'),size:url.searchParams.get('size')}));
      if(path==='/api/nostalgia'&&request.method==='GET')return snapshot(request,await db('collection',{kind:'nostalgia',paged:url.searchParams.get('paged')==='1',page:url.searchParams.get('page'),size:url.searchParams.get('size')}));
      if((match=/^\/api\/media\/([a-f0-9]{32})\/segment-project$/.exec(path))&&request.method==='GET')return json(await db('video.segment.project',{id:match[1],branch:request.headers.get('X-Family-Content-Scope')||url.searchParams.get('familyScope')}));
      if((match=/^\/api\/video-sources\/([a-f0-9]{64})\/play$/.exec(path))&&['GET','HEAD'].includes(request.method))return await videoSourceRoute(request,env,db,ctx,'play',sniff,match[1]);
      if((match=/^\/media\/([a-f0-9]{32})$/.exec(path))&&['GET','HEAD'].includes(request.method)){
        const scope=request.headers.get('X-Family-Content-Scope')||url.searchParams.get('familyScope');
        const access=scope?await db('content.media.authorize',{branch:scope,id:match[1],portrait:url.searchParams.get('portrait')}):null;
        if(scope==='shlomo'&&url.searchParams.has('version')&&url.searchParams.get('version')!==access.photoRevision)throw new HttpError(404,'הפריט לא נמצא.');
        let item=url.searchParams.has('version')?await db('photo.version',{id:match[1],versionId:url.searchParams.get('version')}):await db('media.get',{id:match[1]}),derived=false;
        const variant=url.searchParams.get('thumbnail')==='1'?'thumbnail':url.searchParams.get('preview')==='1'?'preview':null;
        if(variant&&!url.searchParams.has('version')&&item[variant]?.revision===(item.photoRevision||'original')){item={...item,...item[variant]};derived=true;}
        const videoAsset=resolveVideoAsset(item,url.searchParams);if(videoAsset){item=videoAsset;derived=videoAsset.videoAsset==='poster';}
        if(item.provider==='youtube')return new Response(null,{status:302,headers:{Location:'https://www.youtube.com/watch?v='+item.youtubeId+(item.youtubeStart?'&t='+Math.floor(item.youtubeStart)+'s':''),'Cache-Control':'no-store'}});
        return await photoAsset(env,item,request,ctx,derived);
      }
      if(request.method==='POST'){
        if((match=/^\/api\/media\/([a-f0-9]{32})\/video-segment-details$/.exec(path)))return json(await db('video.segment.details',{...await readJSON(request,80000),id:match[1],branch:request.headers.get('X-Family-Content-Scope')||url.searchParams.get('familyScope')}));
        if((match=/^\/api\/video-sources\/(start|part|status|complete|save|checkpoint|resume|discard)$/.exec(path)))return await videoSourceRoute(request,env,db,ctx,match[1],sniff);
        if(path==='/api/voices/upload')return await uploadRecording(request,env,db,ctx,streamUpload);
        if((match=/^\/api\/voices\/([a-f0-9]{32})$/.exec(path)))return json(await db('recording.edit',{...await readJSON(request,40000),id:match[1]}));
        if((match=/^\/api\/media\/([a-f0-9]{32})\/video-assets\/(poster|faststart|low|medium)\/multipart\/(start|part|complete|abort)$/.exec(path)))return await multipartVideoAsset(request,env,db,ctx,{id:match[1],variant:match[2],action:match[3]});
        if((match=/^\/api\/media\/([a-f0-9]{32})\/video-assets\/(poster|faststart|low|medium)$/.exec(path)))return await saveVideoAssetRoute(request,env,db,ctx,match[1],match[2]);
        if(path==='/api/collections/videos/categories'){const body=await readJSON(request,2000);return json(await db('video.category.create',{name:body.name,nameEn:body.nameEn}),201);}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/video-category$/.exec(path))){const body=await readJSON(request,2000);return json(await db('video.category.assign',{id:match[1],group:body.group,expectedGroup:body.expectedGroup}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/(video-upload|video-upload-remove)$/.exec(path)))return await videoUploadFinalize(request,env,db,ctx,match[1],{removeOnly:match[2]==='video-upload-remove'});
        if((match=/^\/api\/media\/([a-f0-9]{32})\/clip$/.exec(path)))return await videoClipRoute(request,env,db,ctx,match[1]);
        if((match=/^\/api\/media\/([a-f0-9]{32})\/(video-edit|video-remove)$/.exec(path)))return await videoEditRoute(request,env,db,ctx,match[1],{removeOnly:match[2]==='video-remove'});
        if((match=/^\/api\/media\/([a-f0-9]{32})\/framing$/.exec(path))){const body=await readJSON(request,2000);return json(await db('media.photo-frame',{id:match[1],framing:body.framing}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/(thumbnail|preview)$/.exec(path)))return await saveThumbnail(request,env,db,ctx,match[1],match[2]);
        if((match=/^\/api\/media\/([a-f0-9]{32})\/faces\/ignore$/.exec(path))){const body=await readJSON(request,4096);return json(await db('media.face.ignore',{id:match[1],photoRevision:body.photoRevision,rect:body.rect,ignored:body.ignored,faceId:body.faceId,expectedRevision:body.expectedRevision}));}
        if(path==='/api/collections/cover'){const body=await readJSON(request,2000);return json(await db('collection.cover',{kind:body.collection,mediaId:body.mediaId}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/faces\/review$/.exec(path))){const body=await readJSON(request,4096);return json(await db('media.face.review',{id:match[1],photoRevision:body.photoRevision,tagsRevision:body.tagsRevision,complete:body.complete}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/faces\/detection$/.exec(path))){const body=await readJSON(request,32000);return json(await db('media.face.scan.save',{id:match[1],photoRevision:body.photoRevision,version:body.version,faces:body.faces}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/edit$/.exec(path)))return await editPhoto(request,env,db,ctx,match[1]);
        if((match=/^\/api\/media\/([a-f0-9]{32})\/versions\/(original|[a-f0-9]{32})\/restore$/.exec(path))){const body=await readJSON(request,2000);return json(await db('photo.restore',{id:match[1],versionId:match[2],expectedVersion:body.expectedVersion}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/collections$/.exec(path))){const body=await readJSON(request,2000);return json(await db('media.collection.add',{id:match[1],collection:body.collection,scope:body.scope,included:body.included}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/faces\/save$/.exec(path))){const body=await readJSON(request,4096);return json(await db('media.face.save',{id:match[1],faceId:body.faceId,personId:body.personId,name:body.name,rect:body.rect,expectedRevision:body.expectedRevision}));}
        if((match=/^\/api\/nursery\/([^/]+)\/upload$/.exec(path)))return await upload(request,env,db,ctx,{category:nurseryCollection(decodeURIComponent(match[1]))});
        if((match=/^\/api\/memorial\/([^/]+)\/candles$/.exec(path))){const body=await readJSON(request,1000);return json(await db('candle.light',{id:decodeURIComponent(match[1]),visitorId:body.visitorId}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/tags\/patch$/.exec(path))){const body=await readJSON(request,64000);return json(await db('media.tags.patch',{id:match[1],changes:body.changes}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/labels$/.exec(path))){const body=await readJSON(request,2000);return json(await db('media.labels.patch',{id:match[1],label:body.label,tagged:body.tagged}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/photo-date$/.exec(path))){const body=await readJSON(request,2000);return json(await db('media.photo-date',{id:match[1],date:body.date,expectedRevision:body.expectedRevision}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/caption$/.exec(path))){const body=await readJSON(request,40000);return json(await db('media.caption.id',{id:match[1],caption:body.caption,expectedCaption:body.expectedCaption}));}
        if((match=/^\/api\/media\/([a-f0-9]{32})\/(delete|restore|tags|tag|untag|retag)$/.exec(path))){
          const body=await readJSON(request,match[2]==='tags'?64000:2000);
          if(match[2]==='tags')return json(await db('media.tags.save',{id:match[1],personIds:body.personIds,newNames:body.newNames,expectedRevision:body.expectedRevision}));
          if(match[2]==='tag')return json(await db('media.tag',{id:match[1],personId:body.personId,name:body.name,tagged:body.tagged}));
          return json(await db('media.'+match[2],{id:match[1],scope:body.scope,restoreProfile:body.restoreProfile,...(match[2]==='delete'?{password:body.password,client:request.headers.get('CF-Connecting-IP')||'unknown'}:{})}));
        }
        if((match=/^\/api\/weddings\/([^/]+)\/(date|greetings|upload|caption)$/.exec(path))){
          const id=decodeURIComponent(match[1]),action=match[2],kind=weddingCollection(id);
          if(action==='upload')return await upload(request,env,db,ctx,{category:kind,mixed:true});
          const body=await readJSON(request,64000);
          if(action==='date')return json(await db('wedding.date',{id,date:body.date,expectedRevision:body.expectedRevision}));
          if(action==='greetings')return json(await db('greeting.add',{id,author:body.author,body:body.body}),201);
          return json(await db('media.caption',{kind,file:body.file,caption:body.caption}));
        }
        if((match=/^\/api\/nostalgia\/multipart\/(start|part|complete|abort)$/.exec(path)))return await multipartVideo(request,env,db,ctx,{action:match[1],sniff,limit:LIMITS.nostalgiaVideo});
        if((match=/^\/api\/nostalgia\/(category|event|event-delete|assign)$/.exec(path))){const body=await readJSON(request,16000);return json(await db({'category':'nostalgia.category.save',event:'nostalgia.event.save','event-delete':'nostalgia.event.delete',assign:'nostalgia.assign'}[match[1]],body));}
        if((match=/^\/api\/nostalgia\/(upload|caption)$/.exec(path))){
          if(match[1]==='upload')return await upload(request,env,db,ctx,{category:'nostalgia',mixed:true});
          const body=await readJSON(request,40000);return json(await db('media.caption',{kind:'nostalgia',file:body.file,caption:body.caption}));
        }
        if((match=/^\/api\/people\/([^/]+)\/(photos|videos|documents|about|biography|caption|profile|birthday|death-date)$/.exec(path))){
          const id=decodeURIComponent(match[1]),action=match[2];
          if(action==='birthday')throw new HttpError(403,'תאריכי הלידה מעודכנים דרך מנהלי האתר בלבד.','BIRTHDAY_READ_ONLY');
          if(['photos','videos','documents'].includes(action))return await upload(request,env,db,ctx,{category:'personal',personId:id,mediaType:{photos:'photo',videos:'video',documents:'document'}[action]});
          const body=await readJSON(request,40000);
          if(action==='about')return json(await db('person.about',{id,about:body.about,expectedAbout:body.expectedAbout,language:body.language}));
          if(action==='biography')return json(await db('person.biography',{id,section:body.section,value:body.value,expectedValue:body.expectedValue,language:body.language}));
          if(action==='death-date')return json(await db('death.date',{id,date:body.date,expectedDate:body.expectedDate}));
          if(action==='profile')return json(await db('profile',{id,file:body.file,restorePrevious:body.restorePrevious}));
          return json(await db('media.caption',{personId:id,file:body.file,caption:body.caption}));
        }
        if((match=/^\/api\/collections\/(photos|videos|gallery)\/(upload|caption)$/.exec(path))){
          if(match[2]==='upload')return await upload(request,env,db,ctx,{category:match[1]});
          const body=await readJSON(request,40000);return json(await db('media.caption',{kind:match[1],file:body.file,caption:body.caption}));
        }
        if((match=/^\/api\/stories\/([a-f0-9]{24})\/category$/.exec(path))){const body=await readJSON(request,2000);return json(await db('memory.story.category',{id:match[1],category:body.category,expectedUpdatedAt:body.expectedUpdatedAt}));}
        if((match=/^\/api\/stories(?:\/([a-f0-9]{24}))?$/.exec(path)))return await story(request,env,db,ctx,match[1]||null);
        throw new HttpError(404,'הפעולה לא נמצאה.');
      }
      if(path.startsWith('/api/')||path.startsWith('/media/'))throw new HttpError(404,'הפריט לא נמצא.');
      if(path==='/'&&/^[a-f0-9]{32}$/.test(url.searchParams.get('media')||'')){
        const {item}=await db('media.public',{id:url.searchParams.get('media')});
        const response=await env.ASSETS.fetch(request),escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
        const title=item.caption||item.name,canonical=new URL('/',url.origin);canonical.searchParams.set('media',item.id);
        const tags='<meta property="og:type" content="website"><meta property="og:title" content="'+escape(title)+'"><meta property="og:description" content="Keha Family"><meta property="og:url" content="'+escape(canonical.href)+'">'+(item.kind==='photo'?'<meta property="og:image" content="'+escape(new URL(item.src,url.origin).href)+'">':'');
        const html=(await response.text()).replace('</head>',tags+'</head>');return secure(new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}}));
      }
      return secure(await env.ASSETS.fetch(request));
    }catch(error){return fail(error);}
  },
  async scheduled(controller,env,ctx){
    const db=client(env.FAMILY_STATE.get(env.FAMILY_STATE.idFromName('keha-family')));
    ctx.waitUntil(dispatchUpdates(env,db,controller.scheduledTime||Date.now()));
    ctx.waitUntil(familyAiTick(env,db,ctx));
    ctx.waitUntil(expireVideoSources(env,db));
  }
};
export default worker;

