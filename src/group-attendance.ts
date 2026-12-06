import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Student } from "./contracts";
import { fixedGroups, groupDate, validGroupSlot, type FixedGroup } from "./attendance-group-schema";
import { attendanceHalfDays, occupiedMilliseconds, mondayOf, shanghaiMinute, shanghaiParts, shiftDate, weekday } from "./schedule-calendar";
import { WorkspaceFault } from "./workspace-fault";
import type { GroupReceiptStatus } from "./group-attendance-journal";
import { clockAvailable, readClockVisits } from "./attendance-clock";
import type { AttendanceKind, ClockBackfill } from "./course-hours-model";

export type GroupSlot = "day" | "am" | "pm";
export type GroupStatus = "pending" | "attended" | "leave" | "absent";
type PlanState = "expected" | "withdrawn" | "unplanned";
export type GroupRoster = Record<FixedGroup,string[]>;
export interface GroupVisit {
  id:string; studentId:string; date:string; slot:GroupSlot; origin:string; planState:PlanState; status:GroupStatus;
  studySeconds:number|null; checkInAt:number|null; checkOutAt:number|null; note:string; revision:number;
}
export interface GroupConflict {
  studentId:string; date:string; phase:"plan"|"actual"; preciseId:string; visitId:string; slot:GroupSlot;
  preciseRevision:number; visitRevision:number;
  startAt:number; endAt:number|null; studySeconds:number|null; choice?:"same"|"different";
}
export interface GroupFacts {
  visits:{id:string;studentId:string;date:string;slot:GroupSlot;source:"precise"|"group";checkIn:number|null;checkOut:number|null;studySeconds:number|null;revision:number;
    attendanceKind?:AttendanceKind; relatedGroups?:string[]; backfill?:ClockBackfill}[];
  conflicts:GroupConflict[];
  timedConflicts?:{studentId:string;date:string;clockId:string;preciseId:string}[];
  statusConflicts?:{studentId:string;date:string;slot:GroupSlot;groupId:string;status:"leave"|"absent";visitIds:string[]}[];
  timedVisits?:number; halfDayVisits?:number; onsiteMs?:number|null;
  students:number;days:number;count:number;known:number;missing:number;studySeconds:number|null;leave:number;absent:number;
}
export interface GroupView {
  week:string; enabled:boolean; templateRevision:number; templateWeek:string; roster:GroupRoster;
  visits:GroupVisit[]; conflicts:GroupConflict[];
  restoreTargets:Record<string,{id:string;revision:number;date:string;slot:GroupSlot}|null>;
}
type RequestBase={requestId:string};
export type GroupCommand = RequestBase & (
  {kind:"template"; expectedRevision:number; effectiveWeek:string; roster:GroupRoster} |
  {kind:"enable";week:string} |
  {kind:"plan";studentId:string;date:string;slot:GroupSlot;expectedRevision:number;expectedTemplateRevision?:number;include:boolean;note:string} |
  {kind:"detach";studentId:string;expectedRevision:number} |
  {kind:"visit";studentId:string;date:string;slot:GroupSlot;expectedRevision:number;status?:GroupStatus;
    studySeconds?:number|null;checkInAt?:number|null;checkOutAt?:number|null;note?:string;add?:boolean;expectedTemplateRevision?:number} |
  {kind:"transfer";visitId:string;expectedRevision:number;date:string;slot:GroupSlot;note?:string;correctActual?:boolean} |
  {kind:"reconcile";studentId:string;date:string;phase:"plan"|"actual";preciseId:string;visitId:string;
    expectedPreciseRevision:number;expectedVisitRevision:number;choice:"same"|"different"} |
  {kind:"reopen";visitId:string;expectedRevision:number;undoTarget?:{id:string;revision:number}}
);
export type GroupResult={revision?:number;visit?:GroupVisit;target?:GroupVisit;count?:number};
export const blankRoster=():GroupRoster=>Object.fromEntries(fixedGroups.map(key=>[key,[]])) as unknown as GroupRoster;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const invalid=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const conflict=(message:string):never=>{throw new WorkspaceFault("conflict",message);};
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const record=(x:unknown):Record<string,unknown>=>x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:invalid("日期到课请求无效。");
const id=(x:unknown)=>typeof x==="string"&&uuid.test(x)?x:invalid("日期到课身份无效。");
const date=(x:unknown)=>groupDate(x)?x:invalid("请输入有效机构日期。");
const week=(x:unknown)=>{const day=date(x);return mondayOf(day)===day?day:invalid("请选择机构周一。");};
const revision=(x:unknown)=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0?x:invalid("到课版本无效。");
const note=(x:unknown)=>typeof x==="string"&&x.length<=1000&&!x.includes("\0")?x:invalid("备注最多 1000 字。");
const statuses:GroupStatus[]=["pending","attended","leave","absent"];
function slotOn(on:string,x:unknown):GroupSlot {
  if(typeof x!=="string"||!validGroupSlot(on,x)) invalid("日期与到课分组不匹配。");
  return x as GroupSlot;
}
function dayGroup(on:string,slot:GroupSlot):FixedGroup|undefined {
  const day=weekday(on);
  if(day===0)return slot==="am"?"sun-am":"sun-pm";
  if(day===6)return slot==="am"?"sat-am":"sat-pm";
  return (["tue","wed","thu","fri"] as const)[day-2];
}
function stableVisit(student:string,on:string,slot:GroupSlot){
  const x=hash([student,on,slot]);
  return x.slice(0,8)+"-"+x.slice(8,12)+"-4"+x.slice(13,16)+"-8"+x.slice(17,20)+"-"+x.slice(20,32);
}
const columns="id,student_id AS studentId,visit_on AS date,slot,origin,plan_state AS planState,attendance_status AS status,actual_study_seconds AS studySeconds,check_in_at AS checkInAt,check_out_at AS checkOutAt,note,revision";
export function listGroupVisits(db:DatabaseSync,from:string,to:string):GroupVisit[]{
  return db.prepare("SELECT "+columns+" FROM attendance_group_visits WHERE visit_on BETWEEN ? AND ? ORDER BY visit_on,slot,student_id").all(from,to) as unknown as GroupVisit[];
}
type Exact={id:string;studentId:string;revision:number;startAt:number;endAt:number;checkIn:number|null;checkOut:number|null;status:string;clock?:true;backfill?:ClockBackfill};
function exactPlans(db:DatabaseSync,from:string,to:string,phase:"plan"|"actual"):Exact[]{
  const stamp=phase==="actual"?"check_in_at":"start_at";
  const visits=db.prepare(`SELECT id,student_id AS studentId,revision,start_at AS startAt,end_at AS endAt,check_in_at AS checkIn,check_out_at AS checkOut,status
    FROM attendance_plans WHERE ${stamp}>=? AND ${stamp}<? AND status NOT IN ('cancelled','absent')`)
    .all(shanghaiMinute(from,"00:00"),shanghaiMinute(shiftDate(to,1),"00:00")) as unknown as Exact[];
  if(phase==="actual")for(const item of readClockVisits(db,from,to))if(!item.cancelled)visits.push({
    id:item.id,studentId:item.studentId,revision:item.revision,startAt:item.inAt,endAt:item.outAt??item.inAt,
    checkIn:item.inAt,checkOut:item.outAt,status:"attended",clock:true,backfill:item.backfill,
  });
  return visits;
}
type Decision={preciseId:string;visitId:string;preciseRevision:number;visitRevision:number;choice:"same"|"different"};
function relevantSlot(timestamp:number,end:number|null,on:string,slot:GroupSlot){
  if(slot==="day")return true;
  const noon=shanghaiMinute(on,"12:00")!;
  return slot==="am"?timestamp<noon:(end===null?timestamp>=noon:end>noon);
}
function matchConflicts(db:DatabaseSync,groups:GroupVisit[],exact:Exact[],phase:"plan"|"actual",from:string,to:string):GroupConflict[]{
  const decisions=new Map<string,Decision>();
  const rows=db.prepare(`SELECT r.decision_json FROM attendance_reconciliation_versions r
    WHERE phase=? AND scope_on BETWEEN ? AND ? AND revision=(SELECT max(revision) FROM attendance_reconciliation_versions
      WHERE student_id=r.student_id AND scope_on=r.scope_on AND phase=r.phase)`).all(phase,from,to);
  for(const row of rows)for(const entry of JSON.parse(String(row.decision_json)).pairs as Decision[]) decisions.set(entry.preciseId+"/"+entry.visitId,entry);
  const result:GroupConflict[]=[];
  for(const p of exact){
    const start=phase==="actual"?p.checkIn!:p.startAt, end=phase==="actual"?p.checkOut:p.endAt;
    const on=shanghaiParts(start).date;
    for(const g of groups){
      if(g.studentId!==p.studentId||g.date!==on||
         (phase==="actual"?g.status!=="attended":g.planState!=="expected"||g.status==="leave")||
         !relevantSlot(start,end,on,g.slot))continue;
      if(phase==="actual"&&end!==null&&g.checkInAt!==null&&g.checkOutAt!==null&&
        Math.max(start,g.checkInAt)>=Math.min(end,g.checkOutAt))continue;
      const d=decisions.get(p.id+"/"+g.id);
      const choice=d&&d.preciseRevision===p.revision&&d.visitRevision===g.revision?d.choice:undefined;
      result.push({studentId:g.studentId,date:on,phase,preciseId:p.id,visitId:g.id,preciseRevision:p.revision,
        visitRevision:g.revision,slot:g.slot,startAt:start,endAt:end,studySeconds:g.studySeconds,choice});
    }
  }
  return result;
}
export function confirmedGroupFacts(db:DatabaseSync,from:string,to:string,studentId?:string):GroupFacts{
  const supportsClock=clockAvailable(db);
  const g=listGroupVisits(db,from,to).filter(v=>!studentId||v.studentId===studentId);
  const e=exactPlans(db,from,to,"actual").filter(v=>!studentId||v.studentId===studentId);
  const conflicts=matchConflicts(db,g,e,"actual",from,to);
  const pending=new Set(conflicts.filter(row=>!row.choice).flatMap(row=>[row.preciseId,row.visitId]));
  const timedConflicts:NonNullable<GroupFacts["timedConflicts"]>=[];
  for(const clock of e.filter(item=>item.clock)){
    const date=shanghaiParts(clock.checkIn!).date;
    for(const precise of e.filter(item=>!item.clock&&item.studentId===clock.studentId)){
      if(shanghaiParts(precise.checkIn!).date!==date)continue;
      if(Math.max(clock.checkIn!,precise.checkIn!)<Math.min(clock.checkOut??Infinity,precise.checkOut??Infinity)){
        pending.add(clock.id);pending.add(precise.id);
        timedConflicts.push({studentId:clock.studentId,date,clockId:clock.id,preciseId:precise.id});
      }
    }
  }
  const pairs=conflicts.filter(row=>row.choice==="same");
  let size=-1;
  while(size!==pending.size){
    size=pending.size;
    for(const pair of pairs)if(pending.has(pair.preciseId)||pending.has(pair.visitId)){
      pending.add(pair.preciseId);pending.add(pair.visitId);
    }
  }
  const byPrecise=new Map<string,string[]>();
  for(const pair of pairs)byPrecise.set(pair.preciseId,[...(byPrecise.get(pair.preciseId)??[]),pair.visitId]);
  const pairedGroup=new Set(pairs.map(p=>p.visitId));
  const usedStudy=new Set<string>();
  const visits:GroupFacts["visits"]=e.filter(p=>!pending.has(p.id)).map(p=>{
    const linked=byPrecise.get(p.id)??[];
    const groups=g.filter(v=>linked.includes(v.id));
    const group=groups[0];
    const study=groups.filter(v=>v.studySeconds!==null&&!usedStudy.has(v.id));
    study.forEach(v=>usedStudy.add(v.id));
    const on=shanghaiParts(p.checkIn!).date;
    return {id:p.id,studentId:p.studentId,date:on,slot:group?.slot??"day",source:group?"group":"precise",checkIn:p.checkIn,checkOut:p.checkOut,
      studySeconds:p.backfill?.studySeconds??(study.length?study.reduce((sum,v)=>sum+v.studySeconds!,0):null),revision:p.revision,
      ...(p.backfill?{backfill:p.backfill}:{}),
      ...(supportsClock?{attendanceKind:p.clock?"clock" as const:"precise" as const,relatedGroups:linked}:{})};
  });
  for(const v of g){
    if(v.status==="attended"&&!pending.has(v.id)&&!pairedGroup.has(v.id)){
      visits.push({id:v.id,studentId:v.studentId,date:v.date,slot:v.slot,source:"group",checkIn:v.checkInAt,checkOut:v.checkOutAt,
        studySeconds:v.studySeconds,revision:v.revision,...(supportsClock?{attendanceKind:"group" as const}:{})});
    }
  }
  const known=visits.filter(v=>v.studySeconds!==null);
  const statusConflicts:NonNullable<GroupFacts["statusConflicts"]>=[];
  for(const row of g){
    if(row.status!=="leave"&&row.status!=="absent")continue;
    const visitIds=e.filter(p=>p.studentId===row.studentId&&shanghaiParts(p.checkIn!).date===row.date&&
      (row.slot==="day"||attendanceHalfDays(row.date,"day",p.checkIn,p.checkOut).includes(row.slot))).map(p=>p.id);
    if(visitIds.length)
      statusConflicts.push({studentId:row.studentId,date:row.date,slot:row.slot,groupId:row.id,status:row.status,visitIds});
  }
  const contested=new Set(statusConflicts.map(row=>row.groupId));
  const halfDayVisits=new Set<string>();
  const days=new Map<string,{inAt:number|null;outAt:number|null}[]>();
  for(const v of visits){
    const key=v.studentId+"/"+v.date;
    for(const half of attendanceHalfDays(v.date,v.slot,v.checkIn,v.checkOut))halfDayVisits.add(key+"/"+half);
    const ranges=days.get(key)??[];
    ranges.push({inAt:v.checkIn,outAt:v.checkOut});days.set(key,ranges);
  }
  const elapsed=[...days.values()].map(occupiedMilliseconds).filter(n=>n!==null);
  return {visits,conflicts:conflicts.filter(row=>!row.choice),timedConflicts,statusConflicts,
    timedVisits:visits.filter(row=>row.checkIn!==null).length,halfDayVisits:halfDayVisits.size,
    onsiteMs:elapsed.length?elapsed.reduce((a,b)=>a+b,0):null,students:new Set(visits.map(v=>v.studentId)).size,
    days:new Set(visits.map(v=>v.studentId+"/"+v.date)).size,count:visits.length,known:known.length,missing:visits.length-known.length,
    studySeconds:known.length?known.reduce((n,v)=>n+v.studySeconds!,0):null,
    leave:g.filter(v=>v.status==="leave"&&!contested.has(v.id)).length,absent:g.filter(v=>v.status==="absent"&&!contested.has(v.id)).length};
}
export class GroupAttendance {
  constructor(private readonly db:DatabaseSync,private readonly students:()=>Student[],
    private readonly transact:<T>(operation:()=>T)=>T) {}

