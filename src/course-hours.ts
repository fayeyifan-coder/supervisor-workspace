import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Student } from "./contracts";
import { confirmedGroupFacts, listGroupVisits } from "./group-attendance";
import { readClockVisits } from "./attendance-clock";
import { feeLabels, type AttendanceBasis, type BillableVisit, type CoursePeriod, type CourseTotals, type FeeChange,
  type FeeDay, type FeeSource, type FeeTerm, type FeeType, type FeeView, type HourEntry, type HourSummary } from "./course-hours-model";
import { shanghaiMinute, shanghaiParts, shiftDate } from "./schedule-calendar";
import { groupByGrade } from "./grade-groups";
import { WorkspaceFault } from "./workspace-fault";

export const feeSchema = [
  ["student_fee_terms","table",`CREATE TABLE student_fee_terms (
    student_id TEXT NOT NULL REFERENCES students(id), revision INTEGER NOT NULL CHECK(revision>=1),
    request_id TEXT NOT NULL UNIQUE, request_sha256 TEXT NOT NULL, fee_type TEXT NOT NULL, effective_on TEXT NOT NULL,
    expires_on TEXT, note TEXT NOT NULL, import_json TEXT, saved_at INTEGER NOT NULL,
    PRIMARY KEY(student_id,revision)
  ) STRICT`],
  ["course_hour_entries","table",`CREATE TABLE course_hour_entries (
    request_id TEXT PRIMARY KEY, request_sha256 TEXT NOT NULL, student_id TEXT NOT NULL REFERENCES students(id),
    hour_kind TEXT NOT NULL CHECK(hour_kind IN ('opening','credit','adjustment','charge','reverse')), entry_on TEXT NOT NULL,
    quantity_ms INTEGER NOT NULL, reason TEXT NOT NULL, term_revision INTEGER NOT NULL, attendance_json TEXT,
    non_billable_ms INTEGER NOT NULL CHECK(non_billable_ms>=0), reverses TEXT UNIQUE REFERENCES course_hour_entries(request_id),
    import_json TEXT, saved_at INTEGER NOT NULL, FOREIGN KEY(student_id,term_revision) REFERENCES student_fee_terms(student_id,revision)
  ) STRICT`],
  ["course_hours_by_student","index","CREATE INDEX course_hours_by_student ON course_hour_entries(student_id,entry_on,saved_at)"],
] as const;
export const feeTables = ["student_fee_terms","course_hour_entries"] as const;
export const feeIndexes = ["sqlite_autoindex_student_fee_terms_1","sqlite_autoindex_student_fee_terms_2",
  "sqlite_autoindex_course_hour_entries_1","sqlite_autoindex_course_hour_entries_2"];

