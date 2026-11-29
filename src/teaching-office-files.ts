import { randomUUID } from "node:crypto";
import { lstat, link, mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { OfficeLayout } from "./teaching-office-workbook";
import { fillWordPlan, verifyWordPagination, type LinkedWordPlan } from "./teaching-office-word";
import { requireExportDestination } from "./business-export-files";
import { planId, planObject } from "./study-plans";
import { officeDigest, officeEdits } from "./teaching-office";
import { OfficeArchive } from "./teaching-office-archive";
import { officeTitles } from "./teaching-office-model";
import { officeWorkbook,teamWorkbook } from "./teaching-office-workbook";
import type { OfficeDocumentRecord, OfficeEdit, OfficeGenerated, OfficeItem, OfficePreview } from "./teaching-office-model";
import { WorkspaceFault } from "./workspace-fault";

const conflict=(message:string):never=>{throw new WorkspaceFault("conflict",message);};
const stem=(value:string)=>value.replace(/[<>:"/\\|?*\x00-\x1f]/gu,"").trim().slice(0,35)||"学生";

export async function publishOfficeFile(folder:string,leaf:string,data:Buffer){
 if(!/^[^<>:"/\\|?*\x00-\x1f]+\.(?:xlsx|xls|docx)$/u.test(leaf))conflict("教学文档文件名无效。");
 const checked=await realpath(folder);
 if(checked.toLowerCase()!==folder.toLowerCase()||!(await lstat(folder)).isDirectory())conflict("无法核对教学文档目录。");
 const temp=join(folder,".pending-"+randomUUID());
 const published=join(folder,leaf);
 try{
  const file=await open(temp,"wx");
  try{await file.writeFile(data);await file.sync();}
  finally{await file.close();}
  if((await realpath(folder)).toLowerCase()!==checked.toLowerCase())conflict("保存目录已变化。");
  await link(temp,published);
  return published;
 }finally{await unlink(temp).catch(()=>undefined);}
}

type Confirmation={record:OfficeDocumentRecord;signature:string;version:number;output?:string};
type OfficeSession={
 preview:OfficePreview;layout?:OfficeLayout;template?:Buffer;wordPlans?:ReadonlyMap<string,LinkedWordPlan>;parent?:string;folder?:string;
 directories:Map<string,string>;confirmed:Map<string,Confirmation>;
};

function editSignature(preview:OfficePreview,items:OfficeItem[],edits:Map<string,OfficeEdit>){
 if(preview.kind==="plan")return "plan";
 return JSON.stringify(items.map(item=>{
  const manual=edits.get(item.id);
  return [manual?.evaluation??item.evaluations,manual?.issues??item.issues,manual?.next??item.next,
   manual?.feedback??item.feedback??"",[...(manual?.metrics??[])].sort((a,b)=>(a.factId+"/"+a.metric).localeCompare(b.factId+"/"+b.metric))];
 }));
}

export class OfficeFiles{
 private current?:OfficeSession;
 constructor(private readonly archive:OfficeArchive){}
 set(preview:OfficePreview, layout?:OfficeLayout,template?:Buffer,wordPlans?:ReadonlyMap<string,LinkedWordPlan>){
  this.current={preview,layout,template,wordPlans,directories:new Map(),confirmed:new Map()};
 }
 private get(token:unknown){
  const current=this.current;
  if(planId(token)!==current?.preview.token||!current)return conflict("教学文档预览已变化，请重新预览。");
  return current;
 }
 needsDestination(raw:unknown){
  const request=planObject(raw),draft=this.get(request.token);
  return !draft.folder||request.selectDestination===true;
 }
 async generate(raw:unknown,parent:string|undefined,forbidden:readonly string[]):Promise<OfficeGenerated[]>{
  const r=planObject(raw),draft=this.get(r.token),edits=officeEdits(draft.preview,r.edits);
  const weekly=draft.preview.kind==="weekly";
  const word=draft.preview.kind==="plan";
  const groups=weekly?(draft.preview.items.length?[draft.preview.items]:[]):draft.preview.items.map(item=>[item]);
  const amendments=r.newVersions===undefined?{}:planObject(r.newVersions);
  if(Object.keys(amendments).length>groups.length||Object.keys(amendments).some(id=>!draft.confirmed.has(id)))
   return conflict("修改请求不属于已确认版本。");
  const requests=groups.map((items,index)=>{
   const item=items[0],previous=draft.confirmed.get(item.id),signature=editSignature(draft.preview,items,edits);
   if(previous&&previous.signature!==signature&&amendments[item.id]!==previous.record.id)
    return conflict("人工校对与已确认版本有差异。请先选择修改并创建新版本。");
   return {items,item,previous,signature,index};
  });

  if(parent){
   requireExportDestination(parent,forbidden);
   const key=parent.toLowerCase();
   let folder=draft.directories.get(key);
   if(!folder){
    folder=join(parent,"sw-teaching-"+draft.preview.token);
    await mkdir(folder);
    draft.directories.set(key,folder);
   }
   draft.parent=parent;draft.folder=folder;
  }
  if(!draft.folder||!draft.parent)return conflict("请选择本机文件夹。");
  requireExportDestination(draft.parent,forbidden);
  const rows:OfficeGenerated[]=[...draft.preview.skipped];
  const result=(confirmation:Confirmation,id:string,alias:string):OfficeGenerated=>({
   id,alias,path:confirmation.output,archiveId:confirmation.record.id,
   sha256:confirmation.record.sha256,bytes:confirmation.record.bytes,
   ...(confirmation.output?{}:{message:"已确认归档，外部输出待重试。"}),
  });

  for(const {items,item,previous,signature,index} of requests){
   const alias=weekly?items.length+" 名学生 · 周复盘":item.alias;
   let confirmation=previous;
   if(!previous||previous.signature!==signature){
    try{
     const at=new Date().toISOString(),version=(previous?.version??0)+1;
     const base=weekly?"学生周复盘-"+item.range.from:(index+1)+"-"+stem(item.alias)+"-"+item.range.from+"-"+officeTitles[draft.preview.kind];
     const source=word?draft.wordPlans?.get(item.id):undefined;
     if(word&&(!source||!item.selectedPlan))throw new WorkspaceFault("invalid","请选择绑定了原件的计划版本并重新预览。");
     const format=source?"docx":draft.layout!.format;
     const name=base+(version>1?"-v"+version:"")+"."+format;
     const bytes=source?await fillWordPlan(source,item.selectedPlan!.fields):weekly
      ?await teamWorkbook(draft.layout!,items,edits):await officeWorkbook(draft.preview.kind,draft.layout!,item,edits.get(item.id),at);
     if(source)await verifyWordPagination(source.bytes,bytes);
     const record=await this.archive.save({kind:draft.preview.kind,range:item.range,templateSha256:source?.sha256??draft.preview.templateSha256,
      templateVersion:"机构原件定点填写",format,
      sources:items.map(row=>({studentId:row.id,digest:row.digest,reviewRevision:row.reviewRevision,planId:row.selectedPlanId,
       planRevision:row.selectedPlan?.revision})),manual:items.flatMap(row=>edits.has(row.id)?[edits.get(row.id)!]:[]),
      createdAt:at,status:"generated",previousId:previous?.record.id,displayName:name},bytes,draft.template);
     confirmation={record,signature,version};
     draft.confirmed.set(item.id,confirmation);
    }catch(error){
     rows.push({...(previous?result(previous,item.id,alias):{}),id:item.id,alias,
      versionFailed:Boolean(previous),message:(error instanceof WorkspaceFault?error.message:"生成失败，请检查本机目录、可用空间或模板后重试。")+(previous?" 原归档已保留。":"")});
     continue;
    }
   }
   if(!confirmation!.output){
    try{
     const {data}=await this.archive.document(confirmation!.record.id);
     confirmation!.output=await publishOfficeFile(draft.folder,confirmation!.record.displayName,data);
    }catch{ /* The committed archive remains the retry source. */ }
   }
   rows.push(result(confirmation!,item.id,alias));
  }
  return rows;
 }
 async file(token:unknown,value:unknown){
  const entry=this.get(token).confirmed.get(planId(value));
  if(!entry?.output)return conflict("无法定位此预览生成的文件。");
  if((await lstat(entry.output)).size!==entry.record.bytes||(await realpath(entry.output)).toLowerCase()!==entry.output.toLowerCase()||
   officeDigest(await readFile(entry.output))!==entry.record.sha256)return conflict("输出与生成时的文件摘要不符，请查看本机归档。");
  return entry.output;
 }
}
