import { createHash,randomUUID } from "node:crypto";
import { lstatSync,readFileSync,renameSync,unlinkSync,writeFileSync } from "node:fs";
import { dirname,join } from "node:path";
import type { GroupCommand } from "./group-attendance";
import { WorkspaceFault } from "./workspace-fault";

export type GroupReceiptStatus="committed"|"uncommitted"|"unknown";
export type GroupPending={kind:"empty"}|{kind:"unpublished"}|{kind:"damaged";canVerifyOriginal?:true}|
 {kind:"pending";commands:GroupCommand[];receipts?:GroupReceiptStatus[]};
const limit=32*1024;
const envelopeLimit=2*limit+128;
const digest=(value:string)=>createHash("sha256").update(value).digest("hex")+"\n";
const validDigest=/^[0-9a-f]{64}\n$/;
function read(file:string,max:number){
 const info=lstatSync(file,{throwIfNoEntry:false});
 if(!info)return;
 if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>max)throw Error("invalid attendance journal");
 return readFileSync(file,"utf8");
}
function commandsFrom(payload:string){
 const value:unknown=JSON.parse(payload);
 if(!Array.isArray(value)||!value.length||value.length>100)throw Error("invalid attendance journal batch");
 const keys=new Set<string>();
 for(const command of value){
  const id=command?.requestId;
  if(!command||typeof command!=="object"||Array.isArray(command)||typeof id!=="string"||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)||keys.has(id))
    throw Error("invalid attendance journal identity");
  keys.add(id);
 }
 return value as GroupCommand[];
}
function blocked(message:string):never{throw new WorkspaceFault("recovery",message);}

export class GroupAttendanceJournal {
 private readonly guard:string;
 private readonly payload:string;
 private readonly current:string;
 private readonly staged:string;

 constructor(profile:string){
  this.guard=join(profile,"group-attendance-request.guard");
  this.payload=join(profile,"group-attendance-request.json");
  this.current=join(profile,"group-attendance-batch-v2.json");
  this.staged=join(profile,"group-attendance-batch-v2.stage");
 }

 state():GroupPending{
  try{
   const staged=read(this.staged,envelopeLimit),current=read(this.current,envelopeLimit);
   const legacyGuard=read(this.guard,65), legacyPayload=read(this.payload,limit);
   if(current!==undefined){
    const value=JSON.parse(current) as {payload?:unknown;sha256?:unknown};
    if(staged!==undefined||typeof value.payload!=="string"||Buffer.byteLength(value.payload)>limit||
       value.sha256!==digest(value.payload)||(legacyGuard!==undefined&&legacyGuard!==value.sha256)||
       (legacyGuard===undefined&&legacyPayload!==undefined))return {kind:"damaged"};
    return {kind:"pending",commands:commandsFrom(value.payload)};
   }
   if(staged!==undefined)return {kind:"unpublished"};
   if(legacyGuard===undefined&&legacyPayload===undefined)return {kind:"empty"};
   if(legacyGuard===undefined||!validDigest.test(legacyGuard))return {kind:"damaged"};
   if(legacyPayload===undefined||legacyGuard!==digest(legacyPayload))return {kind:"damaged",canVerifyOriginal:true};
   return {kind:"pending",commands:commandsFrom(legacyPayload)};
  }catch{return {kind:"damaged"};}
 }

 begin(commands:GroupCommand[]){
  const payload=JSON.stringify(commands);
  if(Buffer.byteLength(payload)>limit)throw new WorkspaceFault("invalid","请求过多，请缩小本次登记范围。");
  try{commandsFrom(payload);}catch{throw new WorkspaceFault("invalid","日期到课请求身份缺失或重复。");}
  const prior=this.state();
  if(prior.kind==="pending"&&JSON.stringify(prior.commands)===payload){
   if(read(this.current,envelopeLimit)===undefined)this.publish(payload);
   return;
  }
  if(prior.kind==="damaged"&&prior.canVerifyOriginal&&read(this.guard,65)===digest(payload)){
   this.publish(payload);
   return;
  }
  if(prior.kind!=="empty")blocked("日期到课仍有待核对请求，请使用经核验的原请求恢复。");
  this.publish(payload);
 }

 recoverUnpublished(){
  if(this.state().kind!=="unpublished")blocked("未找到可保全的未发布草稿。");
  // A staged file authorizes no business writes. Preserve it rather than removing evidence.
  this.preserve(this.staged,"unpublished");
 }

 recoverOriginal(file:string){
  const state=this.state();
  if(state.kind!=="damaged"||!state.canVerifyOriginal)blocked("此状态无法用原请求核验。请保留档案。");
  const original=read(file,limit);
  if(original===undefined||read(this.guard,65)!==digest(original))blocked("所选原请求与保护摘要不一致。");
  commandsFrom(original);
  this.publish(original);
 }

 finish(receipt:(command:GroupCommand)=>GroupReceiptStatus, rejected:ReadonlySet<number>=new Set()){
  const pending=this.state();
  if(pending.kind!=="pending"||read(this.current,envelopeLimit)===undefined)return blocked("待核对记录未完整发布。");
  for(const [index,command] of pending.commands.entries()){
   const status=receipt(command);
   if(status!=="committed"&&(status!=="uncommitted"||!rejected.has(index)))blocked("日期到课请求仍有未确认结果。");
  }
  // Keep the single authority present through any legacy cleanup interruption.
  this.preserve(this.payload,"legacy-body");
  this.preserve(this.guard,"legacy-guard");
  unlinkSync(this.current);
 }

 requireSettled(){
  if(this.state().kind!=="empty")blocked("请先核对日期到课的保存结果。");
 }

 private publish(payload:string){
  // No business request is allowed to run before this same-directory rename succeeds.
  writeFileSync(this.staged,JSON.stringify({payload,sha256:digest(payload)}),{flag:"wx",flush:true});
  renameSync(this.staged,this.current);
 }

 private preserve(file:string,kind:string){
  if(lstatSync(file,{throwIfNoEntry:false})){
   renameSync(file,join(dirname(file),"group-attendance-evidence-"+kind+"-"+randomUUID()+".json"));
  }
 }
}