const invalid=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const conflict=(message:string):never=>{throw new WorkspaceFault("conflict",message);};
const recovery=():never=>{throw new WorkspaceFault("recovery","收费档案、课时流水或原考勤关联不一致。");};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validDate=(x:unknown):x is string=>shanghaiMinute(x,"00:00")!==null;
const isType=(x:unknown):x is FeeType=>typeof x==="string"&&Object.hasOwn(feeLabels,x);
const hasDate=(x:unknown)=>validDate(x)?x:invalid("请选择有效机构日期。");
const ident=(x:unknown)=>typeof x==="string"&&uuid.test(x)?x:invalid("记录身份无效。");
const asObject=(x:unknown)=>x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:invalid("请核对表单内容。");
const sha=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const quantityLimit=3600000000000;
const maxDay=86400000;
const validQuantity=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&Math.abs(x)<=quantityLimit;
function quantity(x:unknown,minimum:number,maximum=quantityLimit){
  return validQuantity(x)&&x>=minimum&&x<=maximum?x:invalid("请输入有效课时，不自动取整。");
}
function text(x:unknown,required=false){
  return typeof x==="string"&&x.length<=500&&!x.includes("\0")&&(!required||x.trim())?x.trim():invalid("请填写不超过 500 字的备注或原因。");
}
const attendanceKinds=["clock","precise","group"] as const;
function basisRequest(x:unknown):Pick<AttendanceBasis,"kind"|"id"|"revision"> {
  const value=asObject(x);
  const kind=attendanceKinds.find(k=>k===value.kind);
  if(!kind||typeof value.revision!=="number"||!Number.isSafeInteger(value.revision)||value.revision<1)return invalid("考勤来源或版本无效。");
  return {kind,id:ident(value.id),revision:value.revision};
}
function changeInput(raw:unknown):FeeChange {
  const x=asObject(raw),base={requestId:ident(x.requestId),studentId:ident(x.studentId)};
  switch(x.kind){
    case "term":{
      if(!isType(x.type)||typeof x.expectedRevision!=="number"||!Number.isSafeInteger(x.expectedRevision)||x.expectedRevision<0)
        return invalid("请核对收费类型和修订版本。");
      const effectiveOn=hasDate(x.effectiveOn),expiresOn=x.expiresOn===null?null:hasDate(x.expiresOn);
      if(expiresOn!==null&&(x.type==="package"||expiresOn<effectiveOn))return invalid("请核对期限与生效日期。");
      const opening=x.opening===undefined?undefined:asObject(x.opening);
      if(opening&&x.type!=="package")return invalid("仅课包可登记期初余额。");
      return {...base,kind:"term",expectedRevision:x.expectedRevision,type:x.type,effectiveOn,expiresOn,note:text(x.note),
        ...(opening?{opening:{date:hasDate(opening.date),quantityMs:quantity(opening.quantityMs,0)}}:{})};
    }
    case "credit":
    case "adjustment": {
      const value=quantity(x.quantityMs,x.kind==="credit"?1:-quantityLimit);
      if(value===0)return invalid("课时数量不能为零。");
      return {...base,kind:x.kind,date:hasDate(x.date),quantityMs:value,reason:text(x.reason,true)};
    }
    case "charge":return {...base,kind:"charge",date:hasDate(x.date),basis:basisRequest(x.basis),
      quantityMs:quantity(x.quantityMs,0,maxDay),nonBillableMs:quantity(x.nonBillableMs,0,maxDay),reason:text(x.reason)};
    case "reverse":return {...base,kind:"reverse",entryId:ident(x.entryId),reason:text(x.reason,true)};
    default:return invalid("收费操作无效。");
  }
}
const termsSql=`student_id AS studentId,revision,fee_type AS type,effective_on AS effectiveOn,
  expires_on AS expiresOn,note,import_json AS source,saved_at AS savedAt`;
const entriesSql=`request_id AS id,student_id AS studentId,hour_kind AS kind,entry_on AS date,quantity_ms AS quantityMs,
  reason,term_revision AS termRevision,attendance_json AS basis,non_billable_ms AS nonBillableMs,
  reverses,import_json AS source,saved_at AS savedAt`;
