import {createHash} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {blankReportIdentity,reportBodyLimit,reportCategories,reportSourceLabels,reportTemplateVersion,reportTypes,validReportDate,
  type ReportCandidate,type ReportDay,type ReportDraft,type ReportIdentity,type ReportItem,type ReportListing,type ReportNumbers,
  type ReportRef,type ReportRevision,type ReportSave,type ReportSettings,type ReportSlot,type ReportTemplateItem,type ReportType} from "./daily-report-model";
import {planObject} from "./study-plans";
import {WorkspaceFault} from "./workspace-fault";

const invalid=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const conflict=(message:string):never=>{throw new WorkspaceFault("conflict",message);};
const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function text(value:unknown,limit:number):string{
  if(typeof value!=="string"||value.length>limit||/[\0\uD800-\uDFFF]/u.test(value))return invalid("日报字段过长或含无效字符。");
  return value;
}
function line(value:unknown,limit:number):string{
  const result=text(value,limit);
  if(/[\r\n]/.test(result))return invalid("请在单行字段内填写内容。");
  return result;
}
function list(value:unknown,limit:number):unknown[]{
  return Array.isArray(value)&&value.length<=limit?value:invalid("日报条目过多或格式无效。");
}
function version(value:unknown):number{
  return typeof value==="number"&&Number.isSafeInteger(value)&&value>=0&&value<Number.MAX_SAFE_INTEGER?value:invalid("日报修订编号无效。");
}
function request(value:unknown):string{
  return typeof value==="string"&&uuid.test(value)?value:invalid("日报保存请求无效。");
}
function reportDate(value:unknown):string{
  return validReportDate(value)?value:invalid("请选择有效的上海机构日期。");
}
function identity(value:unknown):ReportIdentity{
  const x=planObject(value);
  return {campus:line(x.campus,50),role:line(x.role,50),teacher:line(x.teacher,50)};
}
function unique<T>(rows:T[],key:(row:T)=>string):T[]{
  if(new Set(rows.map(key)).size!==rows.length)return invalid("日报条目身份重复。");
  return rows;
}
function known<T extends string>(value:unknown,choices:readonly T[]):T{
  if(typeof value!=="string"||!choices.includes(value as T))return invalid("日报选项无效。");
  return value as T;
}
function bool(value:unknown):boolean{
  return typeof value==="boolean"?value:invalid("日报选项无效。");
}
function items(value:unknown):ReportTemplateItem[]{
  return unique(list(value,80).map(raw=>{
    const x=planObject(raw),item={id:request(x.id),category:known(x.category,reportCategories),text:text(x.text,800),enabled:bool(x.enabled)};
    if(!item.text.trim())return invalid("请输入常用事项正文。");
    return item;
  }),row=>row.id);
}
function ref(value:unknown):ReportRef{
  const x=planObject(value),id=line(x.id,180),revision=line(x.revision,80);
  if(!id||!revision)return invalid("日报来源身份无效。");
  return {kind:known(x.kind,Object.keys(reportSourceLabels) as ReportRef["kind"][]),id,revision,
    studentIds:[...new Set(list(x.studentIds,100).map(request))]};
}
export const reportReferenceKey=(value:ReportRef)=>value.kind+"/"+value.id;
function sourceStudents(draft:ReportDraft):string[]{
  return [...new Set([...draft.attendanceRefs,...draft.slots.flatMap(slot=>slot.items.flatMap(item=>item.ref?[item.ref]:[]))]
    .flatMap(item=>item.studentIds))];
}
function numbers(value:unknown):ReportNumbers{
  const x=planObject(value);
  return {expected:line(x.expected,20),actual:line(x.actual,20),rate:line(x.rate,20)};
}
function reportDraft(value:unknown):ReportDraft{
  const x=planObject(value),attendance=planObject(x.attendance);
  if(x.templateVersion!==reportTemplateVersion)return invalid("当前日报模板版本不可用。");
  const entry=(raw:unknown):ReportItem=>{
    const y=planObject(raw);
    return {id:request(y.id),text:text(y.text,3000),state:known(y.state,["ready","review"]),
      ...(y.ref===undefined?{}:{ref:ref(y.ref)})};
  };
  const slots=unique(list(x.slots,16).map((raw):ReportSlot=>{
    const y=planObject(raw),id=line(y.id,64);
    if(!/^[a-z0-9-]+$/.test(id))return invalid("日报时段身份无效。");
    return {id,time:line(y.time,32),half:known(y.half,["am","pm"]),items:list(y.items,32).map(entry)};
  }),row=>row.id);
  const allItems=unique(slots.flatMap(slot=>slot.items),row=>row.id);
  unique(allItems.flatMap(item=>item.ref&&item.ref.kind!=="library"?[item.ref]:[]),reportReferenceKey);
  const result:ReportDraft={type:known(x.type,Object.keys(reportTypes) as ReportType[]),templateVersion:reportTemplateVersion,
    settingsRevision:version(x.settingsRevision),identity:identity(x.identity),monthWeek:line(x.monthWeek,50),
    studentCount:line(x.studentCount,20),slots,attendance:{am:numbers(attendance.am),pm:numbers(attendance.pm),day:numbers(attendance.day)},
    attendanceRefs:unique(list(x.attendanceRefs,320).map(ref),reportReferenceKey),todayLessons:line(x.todayLessons,30),
    monthLessons:line(x.monthLessons,30),summary:text(x.summary,5000),plan:text(x.plan,5000),nextWeek:bool(x.nextWeek)};
  if(Buffer.byteLength(JSON.stringify(result))>128*1024)return invalid("日报内容或来源过多，请减少未使用的条目。");
  return result;
}
function change(value:unknown):ReportSave{
  const x=planObject(value),requestId=request(x.requestId),expectedRevision=version(x.expectedRevision);
  if(x.kind==="settings")return {kind:"settings",requestId,expectedRevision,identity:identity(x.identity),items:items(x.items)};
  if(x.kind!=="report")return invalid("日报操作无效。");
  const body=text(x.body,reportBodyLimit),state=known(x.state,["draft","confirmed"] as const);
  if(state==="confirmed"&&!body.trim())return invalid("请填写最终正文后确认留档。");
  return {kind:"report",requestId,expectedRevision,date:reportDate(x.date),state,draft:reportDraft(x.draft),body,
    origin:known(x.origin,["composed","pasted"])};
}
const revisionFields="report_on,revision,state,draft_json,body,origin,saved_at,confirmed_at";
function fromRow(row:Record<string,unknown>):ReportRevision{
  return {date:String(row.report_on),revision:Number(row.revision),state:row.state as ReportRevision["state"],
    draft:JSON.parse(String(row.draft_json)),body:String(row.body),origin:row.origin as ReportRevision["origin"],
    savedAt:Number(row.saved_at),confirmedAt:row.confirmed_at===null?null:Number(row.confirmed_at)};
}
function settingsRow(row:Record<string,unknown>):ReportSettings{
  return {revision:Number(row.revision),identity:JSON.parse(String(row.identity_json)),items:JSON.parse(String(row.items_json))};
}
export function readReportSettings(db:DatabaseSync):ReportSettings{
  const row=db.prepare("SELECT revision,identity_json,items_json FROM daily_report_settings ORDER BY revision DESC LIMIT 1").get();
  return row?settingsRow(row):{revision:0,identity:blankReportIdentity(),items:[]};
}
export function readReportDay(db:DatabaseSync,date:unknown):ReportDay{
  return {settings:readReportSettings(db),history:db.prepare("SELECT "+revisionFields+
    " FROM daily_report_revisions WHERE report_on=? ORDER BY revision DESC").all(reportDate(date)).map(fromRow)};
}
export function listReportDays(db:DatabaseSync,from:unknown,to:unknown):ReportListing[]{
  const a=reportDate(from),b=reportDate(to);
  if(a>b)return invalid("历史筛选起日须早于或等于止日。");
  return db.prepare(`SELECT report_on,revision,state,template_kind,saved_at,
    (SELECT max(c.revision) FROM daily_report_revisions c WHERE c.report_on=r.report_on AND c.state='confirmed') AS confirmed
    FROM daily_report_revisions r WHERE report_on BETWEEN ? AND ?
    AND revision=(SELECT max(v.revision) FROM daily_report_revisions v WHERE v.report_on=r.report_on)
    ORDER BY report_on DESC`).all(a,b).map(row=>({date:String(row.report_on),revision:Number(row.revision),
      type:row.template_kind as ReportType,state:row.state as ReportListing["state"],savedAt:Number(row.saved_at),
      confirmedRevision:row.confirmed===null?null:Number(row.confirmed)}));
}
export function lastReportOfType(db:DatabaseSync,date:unknown,type:unknown):ReportRevision|null{
  const kind=known(type,Object.keys(reportTypes) as ReportType[]);
  const row=db.prepare("SELECT "+revisionFields+" FROM daily_report_revisions WHERE report_on<? AND template_kind=?"+
    " AND state='confirmed' ORDER BY report_on DESC,revision DESC LIMIT 1").get(reportDate(date),kind);
  return row?fromRow(row):null;
}
export function reportStudentReferences(db:DatabaseSync,date:unknown,studentId:unknown):ReportCandidate[]{
  const student=request(studentId);
  if(!db.prepare("SELECT 1 FROM students WHERE id=?").get(student))return invalid("找不到该学生。");
  const rows=db.prepare(`SELECT ${revisionFields} FROM daily_report_revisions r WHERE report_on<? AND state='confirmed'
    AND revision=(SELECT max(c.revision) FROM daily_report_revisions c WHERE c.report_on=r.report_on AND c.state='confirmed')
    AND EXISTS (SELECT 1 FROM json_each(r.draft_json,'$.slots') s,json_each(s.value,'$.items') i,
     json_each(i.value,'$.ref.studentIds') j WHERE j.value=? AND json_extract(i.value,'$.state')='ready')
    ORDER BY report_on DESC LIMIT 15`).all(reportDate(date),student).map(fromRow);
  return rows.flatMap(row=>row.draft.slots.flatMap(slot=>slot.items.flatMap(item=>item.state==="ready"&&item.ref?.studentIds.includes(student)
    ?[{ref:{kind:"history" as const,id:row.date+"/"+item.id,revision:String(row.revision),studentIds:[student]},
      status:row.date+" · 历史参考",text:item.text}]:[]))).slice(0,20);
}

