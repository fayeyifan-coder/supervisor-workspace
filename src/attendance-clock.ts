import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ClockBackfill, ClockChange, ClockVisit } from "./course-hours-model";
import { attendanceHalfDays, shanghaiMinute, shanghaiParts } from "./schedule-calendar";
import { WorkspaceFault } from "./workspace-fault";

export const clockTable = "attendance_clock_events";
export const clockDdl = [
  `CREATE TABLE attendance_clock_events (
    id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1), student_id TEXT NOT NULL, visit_on TEXT NOT NULL,
    request_id TEXT NOT NULL UNIQUE, request_sha256 TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('arrival','departure','correction','cancel')),
    check_in_at INTEGER NOT NULL, check_out_at INTEGER, cancelled INTEGER NOT NULL CHECK(cancelled IN (0,1)),
    reason TEXT NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY(id,revision),
    CHECK(check_out_at IS NULL OR check_out_at >= check_in_at)
  ) STRICT`,
  "CREATE INDEX attendance_clock_day ON attendance_clock_events(visit_on,student_id,id,revision)",
] as const;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const columns = `id, revision, student_id AS studentId, visit_on AS date,
  check_in_at AS inAt, check_out_at AS outAt, cancelled, reason, saved_at AS savedAt`;
const invalid = (message: string): never => { throw new WorkspaceFault("invalid",message); };
const conflict = (message: string): never => { throw new WorkspaceFault("conflict",message); };
const validStamp = (value: unknown, date: string): value is number =>
  typeof value==="number"&&Number.isSafeInteger(value)&&value>=0&&value<253402214400000&&shanghaiParts(value).date===date;
