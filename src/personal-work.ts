import {createHash} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {shanghaiMinute,shanghaiParts,shiftDate,weekday} from "./schedule-calendar";
import {defaultPersonalWeek,isPersonalDate,isPersonalShift,plannedPunchTime,punchKeys,type PersonalChange,type PersonalDay,type PersonalOverride,
  type PersonalPunch,type PersonalShift,type PersonalWeek,type PunchKey,type PunchMode} from "./personal-work-model";
import {WorkspaceFault} from "./workspace-fault";
import {planObject} from "./study-plans";

export const personalWorkSchema=[
  ["personal_shift_revisions","table",`CREATE TABLE personal_shift_revisions (
    scope TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0), effective_on TEXT NOT NULL,
    request_id TEXT NOT NULL UNIQUE, request_sha256 TEXT NOT NULL,
    config_json TEXT NOT NULL CHECK(json_valid(config_json) AND json_type(config_json)='object'),
    registered_at INTEGER NOT NULL, PRIMARY KEY(scope,revision)
  ) STRICT`],
  ["personal_punch_revisions","table",`CREATE TABLE personal_punch_revisions (
    punch_on TEXT NOT NULL, punch_key TEXT NOT NULL CHECK(punch_key IN ('amIn','amOut','pmIn','pmOut')),
    revision INTEGER NOT NULL CHECK(revision>0), request_id TEXT NOT NULL UNIQUE, request_sha256 TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('now','backfill','revoke')), planned_at INTEGER NOT NULL, actual_at INTEGER,
    registered_at INTEGER NOT NULL, CHECK((mode='revoke')=(actual_at IS NULL)),
    PRIMARY KEY(punch_on,punch_key,revision)
  ) STRICT`],
] as const;
export const personalWorkTables=personalWorkSchema.map(row=>row[0]);
export const personalWorkIndexes=personalWorkTables.flatMap(name=>["sqlite_autoindex_"+name+"_1","sqlite_autoindex_"+name+"_2"]);
const invalid=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const conflict=(message:string):never=>{throw new WorkspaceFault("conflict",message);};
const hash=(value:PersonalChange)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const weekDefault=():PersonalWeek=>({revision:0,effectiveOn:"",shifts:[...defaultPersonalWeek],weekendPunches:false});
const overrideDefault:PersonalOverride={revision:0,shift:null};
const modes:PunchMode[]=["now","backfill","revoke"];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const timestamp=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0&&x<253402300800000;
function day(value:unknown):string{
  return isPersonalDate(value)?value:invalid("请选择有效的上海日期。");
}
function change(value:unknown):PersonalChange{
  const x=planObject(value),requestId=x.requestId,expectedRevision=x.expectedRevision;
  if(typeof requestId!=="string"||!uuid.test(requestId)||typeof expectedRevision!=="number"||
    !Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER)
    return invalid("班次或打卡请求编号无效。");
  if(x.kind==="week"){
    if(!Array.isArray(x.shifts)||x.shifts.length!==7||!x.shifts.every(isPersonalShift)||typeof x.weekendPunches!=="boolean")
      return invalid("请选择一周七天的班次和周末打卡设置。");
    return {kind:"week",requestId,expectedRevision,shifts:x.shifts,weekendPunches:x.weekendPunches};
  }
  const date=day(x.date);
  if(x.kind==="override"){
    if(x.shift!==null&&!isPersonalShift(x.shift))return invalid("请选择有效的临时班次。");
    return {kind:"override",requestId,expectedRevision,date,shift:x.shift};
  }
  if(x.kind!=="punch"||!punchKeys.includes(x.key as PunchKey)||!modes.includes(x.mode as PunchMode)||!timestamp(x.plannedAt))
    return invalid("打卡请求无效。");
  const mode=x.mode as PunchMode;
  if(mode==="backfill"&&(typeof x.actualTime!=="string"||shanghaiMinute(date,x.actualTime)===null))
    return invalid("请填写该日实际打卡时刻。");
  return {kind:"punch",requestId,expectedRevision,date,key:x.key as PunchKey,mode,plannedAt:x.plannedAt,
    ...(mode==="backfill"?{actualTime:x.actualTime as string}:{})};
}
function weekRow(row?:Record<string,unknown>):PersonalWeek{
  if(!row)return weekDefault();
  const {shifts,weekendPunches}=JSON.parse(String(row.config_json)) as Pick<PersonalWeek,"shifts"|"weekendPunches">;
  return {revision:Number(row.revision),effectiveOn:String(row.effective_on),shifts,weekendPunches};
}
function overrideRow(row?:Record<string,unknown>):PersonalOverride{
  if(!row)return overrideDefault;
  return {revision:Number(row.revision),shift:JSON.parse(String(row.config_json)).shift};
}
function punchRow(row:Record<string,unknown>):PersonalPunch{
  return {date:String(row.punch_on),key:row.punch_key as PunchKey,revision:Number(row.revision),mode:row.mode as PunchMode,
    plannedAt:Number(row.planned_at),actualAt:row.actual_at===null?null:Number(row.actual_at),registeredAt:Number(row.registered_at)};
}
export function personalShiftFor(db:DatabaseSync,date:string):{shift:PersonalShift;weekendPunches:boolean}{
  const weekly=weekRow(db.prepare("SELECT * FROM personal_shift_revisions WHERE scope='' AND effective_on<=? ORDER BY revision DESC LIMIT 1").get(date));
  const override=overrideRow(db.prepare("SELECT * FROM personal_shift_revisions WHERE scope=? ORDER BY revision DESC LIMIT 1").get(date));
  return {shift:override.shift??weekly.shifts[(weekday(date)+6)%7],weekendPunches:weekly.weekendPunches};
}
export function readPersonalDay(db:DatabaseSync,on:unknown):PersonalDay{
  const date=day(on),plan=personalShiftFor(db,date);
  const history=db.prepare("SELECT * FROM personal_punch_revisions WHERE punch_on=? ORDER BY revision DESC").all(date).map(punchRow);
  const slots=punchKeys.flatMap(key=>{
    const configured=plannedPunchTime(date,plan.shift,plan.weekendPunches,key);
    const records=history.filter(row=>row.key===key);
    const plannedAt=records[0]?.plannedAt??configured;
    return plannedAt!==null?[{key,plannedAt,history:records,active:configured!==null}]:[];
  });
  return {date,...plan,slots,
    weekly:weekRow(db.prepare("SELECT * FROM personal_shift_revisions WHERE scope='' ORDER BY revision DESC LIMIT 1").get()),
    override:overrideRow(db.prepare("SELECT * FROM personal_shift_revisions WHERE scope=? ORDER BY revision DESC LIMIT 1").get(date))};
}
export function writePersonalWork(db:DatabaseSync,value:unknown,now=Date.now()):null{
  const input=change(value),sha=hash(input),today=shanghaiParts(now).date;
  if(input.kind==="punch"){
    const replay=db.prepare("SELECT request_sha256 FROM personal_punch_revisions WHERE request_id=?").get(input.requestId);
    if(replay)return replay.request_sha256===sha?null:conflict("该请求已用于其他打卡内容。");
    const slot=readPersonalDay(db,input.date).slots.find(row=>row.key===input.key),previous=slot?.history[0];
    if(!slot||slot.plannedAt!==input.plannedAt||(previous?.revision??0)!==input.expectedRevision)
      return conflict("当天班次或打卡状态已变化，请重新读取。");
    if(input.mode==="revoke"&&(!previous||previous.actualAt===null))return conflict("当前没有可撤销的确认。");
    if(input.mode!=="revoke"&&(!slot.active&&!previous||previous?.actualAt!=null))return conflict("请先核对当前打卡状态。");
    if(input.mode==="now"&&input.date!==today)return invalid("只能确认今天的当前时刻；历史请补记。");
    const actualAt=input.mode==="revoke"?null:input.mode==="now"?now:shanghaiMinute(input.date,input.actualTime);
    if(input.mode!=="revoke"&&(actualAt===null||actualAt>now))return invalid("实际打卡时间不能在未来。");
    db.prepare("INSERT INTO personal_punch_revisions VALUES (?,?,?,?,?,?,?,?,?)").run(input.date,input.key,input.expectedRevision+1,
      input.requestId,sha,input.mode,input.plannedAt,actualAt,now);
    return null;
  }
  const replay=db.prepare("SELECT request_sha256 FROM personal_shift_revisions WHERE request_id=?").get(input.requestId);
  if(replay)return replay.request_sha256===sha?null:conflict("该请求已用于其他班次内容。");
  if(input.kind==="override"&&input.date<today)return invalid("历史班次保留原值，历史打卡可补记。");
  const scope=input.kind==="week"?"":input.date;
  const last=Number(db.prepare("SELECT max(revision) AS rev FROM personal_shift_revisions WHERE scope=?").get(scope)?.rev??0);
  if(last!==input.expectedRevision)return conflict("班次设置已变化，请重新读取。");
  const effective=input.kind==="week"?shiftDate(today,1):input.date;
  const latest=db.prepare("SELECT effective_on FROM personal_shift_revisions WHERE scope=? ORDER BY revision DESC LIMIT 1").get(scope);
  if(latest&&effective<String(latest.effective_on))return conflict("系统日期早于已有班次修订，请核对当前日期。");
  const config=input.kind==="week"?{shifts:input.shifts,weekendPunches:input.weekendPunches}:{shift:input.shift};
  db.prepare("INSERT INTO personal_shift_revisions VALUES (?,?,?,?,?,?,?)").run(scope,last+1,effective,input.requestId,sha,JSON.stringify(config),now);
  return null;
}
export function writePersonalWorkRequest(db:DatabaseSync,raw:unknown,now=Date.now()):null{
  const input=planObject(raw);
  if(input.kind!=="punchBatch")return writePersonalWork(db,input,now);
  if(!Array.isArray(input.punches)||!input.punches.length||input.punches.length>28)
    return invalid("请选择一至二十八个实际打卡时刻。");
  const punches=input.punches.map(change);
  if(!punches.every(v=>v.kind==="punch"&&v.mode==="backfill")||
    new Set(punches.map(v=>v.kind==="punch"?v.date+"/"+v.key:null)).size!==punches.length)
    return invalid("集中补记只能保存不同的实际打卡时刻。");
  for(const punch of punches)writePersonalWork(db,punch,now);
  return null;
}
export function verifyPersonalWork(db:DatabaseSync):void{
  const fail=()=>{throw new WorkspaceFault("recovery","个人班次或打卡历史不一致。");};
  try{
    let scope:string|undefined,rev=0,lastEffective="";
    for(const row of db.prepare("SELECT * FROM personal_shift_revisions ORDER BY scope,revision").iterate()){
      if(scope!==row.scope){scope=String(row.scope);rev=0;lastEffective="";}
      const config=JSON.parse(String(row.config_json)),registered=row.registered_at;
      const input=change({...config,kind:scope?"override":"week",requestId:row.request_id,expectedRevision:rev,date:scope});
      const expected=input.kind==="week"&&timestamp(registered)?shiftDate(shanghaiParts(registered).date,1):scope;
      const canonical=input.kind==="week"?{shifts:input.shifts,weekendPunches:input.weekendPunches}:
        {shift:(input as Extract<PersonalChange,{kind:"override"}>).shift};
      if(!timestamp(registered)||++rev!==row.revision||hash(input)!==row.request_sha256||row.effective_on!==expected||
        JSON.stringify(canonical)!==row.config_json||
        typeof row.effective_on!=="string"||row.effective_on<lastEffective||!isPersonalDate(row.effective_on)||
        input.kind==="override"&&input.date<shanghaiParts(registered).date)fail();
      lastEffective=String(row.effective_on);
    }
    let previous:PersonalPunch|undefined;
    for(const row of db.prepare("SELECT * FROM personal_punch_revisions ORDER BY punch_on,punch_key,revision").iterate()){
      const entry=punchRow(row);
      if(previous?.date!==entry.date||previous.key!==entry.key)previous=undefined;
      const input=change({kind:"punch",requestId:row.request_id,expectedRevision:previous?.revision??0,date:entry.date,key:entry.key,
        mode:entry.mode,plannedAt:entry.plannedAt,actualTime:entry.mode==="backfill"&&entry.actualAt!==null?shanghaiParts(entry.actualAt).time:undefined});
      if(entry.revision!==(previous?.revision??0)+1||hash(input)!==row.request_sha256||
        !timestamp(entry.registeredAt)||shanghaiParts(entry.plannedAt).date!==entry.date||
        previous&&entry.plannedAt!==previous.plannedAt||
        (entry.mode==="revoke"?previous?.actualAt==null||entry.actualAt!==null:
          previous?.actualAt!=null||entry.actualAt===null||!timestamp(entry.actualAt)||entry.actualAt>entry.registeredAt||
          shanghaiParts(entry.actualAt).date!==entry.date||entry.mode==="now"&&entry.actualAt!==entry.registeredAt))fail();
      previous=entry;
    }
  }catch{fail();}
}