  view(raw:unknown):GroupView {
    const monday=week(raw), template=this.template();
    const groups=listGroupVisits(this.db,monday,shiftDate(monday,6));
    const conflicts=(["plan","actual"] as const).flatMap(phase=>
      matchConflicts(this.db,groups,exactPlans(this.db,monday,shiftDate(monday,6),phase),phase,monday,shiftDate(monday,6)));
    const enabled=Boolean(this.db.prepare("SELECT 1 FROM attendance_group_weeks WHERE week_start=?").get(monday));
    const restoreTargets:GroupView["restoreTargets"]={};
    for(const source of groups.filter(v=>v.planState==="withdrawn")){
      const event=this.db.prepare("SELECT event FROM attendance_group_visit_versions WHERE visit_id=? AND revision=?").get(source.id,source.revision);
      if(event?.event!=="transferred")continue;
      const target=this.restoreTarget(source);
      restoreTargets[source.id]=target?{id:target.id,revision:target.revision,date:target.date,slot:target.slot}:null;
    }
    return {week:monday,enabled,templateRevision:template.revision,templateWeek:template.effectiveWeek,roster:template.roster,
      visits:groups,conflicts,restoreTargets};
  }

  stats(from:unknown,to:unknown,studentId?:unknown):GroupFacts {
    const first=date(from),last=date(to);
    if(last<first||last>shiftDate(first,366)) invalid("请选择不超过 367 天的统计范围。");
    return confirmedGroupFacts(this.db,first,last,studentId===undefined?undefined:this.student(studentId).id);
  }