function parseTerm(x:unknown):FeeTerm{
  const row=x as Omit<FeeTerm,"source">&{source:string|null};
  return {...row,source:row.source===null?null:JSON.parse(row.source)};
}
function parseEntry(x:unknown):HourEntry{
  const row=x as Omit<HourEntry,"basis"|"source">&{basis:string|null;source:string|null};
  return {...row,basis:row.basis===null?null:JSON.parse(row.basis),source:row.source===null?null:JSON.parse(row.source)};
}
const terms=(db:DatabaseSync,id:string)=>db.prepare("SELECT "+termsSql+" FROM student_fee_terms WHERE student_id=? ORDER BY revision DESC").all(id).map(parseTerm);
const entries=(db:DatabaseSync,id:string)=>db.prepare("SELECT "+entriesSql+" FROM course_hour_entries WHERE student_id=? ORDER BY saved_at DESC,rowid DESC").all(id).map(parseEntry);
function termAt(data:FeeTerm[],on:string){
  return data.filter(term=>term.effectiveOn<=on).sort((a,b)=>b.effectiveOn.localeCompare(a.effectiveOn)||b.revision-a.revision)[0];
}
function openingAt(data:HourEntry[],on:string){
  return data.filter(entry=>entry.kind==="opening"&&entry.date<=on).sort((a,b)=>b.date.localeCompare(a.date))[0];
}
const signed=(entry:HourEntry)=>entry.kind==="charge"?-entry.quantityMs:entry.quantityMs;
function remaining(data:HourEntry[],on:string){
  const opening=openingAt(data,on);
  if(!opening)return null;
  return data.reduce((sum,e)=>e.kind!=="opening"&&e.date>opening.date&&e.date<=on?sum+signed(e):sum,opening.quantityMs);
}
function currentCharges(data:HourEntry[]){
  const reversed=new Set(data.flatMap(e=>e.reverses?[e.reverses]:[]));
  return data.filter(e=>e.kind==="charge"&&!reversed.has(e.id));
}
export function readFeeView(db:DatabaseSync,rawId:unknown,now=Date.now()):FeeView{
  const id=ident(rawId),on=shanghaiParts(now).date;
  const data=entries(db,id);
  return {terms:terms(db,id),entries:data,remainingMs:remaining(data,on),cutoff:openingAt(data,on)?.date??null};
}
type VisitSource=Pick<BillableVisit,"kind"|"id"|"revision">;
function sameSource(basis:AttendanceBasis|null,visit:VisitSource){
  return basis?.kind===visit.kind&&basis.id===visit.id&&basis.revision===visit.revision;
}
function correctedGroupSources(ops:DatabaseSync,id:string){
  // A confirmed attribution correction links the old and new visit in the immutable group revisions.
  const rows=ops.prepare(`WITH RECURSIVE sources(id) AS (
    SELECT ? UNION SELECT v.related_visit_id FROM attendance_group_visit_versions v JOIN sources s ON v.visit_id=s.id
    WHERE v.event='correction' AND v.related_visit_id IS NOT NULL
  ) SELECT id FROM sources`).all(id);
  return new Set(rows.map(row=>String(row.id)));
}
export function readFeeDay(m1:DatabaseSync,ops:DatabaseSync,rawDate:unknown,studentIds:readonly string[],now=Date.now()):FeeDay{
  const on=hasDate(rawDate);
  const today=shanghaiParts(now).date;
  const facts=confirmedGroupFacts(ops,on,on);
  const normalized=facts.visits.map(v=>({
    id:v.id,kind:v.attendanceKind??v.source,studentId:v.studentId,date:v.date,slot:v.slot,revision:v.revision,
    inAt:v.checkIn,outAt:v.checkOut,studySeconds:v.studySeconds,relatedGroups:v.relatedGroups??[],certain:true,backfill:v.backfill,
  }));
  const present=new Set(normalized.flatMap(v=>[v.id,...v.relatedGroups]));
  const unresolved=new Set(facts.conflicts.flatMap(row=>[row.preciseId,row.visitId]));
  for(const v of listGroupVisits(ops,on,on))if(v.status==="attended"&&!present.has(v.id))normalized.push({
    id:v.id,kind:"group",studentId:v.studentId,date:on,slot:v.slot,revision:v.revision,inAt:v.checkInAt,outAt:v.checkOutAt,
    studySeconds:v.studySeconds,relatedGroups:[],certain:false,backfill:undefined,
  });
  for(const v of readClockVisits(ops,on,on))if(!v.cancelled&&!present.has(v.id))normalized.push({
    id:v.id,kind:"clock",studentId:v.studentId,date:on,slot:"day",revision:v.revision,inAt:v.inAt,outAt:v.outAt,
    studySeconds:v.backfill?.studySeconds??null,relatedGroups:[],certain:false,backfill:v.backfill,
  });
  const start=shanghaiMinute(on,"00:00")!;
  const precise=ops.prepare(`SELECT id,student_id AS studentId,revision,check_in_at AS inAt,check_out_at AS outAt FROM attendance_plans
    WHERE status='attended' AND check_in_at>=? AND check_in_at<?`).all(start,start+maxDay) as unknown as
    Pick<BillableVisit,"id"|"studentId"|"revision"|"inAt"|"outAt">[];
  for(const v of precise)if(!present.has(v.id))normalized.push({...v,kind:"precise",date:on,slot:"day",studySeconds:null,relatedGroups:[],certain:false,backfill:undefined});
  const types:FeeDay["types"]={},cutoffs:FeeDay["cutoffs"]={},activeCharges=new Map<string,HourEntry[]>();
  const correctedGroups=new Map<string,Set<string>>();
  const reviews=new Map<string,HourEntry>();
  const ids=new Set([...studentIds,...normalized.map(v=>v.studentId)]);
  for(const id of ids){
    const term=terms(m1,id),data=entries(m1,id);
    const effectiveTerm=termAt(term,on);
    types[id]=effectiveTerm?.type??"unknown";
    const charges=currentCharges(data);
    cutoffs[id]=openingAt(data,today)?.date??null;
    activeCharges.set(id,charges);
    for(const item of charges)if(item.date===on&&(effectiveTerm?.type!=="package"||!normalized.some(v=>v.studentId===id&&sameSource(item.basis,v)&&v.certain)))
      reviews.set(item.id,item);
  }
  const visits=normalized.map((v):BillableVisit=>{
    const onsiteMs=v.inAt===null||v.outAt===null||v.outAt<v.inAt?null:v.outAt-v.inAt;
    const groups=v.kind==="group"?[v.id]:v.relatedGroups;
    const matching=(activeCharges.get(v.studentId)??[]).filter(e=>{
      const basis=e.basis;
      if(!basis)return false;
      if(e.date===on&&(basis.kind===v.kind&&basis.id===v.id||
        v.inAt!==null&&v.outAt!==null&&(basis.inAt===v.inAt&&basis.outAt===v.outAt||
          Math.max(basis.inAt,v.inAt)<Math.min(basis.outAt,v.outAt))))return true;
      if(basis.kind!=="group"||!groups.length)return false;
      let sources=correctedGroups.get(basis.id);
      if(!sources){sources=correctedGroupSources(ops,basis.id);correctedGroups.set(basis.id,sources);}
      return groups.some(id=>sources.has(id));
    });
    const changed=matching.filter(e=>!sameSource(e.basis,v));
    const entry=changed[0]??matching[0]??null;
    const overlaps=normalized.some(other=>other.id!==v.id&&other.studentId===v.studentId&&v.inAt!==null&&other.inAt!==null&&
      Math.max(v.inAt,other.inAt)<Math.min(v.outAt??Infinity,other.outAt??Infinity));
    const contradictions=[...new Set((facts.statusConflicts??[]).filter(row=>row.visitIds.includes(v.id)).map(row=>row.status))];
    const blocked=!v.certain||unresolved.has(v.id)||overlaps||contradictions.length>0;
    const cutoff=cutoffs[v.studentId];
    const status=types[v.studentId]!=="package"?"notPackage":blocked?"conflict":onsiteMs===null?"missingTime":
      changed.length?"review":entry?"confirmed":!cutoff?"missingBalance":on<=cutoff?"priorBalance":"pending";
    for(const item of blocked?matching:changed)reviews.set(item.id,item);
    return {kind:v.kind,id:v.id,studentId:v.studentId,date:on,slot:v.slot,revision:v.revision,inAt:v.inAt,outAt:v.outAt,onsiteMs,
      studySeconds:v.studySeconds,status,entry,...(contradictions.length?{contradictions}:{}),
      ...(blocked?{attendanceNeedsReview:true as const}:{}),...(v.backfill?{backfill:v.backfill}:{})};
  });
  return {types,cutoffs,visits,reviews:[...reviews.values()],contestedStudents:[...new Set([
    ...(facts.statusConflicts??[]),...(facts.timedConflicts??[]),...facts.conflicts,
  ].map(row=>row.studentId))]};
}
function insertEntry(db:DatabaseSync,entry:HourEntry,digest:string){
  db.prepare("INSERT INTO course_hour_entries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(entry.id,digest,entry.studentId,entry.kind,
    entry.date,entry.quantityMs,entry.reason,entry.termRevision,entry.basis?JSON.stringify(entry.basis):null,
    entry.nonBillableMs,entry.reverses,entry.source?JSON.stringify(entry.source):null,entry.savedAt);
}
export function writeFeeChange(m1:DatabaseSync,ops:DatabaseSync,raw:unknown,source:FeeSource|null=null,now=Date.now()) {
  const change=changeInput(raw),today=shanghaiParts(now).date;
  const digest=sha({change,source});
  const {studentId,requestId}=change;
  if(!m1.prepare("SELECT 1 FROM students WHERE id=?").get(studentId))return invalid("请选择本档案已有学生。");
  const termReceipt=m1.prepare("SELECT request_sha256 FROM student_fee_terms WHERE request_id=?").get(requestId);
  const entryReceipt=m1.prepare("SELECT request_sha256 FROM course_hour_entries WHERE request_id=?").get(requestId);
  if(termReceipt||entryReceipt){
    if((termReceipt??entryReceipt)?.request_sha256!==digest)return conflict("相同请求已有不同内容。");
    return readFeeView(m1,studentId,now);
  }
  const termRows=terms(m1,studentId),data=entries(m1,studentId);
  if(change.kind==="term"){
    if(change.expectedRevision!==(termRows[0]?.revision??0))return conflict("收费记录已更新，请重新读取。");
    const revision=change.expectedRevision+1,opening=change.opening;
    if(source){
      const already=m1.prepare(`SELECT student_id,import_json FROM student_fee_terms WHERE json_extract(import_json,'$.workbook')=?
        AND json_extract(import_json,'$.sheet')=? AND json_extract(import_json,'$.row')=?`).all(source.workbook,source.sheet,source.row);
      if(already.some(row=>row.student_id!==studentId||JSON.parse(String(row.import_json)).column===source.column))
        return conflict("该工作簿行或余额列已经确认。请核对原学生和收费历史。");
    }
    if(opening&&(opening.date>today||opening.date<change.effectiveOn||data.some(e=>e.kind==="opening"&&e.date===opening.date)))
      return invalid("余额截止日期不得早于生效日或晚于今天。同日已有期初时请登记补充或调整。");
    m1.prepare("INSERT INTO student_fee_terms VALUES(?,?,?,?,?,?,?,?,?,?)").run(studentId,revision,requestId,digest,change.type,
      change.effectiveOn,change.expiresOn,change.note,source?JSON.stringify(source):null,now);
    if(opening)insertEntry(m1,{id:requestId,studentId,date:opening.date,kind:"opening",quantityMs:opening.quantityMs,
      reason:change.note,termRevision:revision,basis:null,nonBillableMs:0,reverses:null,source,savedAt:now},digest);
    return readFeeView(m1,studentId,now);
  }
  const common={id:requestId,studentId,reason:change.reason,source:null,savedAt:now};
  if(change.kind==="reverse"){
    const prior=currentCharges(data).find(e=>e.id===change.entryId);
    if(!prior)return conflict("该课消已撤销或找不到，请重新读取。");
    insertEntry(m1,{...common,date:prior.date,kind:"reverse",quantityMs:prior.quantityMs,termRevision:prior.termRevision,
      basis:null,nonBillableMs:0,reverses:prior.id},digest);
    return readFeeView(m1,studentId,now);
  }
  if(change.date>today)return invalid("课时流水不可登记未来日期。");
  const term=termAt(termRows,change.date),opening=openingAt(data,today);
  if(term?.type!=="package"||!opening||change.date<=opening.date)
    return invalid("仅可登记已确认期初后的课包课时。余额截止日当天已包含在期初中。");
  const base={...common,date:change.date,quantityMs:change.quantityMs,termRevision:term.revision,reverses:null};
  if(change.kind==="charge"){
    const day=readFeeDay(m1,ops,change.date,[studentId],now);
    const visit=day.visits.find(v=>v.studentId===studentId&&v.id===change.basis.id&&v.kind===change.basis.kind);
    if(visit?.contradictions?.length)return conflict("实际到课与同场次的请假或缺勤记录矛盾。请核对考勤后再确认课消。");
    if(visit?.status==="review")return conflict("该次到课关联未撤销的原课消。请核对并撤销原课消后再确认。");
    if(!visit||visit.revision!==change.basis.revision||visit.status!=="pending"||visit.onsiteMs===null||visit.inAt===null||
      visit.outAt===null||visit.outAt>now)return conflict("考勤、余额或原课消已变化。请重新读取并核对。");
    if(change.nonBillableMs>visit.onsiteMs||
      (change.quantityMs!==visit.onsiteMs-change.nonBillableMs||change.nonBillableMs>0)&&!change.reason)
      return invalid("请填写不计费时间或人工课时修正的原因。");
    insertEntry(m1,{...base,kind:"charge",basis:{...change.basis,inAt:visit.inAt,outAt:visit.outAt,onsiteMs:visit.onsiteMs},
      nonBillableMs:change.nonBillableMs},digest);
  }else insertEntry(m1,{...base,kind:change.kind,basis:null,nonBillableMs:0},digest);
  return readFeeView(m1,studentId,now);
}

