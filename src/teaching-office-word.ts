import { execFile } from "node:child_process";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseStudyPlan, studyPlanWordSlots, type WordTextSlot } from "./study-plan-docx";
import type { PlanDraft } from "./study-plan-model";
import { WorkspaceFault } from "./workspace-fault";

const fail=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const xmlText=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const letterUnits=(s:string)=>Array.from(s).reduce((sum,c)=>sum+(c.codePointAt(0)!>255?2:1),0);

export interface LinkedWordPlan {bytes:Buffer;initial:PlanDraft;sha256:string}

export async function fillWordPlan(source:LinkedWordPlan, current:PlanDraft):Promise<Buffer>{
 const {bytes,initial}=source, parsed=parseStudyPlan(bytes).fields;
 const {xml,cells,slots}=studyPlanWordSlots(bytes), byRef=new Map(cells.map(cell=>[cell.ref,cell.text]));
 const edits=new Map<string,string>();
 function put(ref:string,value:string){
  if(edits.has(ref)&&edits.get(ref)!==value)fail("同一原件位置对应了两个不同字段，请核对。");
  if(byRef.get(ref)!==value)edits.set(ref,value);
 }
 for(const field of ["title","term","subjects","habits","notes"] as const){
  if(JSON.stringify(initial[field])!==JSON.stringify(current[field]))fail("有改动涉及原件的固定栏目或无已确认槽位，请在 Word 中核对。");
 }
 for(const [field,name,pattern] of [["learner","学生姓名",/^(?:学生)?姓名$/u],["grade","年级",/^(?:就读|学生)?年级$/u]] as const){
  if(current[field]===parsed[field])continue;
  const old=parsed[field];
  if(!old||!current[field].trim())fail("原件无法确认"+name+"位置。");
  let matches=0;
  for(const [index,cell] of cells.entries()){
   if(cell.ref.startsWith("p")){
    const label=/^([^：:\n]{1,12})([：:]\s*)([\s\S]+)$/.exec(cell.text);
    if(label&&pattern.test(label[1].trim())&&label[3].trim()===old){
     put(cell.ref,label[1]+label[2]+current[field]);matches++;
    }
   }else if(cell.ref.startsWith("t1:")&&pattern.test(cell.text.trim())){
    const value=cells[index+1];
    if(value?.ref.split(":c")[0]===cell.ref.split(":c")[0]&&value.text.trim()===old){put(value.ref,current[field]);matches++;}
   }
  }
  if(!matches)fail("找不到可确认的"+name+"原件字段。");
 }
 for(const [field,name] of [["goals","学习目标"],["context","学习情况"]] as const){
  if(current[field]===parsed[field])continue;
  const old=parsed[field].trim();
  const label=field==="goals"?/目标|预期效果/u:/学情|学习现状|学习情况|规划依据|学科现状|性格|目前成绩/u;
  const targets=old?cells.flatMap(cell=>{
   if(cell.ref.startsWith("t3:"))return [];
   if(cell.text.trim()===old)return [{ref:cell.ref,value:current[field]}];
   const inline=cell.ref.startsWith("p")?/^([^：:\n]{1,25}[：:]\s*)([\s\S]*?)(\s*)$/u.exec(cell.text):null;
   if(inline&&label.test(inline[1])&&inline[2].trim()===old)
    return [{ref:cell.ref,value:inline[1]+current[field]+inline[3]}];
   return [];
  }):[];
  if(targets.length!==1)fail("原件中的"+name+"需要人工确认填写位置。");
  put(targets[0].ref,targets[0].value);
 }
 const initialEntries=new Map(initial.entries.map(entry=>[entry.id,entry]));
 if(current.entries.length!==initial.entries.length)fail("计划增删超出原件已有槽位，请人工核对。");
 for(const entry of current.entries){
  const previous=initialEntries.get(entry.id);
  if(!previous||previous.kind!==entry.kind||previous.month!==entry.month||previous.week!==entry.week||
    previous.subject!==entry.subject||JSON.stringify(previous.sources)!==JSON.stringify(entry.sources))
   return fail("计划所属章节或原件位置发生变化，请人工核对。");
  const linked=parsed.entries.filter(value=>JSON.stringify(value.sources)===JSON.stringify(previous.sources));
  if(linked.length!==1){
   if(previous.content!==entry.content||previous.estimated!==entry.estimated)
    fail("计划内容未唯一对应原件槽位，请人工核对。");
   continue;
  }
  const original=linked[0];
  for(const [field,ref] of [["content",original.sources.at(original.estimated?-2:-1)],["estimated",original.estimated?original.sources.at(-1):undefined]] as const){
   if(entry[field]===original[field])continue;
   if(!ref||!/^t3:r\d+:c[2-9]\d?$/u.test(ref)||byRef.get(ref)?.trim()!==original[field].trim())
     return fail("有计划内容超出原件的可填槽位。");
   put(ref,entry[field]);
  }
 }
 if(!edits.size)return Buffer.from(bytes);
 const ranges:{start:number;end:number;replacement:string}[]=[];
 function addRunChanges(runs:WordTextSlot[],value:string){
  const from=runs.map(part=>part.text).join("");
  if(letterUnits(value)>letterUnits(from)||/[\u0000-\u001f]/u.test(value))
   fail("Word 字段超出原件段落容量，请精简内容。");
  const chars=Array.from(value);
  for(const [index,run] of runs.entries()){
   let remaining=letterUnits(run.text),length=0;
   while(length<chars.length&&letterUnits(chars[length])<=remaining){remaining-=letterUnits(chars[length]);length++;}
   const replacement=chars.splice(0,length).join("");
   if(index===runs.length-1&&chars.length)fail("Word 字段无法放入现有文字格式，请精简内容。");
   ranges.push({start:run.start,end:run.end,replacement:xmlText(replacement)});
  }
 }
 for(const [ref,value] of edits){
  const original=byRef.get(ref)??"",oldParts=original.split(/([\n\t])/u),newParts=value.split(/([\n\t])/u);
  if(oldParts.length!==newParts.length||oldParts.some((part,index)=>index%2===1&&part!==newParts[index]))
   fail("Word 字段含原有换行或制表符，请保持这些位置后重试。");
  let start=0;
  for(const [index,part] of oldParts.entries()){
   const end=start+part.length;
   if(index%2===0&&part!==newParts[index]){
    const runs=(slots.get(ref)??[]).filter(slot=>slot.offset>=start&&slot.offset+slot.text.length<=end&&slot.text);
    if(!runs.length||runs.map(run=>run.text).join("")!==part)
     fail("Word 字段含无法定点填写的格式，请核对原件。");
    addRunChanges(runs,newParts[index]);
   }
   start=end;
  }
 }
 let document=xml;
 for(const range of ranges.sort((a,b)=>b.start-a.start))
  document=document.slice(0,range.start)+range.replacement+document.slice(range.end);
 const ZIP=require("./jszip.runtime.js") as typeof import("jszip"), zip=await new ZIP().loadAsync(bytes);
 for(const item of Object.values(zip.files)){
  if(/(?:embeddings|activeX|vbaProject|altChunk)/iu.test(item.name))fail("机构 Word 原件含未核验的活动内容。");
  if(!item.dir&&item.name.endsWith(".rels")&&/TargetMode\s*=\s*["']External/iu.test(await item.async("string")))
   fail("机构 Word 原件含外部引用，请先用本机 Word 核对。");
 }
 zip.file("word/document.xml",document);
 const result=await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
 const check=studyPlanWordSlots(result);
 for(const [ref,value] of edits)if(check.cells.find(cell=>cell.ref===ref)?.text!==value)
  fail("Word 填写内容回读不一致，原件已保留。");
 return result;
}

const wordExecution=promisify(execFile);
export async function verifyWordPagination(original:Buffer,filled:Buffer){
 if(original.equals(filled))return;
 if(process.platform!=="win32")fail("请使用本机 Windows Word 核对正式分页。");
 const root=await mkdtemp(join(tmpdir(),"sw-word-print-")),names=["original.docx","filled.docx"];
 const script=String.raw`$ErrorActionPreference='Stop'
$word=New-Object -ComObject Word.Application
$discard=0
try{
 $word.DisplayAlerts=0;$word.AutomationSecurity=3;$word.Options.UpdateLinksAtOpen=$false
 $layouts=foreach($name in @('original.docx','filled.docx')){
  $doc=$word.Documents.Open((Join-Path $env:SW_WORD_PRINT_ROOT $name),$false,$true,$false)
  try{
   $doc.Repaginate()
   $pages=$doc.ComputeStatistics(2)
   $starts=foreach($page in 1..$pages){
    $begin=$doc.GoTo(1,1,$page).Start
    if($begin -eq 0){0}else{$doc.Range(0,$begin).Paragraphs.Count}
   }
   [string]$pages+';'+($starts -join ',')
  }finally{$doc.Close([ref]$discard)}
 }
 if($layouts[0] -cne $layouts[1]){throw 'Pagination changed'}
}finally{$word.Quit([ref]$discard);[void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)}`;
 try{
  await Promise.all(names.map((name,i)=>writeFile(join(root,name),i?filled:original,{flag:"wx"})));
  const host=join(process.env.SystemRoot??"C:\\Windows","System32","WindowsPowerShell","v1.0","powershell.exe");
  await wordExecution(host,["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(script,"utf16le").toString("base64")],
   {timeout:90000,windowsHide:true,maxBuffer:64*1024,env:{...process.env,SW_WORD_PRINT_ROOT:root}});
 }catch{fail("无法确认 Word 填写前后的分页一致。请核对本机 Word 或精简内容。");}
 finally{for(const name of names)await unlink(join(root,name)).catch(()=>undefined);await rmdir(root).catch(()=>undefined);}
}