  printRoster(dates:string[]){
    const visits=listGroupVisits(this.db,dates[0],dates.at(-1)!)
      .filter(v=>dates.includes(v.date)&&v.planState==="expected"&&v.status!=="leave");
    const enabled=this.db.prepare("SELECT 1 FROM attendance_group_weeks WHERE week_start=?");
    const active=new Set(this.students().filter(s=>(s.lifecycleStatus??"active")==="active").map(s=>s.id));
    for(const on of dates){
      const monday=mondayOf(on);
      if(enabled.get(monday))continue;
      const template=this.template(monday);
      for(const slot of (weekday(on)===0||weekday(on)===6?["am","pm"]:["day"]) as GroupSlot[]){
        const key=dayGroup(on,slot);
        for(const student of (key?template.roster[key]:[]).filter(s=>active.has(s))){
          visits.push(this.initial(student,on,slot,"template","expected"));
        }
      }
    }
    return visits;
  }

  receiptStatus(command:unknown):GroupReceiptStatus {
    if(this.db.isTransaction)return "unknown";
    try{
      const change=record(command);
      const row=this.db.prepare("SELECT payload_sha256 FROM attendance_group_requests WHERE request_id=?").get(id(change.requestId));
      return !row?"uncommitted":row.payload_sha256===hash(change)?"committed":"unknown";
    }catch{return "unknown";}
  }