function coursePeriod(raw:unknown):CoursePeriod{
  const value=asObject(raw),from=hasDate(value.from),to=hasDate(value.to);
  const label=text(value.label,true);
  if(label.length>30||to<from||to>shiftDate(from,62))return invalid("请选择 63 天内的日期，并填写机构周期名称。");
  return {from,to,label};
}
const blankTotals=():CourseTotals=>({onsiteMs:0,studySeconds:null,confirmedMs:0,pendingMs:0,reviewMs:0,reviewCount:0,incomplete:0});
export function summarizeCourseHours(m1:DatabaseSync,ops:DatabaseSync,students:Student[],raw:unknown,now=Date.now()):HourSummary{
  const input=asObject(raw);
  if(!Array.isArray(input.periods)||input.periods.length===0||input.periods.length>6)return invalid("每次选择 1 至 6 个统计区间。");
  const periods=input.periods.map(coursePeriod);
  if(periods.some((a,i)=>periods.slice(i+1).some(b=>a.from<=b.to&&b.from<=a.to)))
    return invalid("统计区间不能重叠。");
  const id=input.studentId===undefined?null:ident(input.studentId);
  const today=shanghaiParts(now).date;
  const relevant=groupByGrade(students.filter(s=>id===null||s.id===id)).flatMap(g=>g.students).map(s=>({s,term:terms(m1,s.id),ledger:entries(m1,s.id)}))
    .filter(({term,ledger})=>termAt(term,today)?.type==="package"||periods.some(p=>termAt(term,p.from)?.type==="package"||
      term.some(t=>t.type==="package"&&t.effectiveOn>=p.from&&t.effectiveOn<=p.to)||ledger.some(e=>e.kind==="charge"&&e.date>=p.from&&e.date<=p.to)));
  const ids=relevant.map(x=>x.s.id);
  const all=periods.map(period=>{
    const visits=new Map<string,BillableVisit[]>();
    const reviews=new Map<string,HourEntry[]>();
    for(let on=period.from;on<=period.to;on=shiftDate(on,1)){
      const day=readFeeDay(m1,ops,on,ids,now);
      for(const visit of day.visits)if(visit.status!=="notPackage")
        visits.set(visit.studentId,[...(visits.get(visit.studentId)??[]),visit]);
      // Attribute the original ledger entry to its own date even when the replacement crossed dates.
      for(const entry of day.reviews)if(entry.date===on)
        reviews.set(entry.studentId,[...(reviews.get(entry.studentId)??[]),entry]);
    }
    return {visits,reviews};
  });
  const rows=relevant.map(({s,ledger})=>({studentId:s.id,alias:s.alias,grade:s.grade,remainingMs:remaining(ledger,today),values:
    periods.map((p,i)=>{
      const result=blankTotals();
      for(const v of all[i].visits.get(s.id)??[]){
        if(v.status==="conflict"){result.incomplete++;continue;}
        result.onsiteMs+=v.onsiteMs??0;
        if(v.studySeconds!==null)result.studySeconds=(result.studySeconds??0)+v.studySeconds;
        if(v.status==="pending")result.pendingMs+=v.onsiteMs??0;
        if(v.onsiteMs===null||v.status==="review"&&v.entry?.date!==v.date||v.status==="missingBalance")result.incomplete++;
      }
      result.confirmedMs=currentCharges(ledger).filter(e=>e.date>=p.from&&e.date<=p.to).reduce((sum,e)=>sum+e.quantityMs,0);
      const reviews=all[i].reviews.get(s.id)??[];
      result.reviewCount=reviews.length;
      result.reviewMs=reviews.reduce((sum,e)=>sum+e.quantityMs,0);
      return result;
    })}));
  const totals=periods.map((_,i)=>rows.reduce((sum,row)=>{
    const value=row.values[i];
    return {onsiteMs:sum.onsiteMs+value.onsiteMs,confirmedMs:sum.confirmedMs+value.confirmedMs,pendingMs:sum.pendingMs+value.pendingMs,
      reviewMs:sum.reviewMs+value.reviewMs,reviewCount:sum.reviewCount+value.reviewCount,
      incomplete:sum.incomplete+value.incomplete,studySeconds:sum.studySeconds===null&&value.studySeconds===null?null:
        (sum.studySeconds??0)+(value.studySeconds??0)};
  },blankTotals()));
  return {periods,rows,totals};
}
export function confirmedCourseHours(m1:DatabaseSync,rawDate:unknown,ops?:DatabaseSync){
  const date=hasDate(rawDate),from=date.slice(0,7)+"-01",to=shiftDate(shiftDate(from,32).slice(0,7)+"-01",-1);
  const rows=m1.prepare("SELECT "+entriesSql+" FROM course_hour_entries WHERE entry_on BETWEEN ? AND ?").all(from,to).map(parseEntry);
  const live=currentCharges(rows);
  const posted=live.filter(e=>e.date===date);
  const totals={dayMs:posted.reduce((sum,e)=>sum+e.quantityMs,0),
    monthMs:live.reduce((sum,e)=>sum+e.quantityMs,0),dayCount:posted.length,monthCount:live.length};
  if(!ops)return totals;
  const dates=new Set(live.map(e=>e.date));
  const review=[...dates].flatMap(on=>readFeeDay(m1,ops,on,live.filter(e=>e.date===on).map(e=>e.studentId)).reviews
    .filter(e=>e.date===on));
  return {...totals,dayReviewCount:review.filter(e=>e.date===date).length,monthReviewCount:review.length};
}

