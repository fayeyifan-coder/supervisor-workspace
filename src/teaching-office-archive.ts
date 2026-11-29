import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, realpath, readdir, rename, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { requireExportDestination } from "./business-export-files";
import { officeDigest } from "./teaching-office";
import { planId } from "./study-plans";
import { WorkspaceFault } from "./workspace-fault";
import { monthlyPrintSheets, type SigninKind, type SigninTemplateVersion } from "./signin-calendar";
import type { OfficeArchiveEntry, OfficeArchiveView, OfficeDocumentRecord } from "./teaching-office-model";

const fail=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const notFound=(error:unknown)=>(error as NodeJS.ErrnoException).code==="ENOENT";
const hash=/^[a-f0-9]{64}$/;
const directoryId=/^doc-[0-9a-f-]{36}$/;
const templateName=/^template-([a-f0-9]{64})\.(?:xlsx|xls)$/;
const maxFile=24*1024*1024, maxJson=2*1024*1024;
const equalPath=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();

async function directory(path:string,create=false){
 if(create)await mkdir(path).catch(e=>{if(e.code!=="EEXIST")throw e;});
 const entry=await lstat(path);
 if(!entry.isDirectory()||entry.isSymbolicLink()||!equalPath(await realpath(path),path))fail("文档目录路径发生变化。");
}
async function read(path:string,limit=maxFile,links=1){
 const entry=await lstat(path);
 if(!entry.isFile()||entry.isSymbolicLink()||entry.nlink!==links||entry.size>limit||!equalPath(await realpath(path),path))fail("档案文件路径或容量无效。");
 const f=await open(path,"r");
 try{
  const stat=await f.stat(),bytes=Buffer.alloc(stat.size);
  if(stat.ino!==entry.ino||stat.dev!==entry.dev||stat.size!==entry.size||stat.nlink!==links)fail("档案文件发生变化。");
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
const templateFile=(r:OfficeDocumentRecord)=>"template-"+r.templateSha256+"."+r.format;
const signinRegistration=/^signin-template-(weekday|saturday|sunday)-([0-9a-f-]{36})\.json$/u;
const signinTemplateFile=(version:SigninTemplateVersion)=>"template-"+version.sha256+".xlsx";
const signinRegistrationFile=(entry:SigninTemplateVersion)=>"signin-template-"+entry.kind+"-"+entry.version+".json";
function readSigninRegistration(path:string,bytes:Buffer):SigninTemplateVersion{
 const match=signinRegistration.exec(path), value=decode<SigninTemplateVersion>(bytes);
 if(!match||!value||value.kind!==match[1]||value.version!==match[2]||!hash.test(value.sha256)||
  !Number.isFinite(Date.parse(value.registeredAt)))fail("签到模板版本记录无效。");
 planId(value.version);
 return value;
}
type BackupFile={path:string;bytes:number;sha256:string};
const manifestName="office-backup.json",completeName="office-backup.complete";
const marker=(manifest:Buffer)=>Buffer.from("sw-office-documents-v1\n"+officeDigest(manifest)+"\n");
type Backup={format:"sw-office-documents-v1";createdAt:string;files:BackupFile[];excludedPending:number};

function checkMetadata(r:OfficeDocumentRecord,id:string) {
 if(!r||r.schema!==1||r.id!==id||!["generated","final"].includes(r.status)||
  !["progress","parent","weekly","plan","signin"].includes(r.kind)||!(r.kind==="plan"?r.format==="docx":r.format==="xlsx"||r.kind==="parent"&&r.format==="xls")||
  !hash.test(r.sha256)||!hash.test(r.templateSha256)||!Number.isSafeInteger(r.bytes)||r.bytes<=0||r.bytes>maxFile||
  typeof r.displayName!=="string"||r.displayName.length>250||typeof r.createdAt!=="string"||!Number.isFinite(Date.parse(r.createdAt))||
  !Array.isArray(r.manual)||!r.range||typeof r.range.from!=="string"||typeof r.range.to!=="string"||
  !Array.isArray(r.sources)||r.sources.length===0&&r.kind!=="signin"||r.sources.length>500)fail("文档历史记录结构无效。");
 if(r.signinPrintSheets!==undefined&&(r.kind!=="signin"||!Array.isArray(r.signinPrintSheets)||
  !r.signinPrintSheets.length||new Set(r.signinPrintSheets).size!==r.signinPrintSheets.length||
  !Object.values(monthlyPrintSheets).some(sheets=>r.signinPrintSheets!.every(name=>sheets.includes(name)))))
   fail("签到打印页记录无效。");
 for(const row of r.sources)planId(row.studentId);
 if(r.previousId)planId(r.previousId);
 if(r.status==="final"&&!r.previousId)fail("最终归档件缺少来源版本。");
 return r;
}

function checkPrevious(r:OfficeDocumentRecord,previous:OfficeDocumentRecord){
 const students=(item:OfficeDocumentRecord)=>item.sources.map(row=>row.studentId).sort().join("/");
 if(r.kind!==previous.kind||r.format!==previous.format||r.templateSha256!==previous.templateSha256||
  r.range.from!==previous.range.from||r.range.to!==previous.range.to||students(r)!==students(previous))
  fail("文档版本的来源记录不一致。");
}

const pendingFile=(path:string)=>join(dirname(path),".pending-file-"+basename(path));
async function exists(path:string){try{return await lstat(path);}catch(error){if(!notFound(error))throw error;}}

// Publication never replaces a destination. An interrupted link can be finalized on a verified retry.
async function sameFile(path:string,bytes:Buffer,repair=false){
 const target=await exists(path);
 if(!target)return false;
 const stage=pendingFile(path);
 if(target.nlink===2){
  const pending=await exists(stage);
  if(!pending||pending.ino!==target.ino||pending.dev!==target.dev||!(await read(stage,maxFile,2)).equals(bytes))
   fail("恢复目标已有冲突，原文件已保留。");
  if(!(await read(path,maxFile,2)).equals(bytes))fail("恢复目标已有冲突，原文件已保留。");
  if(repair)await unlink(stage);
 }else if(!(await read(path)).equals(bytes))fail("恢复目标已有冲突，原文件已保留。");
 return true;
}

async function installFile(path:string,bytes:Buffer){
 const parent=dirname(path),stage=pendingFile(path);
 await directory(parent);
 if(await sameFile(path,bytes,true))return;
 const leftover=await exists(stage);
 if(leftover){
  if(!leftover.isFile()||leftover.isSymbolicLink()||leftover.nlink!==1||!equalPath(await realpath(stage),stage))
   fail("恢复暂存文件路径异常，已保留现场。");
  // Retain a failed partial file while starting a fresh attempt for the same known destination.
  await rename(stage,join(parent,".pending-"+randomUUID()));
 }
 await write(stage,bytes);
 if(!(await read(stage)).equals(bytes))fail("暂存文件完整性校验失败。");
 try{await link(stage,path);}
 catch(error){if((error as NodeJS.ErrnoException).code==="EEXIST")fail("恢复目标已有冲突，原文件已保留。");throw error;}
 await unlink(stage);
 if(!(await read(path)).equals(bytes))fail("发布后的文件完整性校验失败。");
}

async function inspectBackup(parent:string,expected?:Buffer){
 await directory(parent);
 if(!expected&&!(await exists(join(parent,completeName))))fail("文档备份缺少完成标记。请使用经过核验的新备份。");
 const bytes=await read(join(parent,manifestName),maxJson);
 if(expected?!bytes.equals(expected):!(await read(join(parent,completeName),128)).equals(marker(bytes)))
  fail("文档备份完成标记与清单摘要不符。");
 const manifest=decode<Backup>(bytes);
 if(!manifest||manifest.format!=="sw-office-documents-v1"||!Array.isArray(manifest.files)||!Number.isSafeInteger(manifest.excludedPending)||manifest.excludedPending<0)
  fail("文档备份清单无效。");
 const files=new Map<string,BackupFile>(),records=new Map<string,OfficeDocumentRecord>();
 const signins:SigninTemplateVersion[]=[];
 const verify=async (path:string,item:BackupFile)=>{
  const contents=await read(join(parent,path),path.endsWith("/record.json")||signinRegistration.test(path)?maxJson:maxFile);
  if(contents.length!==item.bytes||officeDigest(contents)!==item.sha256)fail("文档备份摘要不一致。");
  return contents;
 };
 for(const item of manifest.files){
  if(!item||typeof item.path!=="string"||!hash.test(item.sha256)||!Number.isSafeInteger(item.bytes)||item.bytes<=0||item.bytes>maxFile||files.has(item.path))
   fail("文档备份条目无效。");
  const [,folder,leaf]=/^(doc-[0-9a-f-]{36})\/(record\.json|document\.(?:xlsx|xls|docx))$/.exec(item.path)??[];
  if(folder){planId(folder.slice(4));await directory(join(parent,folder));}
  else if(!signinRegistration.test(item.path)&&templateName.exec(item.path)?.[1]!==item.sha256)fail("文档备份包含无效的模板或路径。");
  const data=await verify(item.path,item);
  if(leaf==="record.json"){const id=folder.slice(4);records.set(id,checkMetadata(decode(data),id));}
  if(signinRegistration.test(item.path))signins.push(readSigninRegistration(item.path,data));
  files.set(item.path,item);
 }
 const templates=new Set<string>();
 for(const r of records.values()){
  const item=files.get(docDir(r.id)+"/"+filename(r));
  if(!item||item.sha256!==r.sha256||item.bytes!==r.bytes)fail("备份缺少匹配的文档。");
  if(r.kind!=="plan"){
   const template=templateFile(r);
   if(!files.has(template))fail("备份缺少匹配的历史模板。");
   templates.add(template);
  }
  const visited=new Set([r.id]);
  let node=r;
  while(node.previousId){
   const previous=records.get(node.previousId);
   if(!previous||visited.has(node.previousId))return fail("备份中的历史文档来源缺失或成环。");
   checkPrevious(node,previous);visited.add(previous.id);node=previous;
  }
 }
 for(const version of signins){
  const name=signinTemplateFile(version);
  if(!files.has(name))fail("备份缺少已登记的签到模板。");
  templates.add(name);
 }
 if(records.size*2+templates.size+signins.length!==files.size)fail("备份存在未归属的文件。");
 return {records:[...records.values()],templates:[...templates],signins,excludedPending:manifest.excludedPending,
  file:(path:string)=>verify(path,files.get(path)!)};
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
 async document(raw:unknown){
  try{return await this.checkedFile(await this.info(planId(raw)));}
  catch(error){if(notFound(error))fail("归档文件缺失，请先找回同摘要文件。");throw error;}
 }
 async signinVersions():Promise<SigninTemplateVersion[]>{
  try{await directory(this.root);}catch(error){if(notFound(error))return [];throw error;}
  const names=(await readdir(this.root)).filter(name=>signinRegistration.test(name));
  const versions=await Promise.all(names.map(async name=>readSigninRegistration(name,await read(join(this.root,name),maxJson))));
  return versions.sort((a,b)=>b.registeredAt.localeCompare(a.registeredAt)||b.version.localeCompare(a.version));
 }
 async registerSignin(kind:SigninKind,bytes:Buffer):Promise<SigninTemplateVersion>{
  await directory(this.root,true);
  const sha256=officeDigest(bytes),latest=(await this.signinVersions()).find(item=>item.kind===kind);
  const entry=latest?.sha256===sha256?latest:{kind,version:randomUUID(),sha256,registeredAt:new Date(Math.max(Date.now(),latest?Date.parse(latest.registeredAt)+1:0)).toISOString()};
  await installFile(join(this.root,signinTemplateFile(entry)),bytes);
  await installFile(join(this.root,signinRegistrationFile(entry)),encode(entry));
  return entry;
 }
 async signinTemplate(kind:SigninKind,version:unknown){
  const latest=(await this.signinVersions()).find(item=>item.kind===kind);
  if(!latest||latest.version!==version)throw new WorkspaceFault("conflict","登记的原始模板已变化，请重新打开模板列表。");
  const template=await read(join(this.root,signinTemplateFile(latest)));
  if(officeDigest(template)!==latest.sha256)fail("登记的签到模板摘要不符。");
  return {entry:latest,template};
 }
 async save(input:Omit<OfficeDocumentRecord,"schema"|"id"|"bytes"|"sha256">,bytes:Buffer,template?:Buffer){
  const id=randomUUID(), r=checkMetadata({...input,schema:1,id,bytes:bytes.length,sha256:officeDigest(bytes)},id);
  await directory(this.root,true);
  if(r.previousId)checkPrevious(r,await this.info(r.previousId));
  if(template){
   const digest=officeDigest(template);
   if(digest!==r.templateSha256)fail("模板身份与预览不同。");
   const path=join(this.root,templateFile(r));
   await installFile(path,template);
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
  await installFile(target,data);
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
   if(r.kind!=="plan")templates.add(templateFile(r));
  }
  for(const version of await this.signinVersions()){
   const name=signinRegistrationFile(version);
   await add(name,await read(join(this.root,name),maxJson));
   templates.add(signinTemplateFile(version));
  }
  for(const name of templates){
   const bytes=await read(join(this.root,name));
   if(officeDigest(bytes)!==templateName.exec(name)?.[1])fail("备份遇到模板摘要不一致。");
   await add(name,bytes);
  }
  const manifest=encode({format:"sw-office-documents-v1",createdAt:new Date().toISOString(),files,excludedPending:listing.unfinished} satisfies Backup);
  if(manifest.length>maxJson)fail("文档备份清单过大。");
  await write(join(out,manifestName),manifest);
  await inspectBackup(out,manifest);
  const completePath=join(out,completeName),completion=marker(manifest);
  await write(completePath,completion);
  if(!(await read(completePath,128)).equals(completion))fail("文档备份完成标记读取不一致。");
  return {path:out,files:files.length,sha256:officeDigest(manifest),excludedPending:listing.unfinished};
 }
 async restore(parent:string,students:ReadonlySet<string>){
  const backup=await inspectBackup(parent);
  if(backup.records.some(r=>r.sources.some(s=>!students.has(s.studentId))))fail("备份中的学生身份与当前档案不一致。");
  await directory(this.root,true);
  const records=backup.records.map(r=>({r,dest:this.doc(r.id),meta:docDir(r.id)+"/record.json",file:docDir(r.id)+"/"+filename(r)}));
  // Look for conflicts throughout the target before copying any managed document or template.
  for(const template of backup.templates)await sameFile(join(this.root,template),await backup.file(template));
  for(const entry of backup.signins){
   const name=signinRegistrationFile(entry);
   await sameFile(join(this.root,name),await backup.file(name));
  }
  for(const entry of records){
   if(!await exists(entry.dest))continue;
   await directory(entry.dest);
   if(!await sameFile(join(entry.dest,"record.json"),await backup.file(entry.meta)))fail("已存在的归档没有同一版本记录。");
   await sameFile(join(entry.dest,filename(entry.r)),await backup.file(entry.file));
  }
  try{
   for(const template of backup.templates)await installFile(join(this.root,template),await backup.file(template));
   for(const entry of records){
    if(await exists(entry.dest)){
     await directory(entry.dest);
     await installFile(join(entry.dest,"record.json"),await backup.file(entry.meta));
     await installFile(join(entry.dest,filename(entry.r)),await backup.file(entry.file));
     continue;
    }
    const stage=join(this.root,".pending-restore-"+randomUUID());await mkdir(stage);
    await installFile(join(stage,filename(entry.r)),await backup.file(entry.file));
    await installFile(join(stage,"record.json"),await backup.file(entry.meta));
    if(await exists(entry.dest))fail("恢复目标已出现同名归档，原文件已保留。");
    await rename(stage,entry.dest);
   }
   for(const entry of backup.signins){
    const name=signinRegistrationFile(entry);
    await installFile(join(this.root,name),await backup.file(name));
   }
  }catch(error){
   if(error instanceof WorkspaceFault)throw error;
   throw new WorkspaceFault("failed","文档恢复中断。已完成的版本保留，可使用同一备份安全重试。");
  }
  return {records:records.length,templates:backup.templates.length,excludedPending:backup.excludedPending};
 }
}