  apply(raw:unknown):GroupResult {
    const change=record(raw), request=id(change.requestId), digest=hash(change);
    return this.transact(()=>{
      const previous=this.db.prepare("SELECT payload_sha256,result_json FROM attendance_group_requests WHERE request_id=?").get(request);
      if(previous) {
        if(previous.payload_sha256!==digest) conflict("该请求已保存，内容与本次不同。");
        return JSON.parse(String(previous.result_json)) as GroupResult;
      }
      const now=Date.now();
      let result:GroupResult;
      switch(change.kind){
        case "template":result=this.saveTemplate(change,request,now);break;
        case "enable":result={count:this.enable(week(change.week),request,now)};break;
        case "plan":result={visit:this.planVisit(change,request,now)};break;
        case "detach":result={count:this.detach(change,request,now)};break;
        case "visit":result={visit:this.saveVisit(change,request,now)};break;
        case "transfer":result=this.transfer(change,request,now);break;
        case "reopen":result=this.reopen(change,request,now);break;
        case "reconcile":result=this.reconcile(change,request,now);break;
        default:return invalid("不支持该日期到课操作。");
      }
      this.db.prepare("INSERT INTO attendance_group_requests VALUES(?,?,?,?,?)").run(request,String(change.kind),digest,JSON.stringify(result),now);
      return result;
    });
  }

