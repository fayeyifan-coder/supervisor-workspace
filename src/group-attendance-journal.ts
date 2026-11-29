import { createHash } from "node:crypto";
import { lstatSync,readFileSync,unlinkSync,writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GroupCommand } from "./group-attendance";
import { WorkspaceFault } from "./workspace-fault";

export type GroupPending={kind:"empty"}|{kind:"damaged"}|{kind:"pending";commands:GroupCommand[]};
const limit=32*1024;
const digest=(value:string)=>createHash("sha256").update(value).digest("hex")+"\n";
function read(file:string,max:number){
 const info=lstatSync(file,{throwIfNoEntry:false});
 if(!info)return;
 if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>max)throw Error("invalid attendance journal");
 return readFileSync(file,"utf8");
}
export class GroupAttendanceJournal {
 private readonly guard:string;
 private readonly payload:string;
 constructor(profile:string){
  this.guard=join(profile,"group-attendance-request.guard");
  this.payload=join(profile,"group-attendance-request.json");
 }
 state():GroupPending{
  try {
   const guard=read(this.guard,65),payload=read(this.payload,limit);
   if(guard===undefined&&payload===undefined)return {kind:"empty"};
   if(payload===undefined||guard!==digest(payload))return {kind:"damaged"};
   const commands=JSON.parse(payload);
   return Array.isArray(commands)&&commands.length>0&&commands.length<=100?{kind:"pending",commands}:{kind:"damaged"};
  }catch{return {kind:"damaged"};}
 }
 begin(commands:GroupCommand[]){
  const payload=JSON.stringify(commands);
  if(Buffer.byteLength(payload)>limit)throw new WorkspaceFault("invalid","请求过多，请缩小本次登记范围。");
  const prior=this.state();
  if(prior.kind==="pending"&&JSON.stringify(prior.commands)===payload)return;
  if(prior.kind!=="empty")throw new WorkspaceFault("recovery","日期到课仍有待核对请求，请用原请求重试。");
  writeFileSync(this.guard,digest(payload),{flag:"wx",flush:true});
  writeFileSync(this.payload,payload,{flag:"wx",flush:true});
 }
 finish(){
  unlinkSync(this.payload);
  unlinkSync(this.guard);
 }
 requireSettled(){
  if(this.state().kind!=="empty")throw new WorkspaceFault("recovery","请先核对日期到课的保存结果。");
 }
}