function imported(source:FeeSource|null){
  return source===null||/^[a-f0-9]{64}$/.test(source.workbook)&&Number.isSafeInteger(source.row)&&source.row>=2&&source.row<=10000&&
    (source.sheet==="term"&&source.column===undefined||source.sheet==="package"&&(source.column===undefined||["C","H","O"].includes(source.column)));
}
export function verifyFeeRecords(m1:DatabaseSync,ops?:DatabaseSync){
  try{
    const termRows=m1.prepare("SELECT "+termsSql+",request_id,request_sha256 FROM student_fee_terms ORDER BY student_id,revision").all();
    const rowTerms=new Map<string,FeeTerm>();
    const termHashes=new Map<string,string>();
    const sourceRows=new Map<string,{studentId:string;columns:Set<string|undefined>}>();
    const revisions=new Map<string,number>();
    for(const row of termRows){
      const value=parseTerm(row);
      if(!isType(value.type)||!validDate(value.effectiveOn)||value.expiresOn!==null&&(!validDate(value.expiresOn)||value.expiresOn<value.effectiveOn||value.type==="package")||
        !uuid.test(String(row.request_id))||!/^[a-f0-9]{64}$/.test(String(row.request_sha256))||
        !imported(value.source)||value.revision!==(revisions.get(value.studentId)??0)+1||text(value.note)!==value.note)recovery();
      revisions.set(value.studentId,value.revision);
      rowTerms.set(value.studentId+"/"+value.revision,value);
      termHashes.set(String(row.request_id),String(row.request_sha256));
      if(value.source){
        const key=[value.source.workbook,value.source.sheet,value.source.row].join("/");
        const group=sourceRows.get(key)??{studentId:value.studentId,columns:new Set()};
        if(group.studentId!==value.studentId||group.columns.has(value.source.column))recovery();
        group.columns.add(value.source.column);sourceRows.set(key,group);
      }
    }
    const ledger=m1.prepare("SELECT "+entriesSql+",request_sha256 FROM course_hour_entries ORDER BY rowid").all();
    const previous=new Map<string,HourEntry>();
    const active=new Map<string,HourEntry>();
    const bases=new Set<string>();
    for(const row of ledger){
      const value=parseEntry(row);
      const term=rowTerms.get(value.studentId+"/"+value.termRevision);
      const prior=value.reverses?previous.get(value.reverses):undefined;
      if(term?.type!=="package"||!validDate(value.date)||!validQuantity(value.quantityMs)||!imported(value.source)||
        !uuid.test(value.id)||!/^[a-f0-9]{64}$/.test(String(row.request_sha256))||
        text(value.reason,value.kind!=="opening"&&value.kind!=="charge")!==value.reason||
        (value.kind==="charge")!==(value.basis!==null)||(value.kind==="reverse")!==(value.reverses!==null)||
        value.kind!=="charge"&&value.nonBillableMs!==0||value.kind!=="opening"&&value.source!==null||
        value.kind!=="adjustment"&&value.quantityMs<0||value.kind==="credit"&&value.quantityMs===0)recovery();
      if(value.kind==="opening"){
        const key=value.studentId+"/"+value.date;
        if(bases.has(key)||termHashes.get(value.id)!==row.request_sha256)recovery();
        bases.add(key);
      }
      if(value.kind==="reverse"){
        if(!prior||prior.kind!=="charge"||prior.studentId!==value.studentId||prior.date!==value.date||prior.termRevision!==value.termRevision||
          prior.quantityMs!==value.quantityMs||!active.delete(prior.basis!.kind+"/"+prior.basis!.id))recovery();
      }
      if(value.basis){
        const ref=value.basis,{kind,id,revision}=basisRequest(ref);
        const key=kind+"/"+id;
        if(active.has(key)||!Number.isSafeInteger(ref.inAt)||!Number.isSafeInteger(ref.outAt)||ref.inAt>ref.outAt||
          ref.onsiteMs!==ref.outAt-ref.inAt||shanghaiParts(ref.inAt).date!==value.date||
          value.nonBillableMs>ref.onsiteMs||value.quantityMs>maxDay)recovery();
        if(ops)verifyBasis(ops,value.studentId,value.date,{...ref,id,kind,revision});
        active.set(key,value);
      }
      if(value.kind!=="opening"){
        const reconstructed=changeInput(value.kind==="charge"?{kind:"charge",requestId:value.id,studentId:value.studentId,
          date:value.date,basis:value.basis,quantityMs:value.quantityMs,nonBillableMs:value.nonBillableMs,reason:value.reason}:
          value.kind==="reverse"?{kind:"reverse",requestId:value.id,studentId:value.studentId,entryId:value.reverses,reason:value.reason}:
          {kind:value.kind,requestId:value.id,studentId:value.studentId,date:value.date,quantityMs:value.quantityMs,reason:value.reason});
        if(sha({change:reconstructed,source:null})!==row.request_sha256)recovery();
      }
      previous.set(value.id,value);
    }
    for(const row of termRows){
      const term=parseTerm(row),requestId=String(row.request_id),opening=previous.get(requestId);
      if(opening&&(opening.kind!=="opening"||opening.studentId!==term.studentId||opening.termRevision!==term.revision||
        opening.reason!==term.note||JSON.stringify(opening.source)!==JSON.stringify(term.source)||opening.savedAt!==term.savedAt))recovery();
      const reconstructed=changeInput({...term,requestId,kind:"term",expectedRevision:term.revision-1,
        ...(opening?{opening:{date:opening.date,quantityMs:opening.quantityMs}}:{})});
      if(sha({change:reconstructed,source:term.source})!==row.request_sha256)recovery();
    }
  }catch{recovery();}
}
function verifyBasis(ops:DatabaseSync,studentId:string,date:string,ref:AttendanceBasis){
  if(ref.kind==="clock"){
    const row=ops.prepare("SELECT student_id,visit_on,check_in_at,check_out_at,cancelled FROM attendance_clock_events WHERE id=? AND revision=?")
      .get(ref.id,ref.revision);
    if(row?.student_id!==studentId||row.visit_on!==date||row.cancelled||row.check_in_at!==ref.inAt||row.check_out_at!==ref.outAt)recovery();
    return;
  }
  const column=ref.kind==="group"?"SELECT snapshot_json FROM attendance_group_visit_versions WHERE visit_id=? AND revision=?":
    "SELECT snapshot_json FROM operation_changes WHERE entity_kind='attendance' AND entity_id=? AND revision=?";
  const row=ops.prepare(column).get(ref.id,ref.revision);
  if(!row)recovery();
  const visit=JSON.parse(String(row?.snapshot_json));
  if(visit.studentId!==studentId||visit.status!=="attended"||visit.checkInAt!==ref.inAt||visit.checkOutAt!==ref.outAt)recovery();
}