  private student(raw:unknown):Student{
    const key=id(raw);
    return this.students().find(s=>s.id===key)??invalid("找不到当前档案的学生。");
  }

  private template(asOf?:string){
    const row=asOf?this.db.prepare("SELECT * FROM attendance_group_templates WHERE effective_week<=? ORDER BY effective_week DESC,revision DESC LIMIT 1").get(asOf)
      :this.db.prepare("SELECT * FROM attendance_group_templates ORDER BY revision DESC LIMIT 1").get();
    return row?{revision:Number(row.revision),effectiveWeek:String(row.effective_week),roster:JSON.parse(String(row.roster_json)) as GroupRoster}
      :{revision:0,effectiveWeek:"",roster:blankRoster()};
  }

  private saveTemplate(input:Record<string,unknown>,request:string,now:number):GroupResult{
    const monday=week(input.effectiveWeek), past=this.template(), raw=record(input.roster);
    if(revision(input.expectedRevision)!==past.revision) conflict("固定名单已变化，请重新载入。");
    if(monday<mondayOf(shanghaiParts(now).date)||monday<past.effectiveWeek) invalid("生效周须为本周或之后，且不得早于已发布模板。");
    if(Object.keys(raw).length!==fixedGroups.length) invalid("固定名单须包含八个分组。");
    const active=new Set(this.students().filter(s=>(s.lifecycleStatus??"active")==="active").map(s=>s.id));
    const roster=blankRoster();
    for(const key of fixedGroups){
      const group=raw[key];
      if(!Array.isArray(group)) return invalid("固定分组名单无效。");
      const ids=[...new Set(group.map(id))];
      if(ids.some(key=>!active.has(key))) invalid("请核对名单中的学生是否仍在跟进。");
      roster[key]=ids;
    }
    const next=past.revision+1;
    this.db.prepare("INSERT INTO attendance_group_templates VALUES(?,?,?,?,?)").run(next,monday,JSON.stringify(roster),request,now);
    return {revision:next};
  }

  private enable(monday:string,request:string,now:number){
    if(this.db.prepare("SELECT 1 FROM attendance_group_weeks WHERE week_start=?").get(monday)) return 0;
    const template=this.template(monday);
    this.db.prepare("INSERT INTO attendance_group_weeks VALUES(?,?,?,?)").run(monday,template.revision||null,request,now);
    const active=new Set(this.students().filter(s=>(s.lifecycleStatus??"active")==="active").map(s=>s.id));
    let count=0;
    for(let offset=1;offset<=6;offset++){
      const on=shiftDate(monday,offset);
      for(const slot of (offset>=5?["am","pm"]:["day"]) as GroupSlot[]){
        const key=dayGroup(on,slot)!;
        for(const studentId of template.roster[key].filter(s=>active.has(s))){
          this.write(this.initial(studentId,on,slot,"template","expected"),request,"generated",null,now);
          count++;
        }
      }
    }
    return count;
  }

  private initial(studentId:string,on:string,slot:GroupSlot,origin:string,planState:PlanState):GroupVisit{
    return {id:stableVisit(studentId,on,slot),studentId,date:on,slot,origin,planState,status:"pending",
      studySeconds:null,checkInAt:null,checkOutAt:null,note:"",revision:0};
  }