export function writeReport(db:DatabaseSync,raw:unknown,now=Date.now()):ReportRevision|ReportSettings{
  const input=change(raw),sha=digest(input);
  if(input.kind==="settings"){
    const replay=db.prepare("SELECT * FROM daily_report_settings WHERE request_id=?").get(input.requestId);
    if(replay){
      if(replay.request_sha256!==sha)return conflict("已有同编号的不同设置请求。");
      return settingsRow(replay);
    }
    if(readReportSettings(db).revision!==input.expectedRevision)return conflict("本机日报设置已更新，请重新读取。");
    const revision=input.expectedRevision+1;
    db.prepare("INSERT INTO daily_report_settings VALUES (?,?,?,?,?,?)")
      .run(revision,input.requestId,sha,JSON.stringify(input.identity),JSON.stringify(input.items),now);
    return {revision,identity:input.identity,items:input.items};
  }
  const replay=db.prepare("SELECT * FROM daily_report_revisions WHERE request_id=?").get(input.requestId);
  if(replay){
    if(replay.request_sha256!==sha)return conflict("已有同编号的不同日报请求。");
    return fromRow(replay);
  }
  const current=Number(db.prepare("SELECT max(revision) AS revision FROM daily_report_revisions WHERE report_on=?").get(input.date)?.revision??0);
  if(current!==input.expectedRevision)return conflict("该日日报已有新版本，请重新读取。");
  const settings=input.draft.settingsRevision||null;
  if(settings!==null&&!db.prepare("SELECT 1 FROM daily_report_settings WHERE revision=?").get(settings))
    return conflict("关联的日报模板设置版本不存在，请重新读取。");
  if(input.state==="confirmed"&&input.draft.slots.some(slot=>slot.items.some(item=>item.state==="review")))
    return invalid("请先确认或移除待核对事项。");
  if(input.state==="confirmed"&&input.origin==="composed"&&Object.values(input.draft.identity).some(field=>!field.trim()))
    return invalid("请补全本次汇报身份，再确认留档。");
  const student=db.prepare("SELECT 1 FROM students WHERE id=?");
  if(sourceStudents(input.draft).some(id=>!student.get(id)))return invalid("日报来源存在不属于当前档案的学生。");
  const revision=current+1,confirmedAt=input.state==="confirmed"?now:null;
  db.prepare("INSERT INTO daily_report_revisions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run(input.date,revision,input.requestId,sha,
    input.state,input.draft.type,input.draft.templateVersion,settings,JSON.stringify(input.draft),input.body,input.origin,now,confirmedAt);
  return {date:input.date,revision,state:input.state,draft:input.draft,body:input.body,origin:input.origin,savedAt:now,confirmedAt};
}

