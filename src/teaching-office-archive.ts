import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, realpath, readdir, rename } from "node:fs/promises";
import { basename, join } from "node:path";
import { requireExportDestination } from "./business-export-files";
import { officeDigest } from "./teaching-office";
import { planId } from "./study-plans";
import { WorkspaceFault } from "./workspace-fault";
import type { OfficeArchiveEntry, OfficeArchiveView, OfficeDocumentRecord } from "./teaching-office-model";

const fail=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const notFound=(error:unknown)=>(error as NodeJS.ErrnoException).code==="ENOENT";
const hash=/^[a-f0-9]{64}$/;
const directoryId=/^doc-[0-9a-f-]{36}$/;
const templateName=/^template-[a-f0-9]{64}\.xlsx$/;
const maxFile=24*1024*1024, maxJson=2*1024*1024;
const equalPath=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();

async function directory(path:string,create=false){
 if(create)await mkdir(path).catch(e=>{if(e.code!=="EEXIST")throw e;});
 const entry=await lstat(path);
 if(!entry.isDirectory()||entry.isSymbolicLink()||!equalPath(await realpath(path),path))fail("文档目录路径发生变化。");
}
async function read(path:string,limit=maxFile){
 const entry=await lstat(path);
 if(!entry.isFile()||entry.isSymbolicLink()||entry.nlink!==1||entry.size>limit||!equalPath(await realpath(path),path))fail("档案文件路径或容量无效。");
 const f=await open(path,"r");
 try{
  const stat=await f.stat(),bytes=Buffer.alloc(stat.size);
  if(stat.ino!==entry.ino||stat.dev!==entry.dev||stat.size!==entry.size)fail("档案文件发生变化。");
  const {bytesRead}=await f.read(bytes,0,bytes.length,0);
  if(bytesRead!==bytes.length||(await f.stat()).mtimeMs!==stat.mtimeMs)fail("档案文件读取不完整。");
  return bytes;
 }finally{await f.close();}
}
async function write(path:string,bytes:Buffer){
 const f=await open(path,"wx");
 try{await f.writeFile(bytes);await f.sync();}
 finally{await f.close();}
}
const encode=(value:unknown)=>Buffer.from(JSON.stringify(value,null,2)+"\n","utf8");
const decode=<T>(bytes:Buffer)=>JSON.parse(bytes.toString("utf8")) as T;
const docDir=(id:string)=>"doc-"+planId(id);
const filename=(r:OfficeDocumentRecord)=>"document."+r.format;
type BackupFile={path:string;bytes:number;sha256:string};
type Backup={format:"sw-office-documents-v1";createdAt:string;files:BackupFile[]};

function checkMetadata(r:OfficeDocumentRecord,id:string) {
 if(!r||r.schema!==1||r.id!==id||!["generated","final"].includes(r.status)||
  !["progress","parent","weekly","plan","signin"].includes(r.kind)||!["xlsx","docx"].includes(r.format)||
  !hash.test(r.sha256)||!hash.test(r.templateSha256)||!Number.isSafeInteger(r.bytes)||r.bytes<=0||r.bytes>maxFile||
  typeof r.displayName!=="string"||r.displayName.length>250||typeof r.createdAt!=="string"||!Number.isFinite(Date.parse(r.createdAt))||
  !Array.isArray(r.manual)||!r.range||typeof r.range.from!=="string"||typeof r.range.to!=="string"||
  !Array.isArray(r.sources)||r.sources.length===0&&r.kind!=="signin"||r.sources.length>500)fail("文档历史记录结构无效。");
 for(const row of r.sources)planId(row.studentId);
 if(r.previousId)planId(r.previousId);
 return r;
}