  fixedMembership(studentId:string) {
    const start=shiftDate(mondayOf(shanghaiParts(Date.now()).date),7);
    const weeks=[start,...new Set(this.db.prepare("SELECT effective_week FROM attendance_group_templates WHERE effective_week>? ORDER BY effective_week")
      .all(start).map(row=>String(row.effective_week)))];
    return weeks.map(week=>({week,groups:fixedGroups.filter(key=>this.template(week).roster[key].includes(studentId))}))
      .filter(row=>row.groups.length);
  }

  private detach(input:Record<string,unknown>,request:string,now:number):number {
    const student=this.student(input.studentId),latest=this.template();
    if(revision(input.expectedRevision)!==latest.revision)conflict("固定名单已变化，请重新预览交接。");
    const changes=this.fixedMembership(student.id).map(({week})=>({week,roster:this.template(week).roster}));
    for(const [index,{week,roster}] of changes.entries()){
      for(const key of fixedGroups)roster[key]=roster[key].filter(id=>id!==student.id);
      const receipt=index?stableVisit(request,week,"day"):request;
      if(index)this.db.prepare("INSERT INTO attendance_group_requests VALUES(?,?,?,?,?)")
        .run(receipt,"detach",hash([request,week]),JSON.stringify({revision:latest.revision+index+1}),now);
      this.db.prepare("INSERT INTO attendance_group_templates VALUES(?,?,?,?,?)")
        .run(latest.revision+index+1,week,JSON.stringify(roster),receipt,now);
    }
    return changes.length;
  }

  private generatedAtViewedRevision(prior:GroupVisit|undefined,on:string,expected:number,templateRevision:unknown):boolean {
    if(prior?.revision!==1||prior.origin!=="template"||expected!==0||templateRevision!==this.template().revision)return false;
    const monday=mondayOf(on);
    return this.db.prepare("SELECT template_revision FROM attendance_group_weeks WHERE week_start=?").get(monday)?.template_revision===
      this.template(monday).revision;
  }

  private planVisit(input:Record<string,unknown>,request:string,now:number):GroupVisit {
    const student=this.student(input.studentId),on=date(input.date),slot=slotOn(on,input.slot);
    if(on<=shanghaiParts(now).date||typeof input.include!=="boolean")
      return invalid("分组计划仅可调整未来日期。");
    if(input.include&&(student.lifecycleStatus??"active")!=="active")return invalid("学生未处于跟进状态。");
    const key=stableVisit(student.id,on,slot),prior=this.get(key);
    const expected=revision(input.expectedRevision);
    const sameGenerated=this.generatedAtViewedRevision(prior,on,expected,input.expectedTemplateRevision);
    if((prior?.revision??0)!==expected&&!sameGenerated||prior&&prior.status!=="pending")
      return conflict("原分组计划已变化或已有实际状态。");
    if(!prior&&input.expectedTemplateRevision!==this.template().revision)
      return conflict("固定名单已变化，请重新读取。");
    if(!prior)this.enable(mondayOf(on),request,now);
    const base=this.get(key)??this.initial(student.id,on,slot,"manual","expected");
    const state=input.include?"expected":"withdrawn";
    if(base.revision&&base.planState===state)return base;
    return this.write({...base,planState:state,note:input.note===undefined?base.note:note(input.note)},request,"manual",null,now);
  }

  private get(key:string):GroupVisit|undefined{
    return this.db.prepare("SELECT "+columns+" FROM attendance_group_visits WHERE id=?").get(key) as unknown as GroupVisit|undefined;
  }