const asVisit = (raw: unknown) => {
  const row = raw as Omit<ClockVisit,"cancelled"> & { cancelled: number };
  return { ...row, cancelled: Boolean(row.cancelled) };
};
const backfillMarker="SW-CLOCK-BACKFILL/1 ";
function backfillDetails(raw:unknown):ClockBackfill{
  const value=raw as ClockBackfill|null;
  const whole=(n:unknown,max:number)=>n===null||typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=max;
  if(!value||!whole(value.studySeconds,86400)||!whole(value.nonBillableMs,86400000)||
    typeof value.original!=="string"||value.original.length>2000||value.original.includes("\0"))return invalid("补录的时长或粘贴原文无效。");
  return {studySeconds:value.studySeconds,nonBillableMs:value.nonBillableMs,original:value.original};
}
function recordedBackfill(value:string) {
  if(!value.startsWith(backfillMarker))return undefined;
  try {
    const {reason,details,inherited}=JSON.parse(value.slice(backfillMarker.length));
    if(typeof reason==="string")return {reason,details:backfillDetails(details),inherited:inherited===true};
  }catch{/* An ordinary historic note may begin with these characters. */}
}
function visibleVisit(visit:ClockVisit):ClockVisit{
  const payload=recordedBackfill(visit.reason);
  return payload?{...visit,reason:payload.reason,backfill:payload.details}:visit;
}
export function clockAvailable(db: DatabaseSync) {
  return Number(db.prepare("PRAGMA user_version").get()?.user_version) >= 5;
}
export function readClockVisits(db: DatabaseSync, from: string, to: string): ClockVisit[] {
  if(!clockAvailable(db))return [];
  return db.prepare(`SELECT ${columns} FROM attendance_clock_events v
    WHERE visit_on BETWEEN ? AND ? AND revision=(SELECT max(revision) FROM attendance_clock_events h WHERE h.id=v.id)
    ORDER BY visit_on,check_in_at,id`).all(from,to).map(row=>visibleVisit(asVisit(row)));
}
export function readClockHistory(db:DatabaseSync,date:string):ClockVisit[]{
  if(shanghaiMinute(date,"00:00")===null)return invalid("请选择有效机构日期。");
  return db.prepare(`SELECT ${columns} FROM attendance_clock_events WHERE visit_on=? ORDER BY check_in_at,id,revision DESC`)
    .all(date).map(row=>visibleVisit(asVisit(row)));
}
function overlap(a: number,b: number|null,c: number,d: number|null) {
  const aEnd=b??Infinity,cEnd=d??Infinity;
  return (a<cEnd&&c<aEnd)||(b===null&&d===null);
}
export function clockChange(db: DatabaseSync, raw: unknown, studentIds: ReadonlySet<string>, now=Date.now()): ClockVisit {
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return invalid("到离校表单无效。");
  const change=raw as ClockChange;
  if(!uuid.test(change.id)||!uuid.test(change.requestId)||!studentIds.has(change.studentId)||shanghaiMinute(change.date,"00:00")===null||
    !Number.isSafeInteger(change.expectedRevision)||change.expectedRevision<0||
    !["arrival","departure","correction","cancel"].includes(change.kind))return invalid("到离校身份、日期或版本无效。");
  const reason=change.kind==="correction"||change.kind==="cancel"?change.reason:"";
  if(typeof reason!=="string"||reason.length>500||reason.includes("\0")||
    ((change.kind==="correction"||change.kind==="cancel")&&!reason.trim()))return invalid("请填写更正或撤销原因。");
  if(reason.trim().startsWith(backfillMarker))return invalid("更正原因包含保留前缀，请重新填写。");
  const supplied=change.kind==="correction"&&change.backfill!==undefined?backfillDetails(change.backfill):undefined;
  const requestReason=supplied?backfillMarker+JSON.stringify({reason:reason.trim(),details:supplied}):reason.trim();
  const digestFor=(storedReason:string)=>createHash("sha256").update(JSON.stringify({
    kind:change.kind,requestId:change.requestId,id:change.id,studentId:change.studentId,date:change.date,
    expectedRevision:change.expectedRevision,reason:storedReason,...(change.kind==="correction"?{inAt:change.inAt,outAt:change.outAt}:{}),
  })).digest("hex");
  const receipt=db.prepare("SELECT "+columns+",request_sha256 FROM attendance_clock_events WHERE request_id=?").get(change.requestId);
  if(receipt){
    const historyReason=String(receipt.reason);
    const payload=recordedBackfill(historyReason);
    // Replay inherited details from the committed receipt, never from a newer revision.
    const reasonForReplay=payload?.inherited&&!supplied&&payload.reason===requestReason?historyReason:requestReason;
    if(receipt.request_sha256!==digestFor(reasonForReplay))return conflict("相同请求已使用不同内容保存。");
    const {request_sha256:_,...row}=receipt;
    return visibleVisit(asVisit(row));
  }
  const rawPrior=db.prepare("SELECT "+columns+" FROM attendance_clock_events WHERE id=? ORDER BY revision DESC LIMIT 1").get(change.id);
  const prior=rawPrior?asVisit(rawPrior):null;
  if(!prior&&db.prepare("SELECT 1 FROM attendance_plans WHERE id=? UNION ALL SELECT 1 FROM attendance_group_visits WHERE id=? LIMIT 1")
    .get(change.id,change.id))return conflict("到离校身份与已有考勤重复。");
  if((prior?.revision??0)!==change.expectedRevision||(prior&&(prior.studentId!==change.studentId||prior.date!==change.date||prior.cancelled)))
    return conflict("到离校记录已变化，请重新读取。");
  if(change.kind==="arrival"&&prior||change.kind==="departure"&&(!prior||prior.outAt!==null)||change.kind==="cancel"&&!prior)
    return conflict("本次到离校状态已经变化。");
  const inAt=change.kind==="correction"?change.inAt:prior?.inAt??now;
  const outAt=change.kind==="departure"?now:change.kind==="correction"?change.outAt:prior?.outAt??null;
  if(!validStamp(inAt,change.date)||(outAt!==null&&(!validStamp(outAt,change.date)||outAt<inAt))||
    (change.kind!=="cancel"&&(inAt>now||outAt!==null&&outAt>now)))return invalid("请登记当日真实时间，离校不得早于到校或晚于当前时间。");
  const inherited=change.kind==="correction"&&!supplied&&prior?recordedBackfill(prior.reason)?.details:undefined;
  const backfill=supplied??inherited;
  if(backfill&&(outAt===null||outAt<=inAt||(backfill.studySeconds??0)*1000>outAt-inAt||(backfill.nonBillableMs??0)>outAt-inAt))
    return invalid(inherited?"更正后的在校时间无法容纳原学习或不计费时长。请核对时间，或在集中补录中明确更正时长。":
      "集中补录须核对完整时间，学习和不计费时长不能超过在校时长。");
  if(supplied){
    const groups=db.prepare(`SELECT slot,attendance_status AS status,check_in_at AS start,check_out_at AS end
      FROM attendance_group_visits WHERE student_id=? AND visit_on=? AND plan_state<>'withdrawn' AND attendance_status<>'pending'`)
      .all(change.studentId,change.date);
    if(groups.some(row=>(row.slot==="day"||attendanceHalfDays(change.date,"day",inAt,outAt).some(slot=>slot===row.slot))&&
      (row.status!=="attended"||!prior&&(row.start===null||overlap(inAt,outAt,Number(row.start),row.end===null?null:Number(row.end))))))
      return conflict("该时段已有分组考勤或请假、缺勤。请先核对原记录。");
  }
  if(change.kind!=="cancel"){
    const other=readClockVisits(db,change.date,change.date).filter(v=>!v.cancelled&&v.id!==change.id&&v.studentId===change.studentId);
    if(other.some(v=>overlap(inAt,outAt,v.inAt,v.outAt)))return conflict("该学生已有重叠到离校记录。请结束在校记录或更正时间。");
    // Existing timed precise attendance stays authoritative for the same real interval.
    const precise=db.prepare(`SELECT check_in_at AS start,check_out_at AS end FROM attendance_plans
      WHERE student_id=? AND status='attended' AND check_in_at>=? AND check_in_at<?`)
      .all(change.studentId,shanghaiMinute(change.date,"00:00"),shanghaiMinute(change.date,"00:00")!+86400000);
    if(precise.some(p=>overlap(inAt,outAt,Number(p.start),p.end===null?null:Number(p.end))))
      return conflict("已有重叠的精确签到。请使用原精确记录，或先核对两条记录的时间。");
  }
  const storedReason=inherited?backfillMarker+JSON.stringify({reason:requestReason,details:inherited,inherited:true}):requestReason;
  const visit={id:change.id,studentId:change.studentId,date:change.date,revision:change.expectedRevision+1,
    inAt,outAt,cancelled:change.kind==="cancel",reason:storedReason,savedAt:now};
  db.prepare("INSERT INTO attendance_clock_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(visit.id,visit.revision,visit.studentId,visit.date,
    change.requestId,digestFor(storedReason),change.kind,visit.inAt,visit.outAt,Number(visit.cancelled),visit.reason,visit.savedAt);
  return visibleVisit(visit);
}
export function verifyClockEvents(db: DatabaseSync, studentIds: ReadonlySet<string>) {
  const fail=()=>{throw new WorkspaceFault("recovery","到离校历史身份或修订不一致。");};
  const rows=db.prepare("SELECT "+columns+",action,request_id,request_sha256 FROM attendance_clock_events ORDER BY id,revision").all();
  let prior:ClockVisit|undefined;
  for(const row of rows){
    const value=asVisit(row);
    const old=prior?.id===value.id?prior:undefined;
    const action=String(row.action) as ClockChange["kind"];
    const payload=recordedBackfill(value.reason);
    const inherited=payload?.inherited===true;
    const reconstructed={kind:action,requestId:row.request_id,id:value.id,studentId:value.studentId,date:value.date,expectedRevision:value.revision-1,
      reason:value.reason,...(action==="correction"?{inAt:value.inAt,outAt:value.outAt}:{})};
    const digest=createHash("sha256").update(JSON.stringify(reconstructed)).digest("hex");
    if(!studentIds.has(value.studentId)||!uuid.test(value.id)||!uuid.test(String(row.request_id))||digest!==row.request_sha256||
      !validStamp(value.inAt,value.date)||value.outAt!==null&&(!validStamp(value.outAt,value.date)||value.outAt<value.inAt)||
      value.revision!==(old?.revision??0)+1||old&&(old.cancelled||old.studentId!==value.studentId||old.date!==value.date)||
      value.cancelled!==(action==="cancel")||
      inherited&&(action!=="correction"||!old||JSON.stringify(payload!.details)!==JSON.stringify(recordedBackfill(old.reason)?.details)||
        value.outAt===null||value.outAt<=value.inAt||(payload!.details.studySeconds??0)*1000>value.outAt-value.inAt||
        (payload!.details.nonBillableMs??0)>value.outAt-value.inAt)||
      action==="arrival"&&(old||value.inAt!==value.savedAt||value.outAt!==null)||
      action==="departure"&&(!old||old.outAt!==null||old.inAt!==value.inAt||value.outAt!==value.savedAt)||
      action==="cancel"&&(!old||old.inAt!==value.inAt||old.outAt!==value.outAt))fail();
    prior=value;
  }
}