export function verifyReportStructure(db:DatabaseSync):void{
  const malformed=()=>{throw new WorkspaceFault("recovery","每日日报历史、正文或模板身份不一致。");};
  let settings=0;
  const timestamp=(value:unknown)=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0&&Number.isFinite(new Date(value).getTime());
  try{
    for(const row of db.prepare("SELECT * FROM daily_report_settings ORDER BY revision").iterate()){
      const x=settingsRow(row),input=change({kind:"settings",requestId:row.request_id,expectedRevision:settings,identity:x.identity,items:x.items});
      if(x.revision!==++settings||!timestamp(row.saved_at)||digest(input)!==row.request_sha256||
        JSON.stringify(x.identity)!==row.identity_json||JSON.stringify(x.items)!==row.items_json)malformed();
    }
    let date="",number=0;
    const students=new Set(db.prepare("SELECT id FROM students").all().map(r=>r.id));
    for(const row of db.prepare("SELECT * FROM daily_report_revisions ORDER BY report_on,revision").iterate()){
      const r=fromRow(row);
      if(r.date!==date){date=r.date;number=0;}
      const input=change({kind:"report",requestId:row.request_id,expectedRevision:number,date:r.date,state:r.state,draft:r.draft,body:r.body,origin:r.origin});
      const d=r.draft;
      if(r.revision!==++number||digest(input)!==row.request_sha256||!timestamp(r.savedAt)||(r.state==="confirmed"&&r.confirmedAt!==r.savedAt)||
        d.type!==row.template_kind||d.templateVersion!==row.template_version||(d.settingsRevision||null)!==row.settings_revision||
        JSON.stringify((input as Extract<ReportSave,{kind:"report"}>).draft)!==row.draft_json||
        sourceStudents(d).some(id=>!students.has(id)))malformed();
    }
  }catch{malformed();}
}
