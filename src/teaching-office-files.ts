import { randomUUID } from "node:crypto";
import { lstat, link, mkdir, open, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Worksheet } from "exceljs";
import { requireExportDestination } from "./business-export-files";
import { planId, planObject } from "./study-plans";
import { officeDigest, officeEdits } from "./teaching-office";
import { officeTitles } from "./teaching-office-model";
import { executionPlanDocx } from "./teaching-office-word";
import { officeWorkbook,teamWorkbook } from "./teaching-office-workbook";
import type { OfficeGenerated, OfficePreview } from "./teaching-office-model";
import { WorkspaceFault } from "./workspace-fault";

const conflict=(message:string):never=>{throw new WorkspaceFault("conflict",message);};
const stem=(value:string)=>value.replace(/[<>:"/\\|?*\x00-\x1f]/gu,"").trim().slice(0,35)||"学生";

export async function publishOfficeFile(folder:string,leaf:string,data:Buffer){
 if(!/^[^<>:"/\\|?*\x00-\x1f]+\.(?:xlsx|docx)$/u.test(leaf))conflict("教学文档文件名无效。");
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
type OfficeSession={preview:OfficePreview;layout?:Worksheet;parent?:string;folder?:string;made:Map<string,OfficeGenerated>};
export class OfficeFiles{
 private current?:OfficeSession;
 set(preview:OfficePreview, layout?:Worksheet){
  this.current={preview,layout,made:new Map()};
 }
 private get(token:unknown){
  const current=this.current;
  if(planId(token)!==current?.preview.token||!current)return conflict("教学文档预览已变化，请重新预览。");
  return current;
 }
 needsDestination(raw:unknown){
  return !this.get(planObject(raw).token).folder;
 }
 async generate(raw:unknown,parent:string|undefined,forbidden:readonly string[]):Promise<OfficeGenerated[]>{
  const r=planObject(raw), draft=this.get(r.token),edits=officeEdits(draft.preview,r.edits);
  if(!draft.folder){
   if(!parent)return conflict("请选择本机文件夹。");
   requireExportDestination(parent,forbidden);
   const path=join(parent,"sw-teaching-"+draft.preview.token);
   await mkdir(path);
   draft.parent=parent;draft.folder=path;
  }
  requireExportDestination(draft.parent!,forbidden);
  const rows:OfficeGenerated[]=[...draft.preview.skipped];
  if(draft.preview.kind==="weekly"&&draft.preview.items.length){
   const item=draft.preview.items[0],prior=draft.made.get(item.id);
   if(prior)return [...rows,prior];
   try{
    const bytes=await teamWorkbook(draft.layout!,draft.preview.items,edits);
    const path=await publishOfficeFile(draft.folder,"学生周复盘-"+item.range.from+".xlsx",bytes);
    const result={id:item.id,alias:draft.preview.items.length+" 名学生 · 周复盘",path,sha256:officeDigest(bytes),bytes:bytes.length};
    draft.made.set(item.id,result);return [...rows,result];
   }catch{return [...rows,{id:item.id,alias:"多学生周复盘",message:"汇总文件生成失败，请检查目录后重试。"}];}
  }
  for(const [index,item] of draft.preview.items.entries()){
   const previous=draft.made.get(item.id);
   if(previous){rows.push(previous);continue;}
   try{
    const at=new Date().toISOString(),plan=draft.preview.kind==="plan";
    if(plan&&!item.selectedPlan){rows.push({id:item.id,alias:item.alias,message:"请选择执行版本并重新预览。"});continue;}
    const bytes=plan?await executionPlanDocx(item,at):await officeWorkbook(draft.preview.kind,draft.layout!,item,edits.get(item.id),at);
    const path=await publishOfficeFile(draft.folder,(index+1)+"-"+stem(item.alias)+"-"+item.range.from+"-"+officeTitles[draft.preview.kind]+(plan?".docx":".xlsx"),bytes);
    const result={id:item.id,alias:item.alias,path,sha256:officeDigest(bytes),bytes:bytes.length};
    draft.made.set(item.id,result);rows.push(result);
   }catch{
    rows.push({id:item.id,alias:item.alias,message:"生成失败。请检查本机目录、可用空间或模板后重试。已有文件保留。"});
   }
  }
  return rows;
 }
 file(token:unknown,value:unknown){
  const entry=this.get(token).made.get(planId(value));
  if(!entry?.path)return conflict("无法定位此预览生成的文件。");
  return entry.path;
 }
}