export class OfficeArchive {
 constructor(private readonly root:string){}
 private doc(id:string){return join(this.root,docDir(id));}
 private async info(id:string){await directory(this.doc(id));return checkMetadata(decode<OfficeDocumentRecord>(await read(join(this.doc(id),"record.json"),maxJson)),id);}
 private async checkedFile(r:OfficeDocumentRecord,folder=this.doc(r.id)){
  const path=join(folder,filename(r)), data=await read(path);
  if(data.length!==r.bytes||officeDigest(data)!==r.sha256)fail("文档摘要不符。");
  return {path,data};
 }
 async save(input:Omit<OfficeDocumentRecord,"schema"|"id"|"bytes"|"sha256">,bytes:Buffer,template?:Buffer){
  const id=randomUUID(), r=checkMetadata({...input,schema:1,id,bytes:bytes.length,sha256:officeDigest(bytes)},id);
  await directory(this.root,true);
  if(template){
   const digest=officeDigest(template);
   if(digest!==r.templateSha256)fail("模板身份与预览不同。");
   const path=join(this.root,"template-"+digest+".xlsx");
   try{await write(path,template);}
   catch(error){if((error as NodeJS.ErrnoException).code!=="EEXIST")throw error;}
   if(officeDigest(await read(path))!==digest)fail("存档模板摘要不符。");
  }
  const staging=join(this.root,".pending-"+id);
  await mkdir(staging);
  const meta=encode(r);
  if(meta.length>maxJson)fail("文档来源记录容量过大。");
  await write(join(staging,filename(r)),bytes);
  await write(join(staging,"record.json"),meta);
  await this.checkedFile(r,staging);
  await directory(this.root);
  await rename(staging,this.doc(id));
  return r;
 }
 async list():Promise<OfficeArchiveView>{
  try{await directory(this.root);}catch(e){if(notFound(e))return {location:this.root,entries:[],unfinished:0};throw e;}
  const entries:OfficeArchiveEntry[]=[];
  const dirs=await readdir(this.root);
  for(const leaf of dirs.filter(name=>directoryId.test(name))){
   const record=await this.info(leaf.slice(4));
   let integrity:OfficeArchiveEntry["integrity"]="ok";
   try{await this.checkedFile(record);}catch(e){integrity=notFound(e)?"missing":"mismatch";}
   entries.push({record,integrity,path:join(this.doc(record.id),filename(record))});
  }
  entries.sort((a,b)=>b.record.createdAt.localeCompare(a.record.createdAt)||b.record.id.localeCompare(a.record.id));
  return {location:this.root,entries,unfinished:dirs.filter(name=>name.startsWith(".pending-")).length};
 }
 async attachFinal(id:unknown,path:string){
  const r=await this.info(planId(id));
  if(!path.toLowerCase().endsWith("."+r.format))fail("请选择与原文档格式一致的最终件。");
  return this.save({...r,createdAt:new Date().toISOString(),status:"final",previousId:r.id,displayName:basename(path)},await read(path));
 }
 async relink(id:unknown,path:string){
  const r=await this.info(planId(id)),target=join(this.doc(r.id),filename(r));
  const data=await read(path);
  if(data.length!==r.bytes||officeDigest(data)!==r.sha256)fail("所选文件与原档案摘要不同。");
  await write(target,data);
  await this.checkedFile(r);
 }
 async backup(parent:string,forbidden:readonly string[]){
  requireExportDestination(parent,forbidden);
  const listing=await this.list();
  if(listing.entries.some(item=>item.integrity!=="ok"))fail("存在缺失或摘要不符的文档，请处理后再备份。");
  const leaf="sw-office-backup-"+randomUUID();
  const out=join(parent,leaf);await mkdir(out);
  const files:BackupFile[]=[];
  async function add(relative:string,bytes:Buffer){
   await write(join(out,relative),bytes);
   files.push({path:relative,bytes:bytes.length,sha256:officeDigest(bytes)});
  }
  const templates=new Set<string>();
  for(const {record:r} of listing.entries){
   const folder=docDir(r.id);await mkdir(join(out,folder));
   await add(folder+"/record.json",await read(join(this.doc(r.id),"record.json"),maxJson));
   await add(folder+"/"+filename(r),(await this.checkedFile(r)).data);
   if(r.kind!=="plan")templates.add(r.templateSha256);
  }
  for(const digest of templates){
   const name="template-"+digest+".xlsx";
   const bytes=await read(join(this.root,name));
   if(officeDigest(bytes)!==digest)fail("备份遇到模板摘要不一致。");
   await add(name,bytes);
  }
  const manifest=encode({format:"sw-office-documents-v1",createdAt:new Date().toISOString(),files} satisfies Backup);
  if(manifest.length>maxJson)fail("文档备份清单过大。");
  await write(join(out,"office-backup.json"),manifest);
  return {path:out,files:files.length,sha256:officeDigest(manifest)};
 }
 async restore(parent:string,students:ReadonlySet<string>){
  await directory(parent);
  const manifest=decode<Backup>(await read(join(parent,"office-backup.json"),maxJson));
  if(manifest.format!=="sw-office-documents-v1"||!Array.isArray(manifest.files))fail("文档备份清单无效。");
  const files=new Map<string,BackupFile>();
  for(const item of manifest.files){
   if(!item||typeof item.path!=="string"||!hash.test(item.sha256)||!Number.isSafeInteger(item.bytes)||item.bytes<0||item.bytes>maxFile||files.has(item.path))fail("文档备份条目无效。");
   const [,dir,leaf]=/^(doc-[0-9a-f-]{36})\/(record\.json|document\.(?:xlsx|docx))$/.exec(item.path)??[];
   if(dir){planId(dir.slice(4));await directory(join(parent,dir));}
   else if(!templateName.test(item.path))fail("文档备份包含不支持的路径。");
   const b=await read(join(parent,item.path),leaf==="record.json"?maxJson:maxFile);
   if(b.length!==item.bytes||officeDigest(b)!==item.sha256||templateName.test(item.path)&&item.sha256!==item.path.slice(9,-5))fail("文档备份摘要不一致。");
   files.set(item.path,item);
  }
  const records:OfficeDocumentRecord[]=[];
  for(const path of files.keys()){
   if(!path.endsWith("/record.json"))continue;
   const parts=path.split("/"),r=checkMetadata(decode(await read(join(parent,path),maxJson)),parts[0].slice(4));
   if(r.sources.some(s=>!students.has(s.studentId)))fail("备份中的学生身份与当前档案不一致。");
   const item=files.get(docDir(r.id)+"/"+filename(r));
   if(!item||item.sha256!==r.sha256||item.bytes!==r.bytes||r.kind!=="plan"&&!files.has("template-"+r.templateSha256+".xlsx"))fail("备份缺少匹配的文档或模板。");
   records.push(r);
  }
  const templates=[...files.keys()].filter(p=>templateName.test(p));
  if(records.length*2+templates.length!==files.size)fail("备份存在未归属的文件。");
  await directory(this.root,true);
  for(const r of records){
   try{
    const existing=await this.info(r.id);
    if(officeDigest(encode(existing))!==officeDigest(encode(r)))fail("现有文档版本与备份冲突。");
    try{await this.checkedFile(existing);}catch(error){if(!notFound(error))throw error;}
   }catch(error){if(!notFound(error))throw error;}
  }
  const verifiedCopy=async (path:string,target:string)=>{
   const b=await read(join(parent,path),path.endsWith("/record.json")?maxJson:maxFile);
   if(officeDigest(b)!==files.get(path)?.sha256)fail("恢复期间源文件发生变化。");
   try{await write(target,b);}catch(e){
    if((e as NodeJS.ErrnoException).code!=="EEXIST"||officeDigest(await read(target))!==officeDigest(b))throw e;
   }
  };
  for(const template of templates)await verifiedCopy(template,join(this.root,template));
  for(const r of records){
   const folder=docDir(r.id);
   const dest=this.doc(r.id);
   try{await directory(dest);}
   catch(e){
    if(!notFound(e))throw e;
    const staging=join(this.root,".pending-"+randomUUID());await mkdir(staging);
    await verifiedCopy(folder+"/"+filename(r),join(staging,filename(r)));
    await verifiedCopy(folder+"/record.json",join(staging,"record.json"));
    await rename(staging,dest);continue;
   }
   await verifiedCopy(folder+"/"+filename(r),join(dest,filename(r)));
  }
  return {records:records.length,templates:templates.length};
 }
}