  private saveVisit(input:Record<string,unknown>,request:string,now:number):GroupVisit{
    const student=this.student(input.studentId),on=date(input.date),slot=slotOn(on,input.slot);
    const key=stableVisit(student.id,on,slot);
    let prior=this.get(key);
    const previousRevision=prior?.revision??0,expected=revision(input.expectedRevision);
    if(input.expectedTemplateRevision!==undefined&&(input.expectedTemplateRevision!==this.template().revision||
      !this.template(mondayOf(on)).roster[dayGroup(on,slot)!].includes(student.id)))
      conflict("固定名单已变化，请重新读取。");
    const sameGenerated=this.generatedAtViewedRevision(prior,on,expected,input.expectedTemplateRevision);
    if(!prior){
      if(input.add!==true) return conflict("请先启用本周安排，或明确添加临时到课。");
      if((student.lifecycleStatus??"active")!=="active") invalid("暂停或归档学生不能添加新安排。");
      this.enable(mondayOf(on),request,now);
      prior=this.get(key)??this.initial(student.id,on,slot,input.status==="attended"?"walk-in":"manual",
        input.status==="attended"?"unplanned":"expected");
    }
    if(previousRevision!==expected&&!sameGenerated||prior.planState==="withdrawn") conflict("到课安排已变化，请重新读取。");
    const status=(input.status??prior.status) as GroupStatus;
    if(!statuses.includes(status)) invalid("实际到课状态无效。");
    if(on>shanghaiParts(now).date&&status==="attended")invalid("未来日期不能确认实际到课。");
    const seconds=input.studySeconds===undefined?prior.studySeconds:input.studySeconds;
    if(seconds!==null&&(typeof seconds!=="number"||!Number.isSafeInteger(seconds)||seconds<0||seconds>86400))invalid("学习时长须在 0 至 24 小时内。");
    if(input.studySeconds!==undefined&&seconds!==null&&status!=="attended")invalid("仅已到课学生可填写时长。");
    const stamp=(value:unknown,fallback:number|null)=>{
      if(value===undefined)return fallback;
      if(value===null)return null;
      if(typeof value!=="number"||!Number.isSafeInteger(value)||value<0||value>now||shanghaiParts(value).date!==on)
        return invalid("实际到离时间须为同一机构日期。");
      return value;
    };
    const checkInAt=status==="attended"?stamp(input.checkInAt,prior.checkInAt):null;
    const checkOutAt=status==="attended"?stamp(input.checkOutAt,prior.checkOutAt):null;
    if(checkInAt!==null&&checkOutAt!==null&&checkOutAt<checkInAt)invalid("离开时间不得早于到课时间。");
    const value={...prior,status,studySeconds:status==="attended"?seconds as number|null:null,checkInAt,checkOutAt,
      note:input.note===undefined?prior.note:note(input.note)};
    if(value.revision>0&&JSON.stringify(value)===JSON.stringify(prior))return prior;
    return this.write(value,request,value.revision?"attendance":"manual",null,now);
  }

  private transfer(input:Record<string,unknown>,request:string,now:number):GroupResult{
    const source=this.get(id(input.visitId))??invalid("找不到原安排。");
    if(source.revision!==revision(input.expectedRevision)||source.planState==="withdrawn") conflict("原安排已变化。");
    const actual=source.status==="attended";
    if(actual&&input.correctActual!==true) invalid("已到课记录需要明确确认归属更正。");
    const on=date(input.date),slot=slotOn(on,input.slot), key=stableVisit(source.studentId,on,slot);
    if(key===source.id)invalid("请选择不同的补课日期或分组。");
    if(actual&&on>shanghaiParts(now).date)invalid("实际到课不能更正到未来日期。");
    this.enable(mondayOf(on),request,now);
    const previous=this.get(key);
    if(previous&&previous.status!=="pending")conflict("目标已有到课状态，请人工核对。");
    const target=previous??this.initial(source.studentId,on,slot,"transfer","expected");
    const reason=input.note===undefined?"":note(input.note);
    const moved=this.write({...target,planState:actual?source.planState:"expected",status:actual?"attended":"pending",
      studySeconds:actual?source.studySeconds:null,checkInAt:actual&&on===source.date?source.checkInAt:null,
      checkOutAt:actual&&on===source.date?source.checkOutAt:null,note:reason||source.note||target.note},
      request,actual?"correction":source.status==="leave"?"makeup":"transferred",source.id,now);
    if(source.status==="leave")return {visit:source,target:moved};
    const removed=this.write({...source,planState:"withdrawn",status:"pending",studySeconds:null,checkInAt:null,checkOutAt:null,
      note:reason||source.note},request,actual?"correction":"transferred",moved.id,now);
    return {visit:removed,target:moved};
  }

  private reconcile(input:Record<string,unknown>,request:string,now:number):GroupResult{
    const student=this.student(input.studentId),on=date(input.date),phase=input.phase;
    if(phase!=="plan"&&phase!=="actual") return invalid("核对类型无效。");
    const choice=input.choice;
    if(choice!=="same"&&choice!=="different")return invalid("请选择同一次或独立记录。");
    const preciseId=id(input.preciseId),visitId=id(input.visitId);
    const exact=exactPlans(this.db,on,on,phase);
    const group=listGroupVisits(this.db,on,on);
    const target=matchConflicts(this.db,group,exact,phase,on,on)
      .find(c=>c.studentId===student.id&&c.preciseId===preciseId&&c.visitId===visitId);
    if(!target) return conflict("候选已变化，请重新核对。");
    if(target.preciseRevision!==input.expectedPreciseRevision||target.visitRevision!==input.expectedVisitRevision)
      return conflict("查看后的精确或分组记录已变化，请重新读取后再核对。");
    const p=exact.find(x=>x.id===preciseId)!,g=group.find(x=>x.id===visitId)!;
    const prior=this.db.prepare("SELECT revision,decision_json FROM attendance_reconciliation_versions WHERE student_id=? AND scope_on=? AND phase=? ORDER BY revision DESC LIMIT 1")
      .get(student.id,on,phase);
    const pairs:Decision[]=prior?JSON.parse(String(prior.decision_json)).pairs:[];
    const next=pairs.filter(s=>s.preciseId!==preciseId||s.visitId!==visitId);
    if(choice==="same"&&next.some(s=>s.choice==="same"&&(s.preciseId===preciseId||s.visitId===visitId)
      && (phase==="plan"||!p.clock&&!exact.some(x=>x.id===s.preciseId&&x.clock))
      && exact.some(x=>x.id===s.preciseId&&x.revision===s.preciseRevision)
      && group.some(x=>x.id===s.visitId&&x.revision===s.visitRevision))) conflict("已有同一次到课的有效核对，请先修正前一项。");
    next.push({preciseId,visitId,preciseRevision:p.revision,visitRevision:g.revision,choice});
    const nextRevision=Number(prior?.revision??0)+1;
    this.db.prepare("INSERT INTO attendance_reconciliation_versions VALUES(?,?,?,?,?,?,?,?)")
      .run(student.id,on,phase,nextRevision,request,JSON.stringify(next.map(x=>[x.preciseId,x.visitId])),JSON.stringify({pairs:next}),now);
    return {revision:nextRevision};
  }

  private restoreTarget(source:GroupVisit):GroupVisit|undefined{
    const prior=this.db.prepare("SELECT event,related_visit_id FROM attendance_group_visit_versions WHERE visit_id=? AND revision=?")
      .get(source.id,source.revision);
    if(prior?.event!=="transferred"||typeof prior.related_visit_id!=="string")return;
    const target=this.get(prior.related_visit_id);
    if(!target||target.studentId!==source.studentId||target.planState!=="expected"||target.status!=="pending")return;
    const linked=this.db.prepare("SELECT 1 FROM attendance_group_visit_versions WHERE visit_id=? AND revision=? AND related_visit_id=? AND event='transferred'")
      .get(target.id,target.revision,source.id);
    const before=this.db.prepare("SELECT json_extract(snapshot_json,'$.planState') AS plan FROM attendance_group_visit_versions WHERE visit_id=? AND revision=?")
      .get(target.id,target.revision-1);
    return linked&&before?.plan!=="expected"?target:undefined;
  }

  private reopen(input:Record<string,unknown>,request:string,now:number):GroupResult{
    const source=this.get(id(input.visitId))??invalid("找不到撤回的安排。");
    if(source.revision!==revision(input.expectedRevision)||source.planState!=="withdrawn")conflict("撤回安排已变化，请重新读取。");
    const last=this.db.prepare("SELECT event FROM attendance_group_visit_versions WHERE visit_id=? AND revision=?").get(source.id,source.revision);
    if(last?.event!=="transferred"&&last?.event!=="manual")invalid("实际归属已更正，请从当前实际到课记录调整。");
    let target:GroupVisit|undefined;
    if(input.undoTarget!==undefined){
      const expected=record(input.undoTarget), candidate=this.restoreTarget(source);
      if(!candidate||candidate.id!==id(expected.id)||candidate.revision!==revision(expected.revision))
        return conflict("调课后的安排已变化，请重新核对。");
      target=this.write({...candidate,planState:"withdrawn"},request,"transferred",source.id,now);
    }
    return {visit:this.write({...source,planState:"expected"},request,"manual",target?.id??null,now),...(target?{target}:{})};
  }

  private write(visit:GroupVisit,request:string,event:string,related:string|null,now:number):GroupVisit{
    const row={...visit,revision:visit.revision+1};
    this.db.prepare(`INSERT INTO attendance_group_visits VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET plan_state=excluded.plan_state,attendance_status=excluded.attendance_status,
        actual_study_seconds=excluded.actual_study_seconds,check_in_at=excluded.check_in_at,check_out_at=excluded.check_out_at,
        note=excluded.note,revision=excluded.revision`)
      .run(row.id,mondayOf(row.date),row.studentId,row.date,row.slot,row.origin,row.planState,row.status,row.studySeconds,
        row.checkInAt,row.checkOutAt,row.note,row.revision);
    this.db.prepare("INSERT INTO attendance_group_visit_versions VALUES(?,?,?,?,?,?,?)")
      .run(row.id,row.revision,request,event,related,JSON.stringify(row),now);
    return row;
  }
}

