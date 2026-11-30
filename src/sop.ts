import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { mondayOf, shanghaiMinute, shanghaiParts, shiftDate, weekRange } from "./schedule-calendar";
import { WorkspaceFault } from "./workspace-fault";
import {
  emptySopText, newSopTask, sopLinks, sopStates, sopSummaryLabels,
  type SopDefinition, type SopDraft, type SopFacts, type SopMetric, type SopSource, type SopState,
  type SopSummary, type SopSummaryText, type SopTask, type SopTaskInput, type SopTemplate, type SopTemplateImport, type SopTemplateTask, type SopWeek,
} from "./sop-model";

export const sopTemplateLimit = 128 * 1024;
const taskLimit = 100;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha256 = /^[a-f0-9]{64}$/;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const invalid = (message:string):never => { throw new WorkspaceFault("invalid",message); };
const conflict = (message:string):never => { throw new WorkspaceFault("conflict",message); };
const digest = (data:string | Buffer) => createHash("sha256").update(data).digest("hex");
const fingerprint = (data:unknown) => digest(JSON.stringify(data));

function object(value:unknown):Record<string,unknown> {
  if(!value||typeof value!=="object"||Array.isArray(value))return invalid("督学工作流请求格式无效。");
  return value as Record<string,unknown>;
}
function text(value:unknown, limit:number, required=false):string {
  if(typeof value!=="string"||value.length>limit||value.includes("\0")||(required&&!value.trim()))return invalid("督学任务文字为空、过长或无效。");
  return value.trim();
}
function integer(value:unknown,min:number,max:number):number {
  if(typeof value!=="number"||!Number.isSafeInteger(value)||value<min||value>max)return invalid("督学任务数量或修订编号无效。");
  return value;
}
function id(value:unknown):string {
  if(typeof value!=="string"||!uuid.test(value))return invalid("督学任务或请求编号无效。");
  return value;
}
function day(value:unknown):string {
  if(typeof value!=="string"||shanghaiMinute(value,"00:00")===null)return invalid("请选择有效的机构日期。");
  return value;
}
export function sopWeekStart(value:unknown):string {
  const start=day(value);
  if(!weekRange(start))return invalid("请选择机构周的周一。");
  return start;
}
function time(value:unknown):string {
  if(typeof value!=="string"||(value!==""&&!clock.test(value)))return invalid("请选择有效时刻，或保留为空。");
  return value;
}
function sha(value:unknown):string {
  if(typeof value!=="string"||!sha256.test(value))return invalid("督学记录摘要无效。");
  return value;
}
const quantity = (value:unknown) => value===null?null:integer(value,0,100000);
function definition(raw:Record<string,unknown>):SopDefinition {
  const start=time(raw.start),end=time(raw.end);
  if(Boolean(start)!==Boolean(end)||(start&&start>=end))invalid("计划时段须同时填写起止时间，结束晚于开始。也可只填时段文字。");
  const link=raw.link;
  if(typeof link!=="string"||(link!==""&&!Object.hasOwn(sopLinks,link)))return invalid("请选择已有业务入口。");
  if(!Array.isArray(raw.metrics)||raw.metrics.length>8)return invalid("每项任务最多设置八项数量指标。");
  const metrics:SopMetric[]=raw.metrics.map(row=>{
    const item=object(row),requiredMin=quantity(item.requiredMin),requiredMax=quantity(item.requiredMax);
    if(requiredMax!==null&&(requiredMin===null||requiredMax<requiredMin))invalid("机构数量范围无效。");
    return {label:text(item.label,48,true),unit:text(item.unit,16,true),requiredMin,requiredMax};
  });
  if(new Set(metrics.map(item=>item.label)).size!==metrics.length)invalid("同一任务的数量指标名称不能重复。");
  return {title:text(raw.title,100,true),description:text(raw.description,2000),deliverable:text(raw.deliverable,1200),
    timeLabel:text(raw.timeLabel,48),start,end,link:link as SopDefinition["link"],metrics};
}
function templates(value:unknown):SopTemplateTask[] {
  if(!Array.isArray(value)||value.length>taskLimit||Buffer.byteLength(JSON.stringify(value))>sopTemplateLimit)
    return invalid("模板最多 100 项，文件或内容不可超过 128 KiB。");
  const ids=new Set<string>();
  return value.map(raw=>{
    const row=object(raw),key=id(row.id);
    if(ids.has(key)||typeof row.enabled!=="boolean")return invalid("模板有重复任务或无效的启用状态。");
    ids.add(key);
    return {id:key,day:integer(row.day,0,6),enabled:row.enabled,...definition(row)};
  });
}
export function parseSopTemplate(bytes:Buffer):SopTemplateImport {
  if(bytes.length>sopTemplateLimit)return invalid("模板文件不可超过 128 KiB。");
  let parsed:unknown;
  try { parsed=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)); }
  catch { return invalid("请选择有效的 UTF-8 督学模板 JSON。"); }
  const content=object(parsed);
  if(content.schema!==1||content.kind!=="supervisor-sop-template")return invalid("这不是受支持的督学模板文件。");
  return {tasks:templates(content.tasks),sourceSha256:digest(bytes)};
}
export function sopTemplateBytes(template:SopTemplate):string {
  if(!template.revision)invalid("请先保存固定模板。");
  const content=JSON.stringify({kind:"supervisor-sop-template",schema:1,tasks:template.tasks},null,2)+"\n";
  if(Buffer.byteLength(content)>sopTemplateLimit)return JSON.stringify({kind:"supervisor-sop-template",schema:1,tasks:template.tasks});
  return content;
}

type TemplateRow = {revision:number; effective_week:string; source_sha256:string|null; tasks_json:string};
function readTemplate(db:DatabaseSync, until?:string):SopTemplate {
  const row=(until===undefined
    ? db.prepare("SELECT * FROM sop_template_revisions ORDER BY revision DESC LIMIT 1").get()
    : db.prepare("SELECT * FROM sop_template_revisions WHERE effective_week<=? ORDER BY effective_week DESC,revision DESC LIMIT 1").get(until)) as TemplateRow|undefined;
  return row?{revision:row.revision,effectiveWeek:row.effective_week,sourceSha256:row.source_sha256,tasks:JSON.parse(row.tasks_json)}
    : {revision:0,effectiveWeek:"",sourceSha256:null,tasks:[]};
}
const taskSelect = `SELECT t.id,t.origin,t.initial_json,e.revision,e.snapshot_json,e.changed_at
  FROM sop_week_tasks t LEFT JOIN sop_task_events e
  ON e.task_id=t.id AND e.revision=(SELECT max(k.revision) FROM sop_task_events k WHERE k.task_id=t.id)
  WHERE t.week_start=?`;
type TaskRow={id:string;origin:SopTask["origin"];initial_json:string;revision:number|null;snapshot_json:string|null;changed_at:number|null};
function taskRecord(raw:unknown):SopTask {
  const row=raw as TaskRow;
  return {...JSON.parse(row.snapshot_json??row.initial_json) as SopTaskInput,id:row.id,origin:row.origin,
    revision:row.revision??0,changedAt:row.changed_at};
}
type SummaryRow={revision:number;source_digest:string;facts_json:string;text_json:string;saved_at:number};
function summaryRecord(raw:unknown):SopSummary {
  const row=raw as SummaryRow;
  return {revision:row.revision,sourceDigest:row.source_digest,facts:JSON.parse(row.facts_json),text:JSON.parse(row.text_json),savedAt:row.saved_at};
}
export function readSopWeek(db:DatabaseSync, raw:unknown):SopWeek {
  const week=sopWeekStart(raw);
  const saved=db.prepare("SELECT template_revision FROM sop_weeks WHERE week_start=?").get(week);
  const applicable=readTemplate(db,week);
  const tasks=db.prepare(taskSelect+" ORDER BY t.rowid").all(week).map(taskRecord)
    .sort((a,b)=>a.scheduledOn.localeCompare(b.scheduledOn)||(a.start||"24:00").localeCompare(b.start||"24:00"));
  return {week,enabled:Boolean(saved),templateRevision:(saved?.template_revision as number|undefined)??null,
    applicableTemplate:{revision:applicable.revision,count:applicable.tasks.filter(task=>task.enabled).length},
    template:readTemplate(db),tasks,summaries:db.prepare("SELECT * FROM sop_week_summaries WHERE week_start=? ORDER BY revision DESC").all(week).map(summaryRecord)};
}
function taskInput(raw:unknown,week:string,now:number,prior?:SopTask):SopTaskInput {
  const row=object(raw),scheduledOn=day(row.scheduledOn);
  if(mondayOf(scheduledOn)!==week)invalid("临时调整须在本周内。跨周事项可在目标周添加，并保留原周状态。");
  const spec=prior?.origin==="template"
    ? definition({...row,metrics:prior.metrics})
    : definition(row);
  const state=row.state;
  if(typeof state!=="string"||!Object.hasOwn(sopStates,state))return invalid("任务状态无效。");
  const actualOn=row.actualOn===""?"":day(row.actualOn);
  const actualTime=time(row.actualTime);
  if(actualTime&&!actualOn)invalid("填写实际时刻前，请先填写实际执行日期。");
  const today=shanghaiParts(now).date;
  if(actualOn&&(actualOn>today||(actualTime&&shanghaiMinute(actualOn,actualTime)!>now)))invalid("实际执行日期和时刻不能在未来。");
  if(!Array.isArray(row.quantities)||row.quantities.length!==spec.metrics.length)return invalid("数量与任务指标不一致。");
  return {...spec,scheduledOn,state:state as SopState,actualOn,actualTime,quantities:row.quantities.map(raw=>{
    const item=object(raw);
    return {personal:quantity(item.personal),completed:quantity(item.completed)};
  }),notes:text(row.notes,1600),outcome:text(row.outcome,1600)};
}

function readSopParentSources(db:DatabaseSync,start:string,end:string) {
  const sources:SopSource[]=[];
  for(const row of db.prepare("SELECT request_id,recorded_at FROM parent_concerns WHERE reported_on BETWEEN ? AND ?").all(start,end)){
    const id=String(row.request_id);
    sources.push({kind:"parent",id,version:Number(row.recorded_at),parentRecord:{type:"concern",concernId:id}});
  }
  const latestStatus=new Map<string,string>();
  const records=db.prepare(`SELECT request_id,concern_id,revision,status FROM parent_followups
    WHERE followed_on BETWEEN ? AND ? ORDER BY concern_id,revision`);
  for(const row of records.iterate(start,end)){
    const concernId=String(row.concern_id),status=String(row.status);
    latestStatus.set(concernId,status);
    sources.push({kind:"parent",id:String(row.request_id),version:Number(row.revision),status,parentRecord:{type:"followup",concernId}});
  }
  const concerns=sources.filter(source=>source.parentRecord?.type==="concern").length;
  const followUps=sources.length-concerns;
  const resolved=[...latestStatus.values()].filter(status=>status==="resolved").length;
  return {sources,concerns,followUps,linkedConcerns:latestStatus.size,resolved};
}

export function readSopDraft(db:DatabaseSync,rawWeek:unknown,sources:SopSource[],attendanceUnresolved=0):SopDraft {
  const {week,tasks,summaries}=readSopWeek(db,rawWeek);
  const parents=readSopParentSources(db,week,shiftDate(week,6));
  const facts:SopFacts={week,tasks:tasks.map(({id,revision,state,outcome})=>({id,revision,state,outcome})),
    sources:[...sources,...parents.sources].sort((a,b)=>a.kind.localeCompare(b.kind)||a.id.localeCompare(b.id)),attendanceUnresolved};
  const count=(kind:SopSource["kind"],status?:string)=>sources.filter(item=>item.kind===kind&&(!status||item.status===status)).length;
  const boxes=Object.entries(sopStates).map(([key,label])=>label+" "+tasks.filter(task=>task.state===key).length+" 项");
  const work=count("work"), attendance=count("attendance"), reviews=count("review"), docs=count("archive");
  const outcomes=tasks.filter(task=>task.outcome).map(task=>task.title+"："+task.outcome);
  const quantities=tasks.flatMap(task=>task.metrics.flatMap((metric,index)=>{
    const value=task.quantities[index].completed;
    return value===null?[]:[task.title+" · "+metric.label+" "+value+" "+metric.unit];
  }));
  const follow=tasks.filter(task=>task.state==="deferred"||task.state==="active").map(task=>task.title);
  const draft=emptySopText();
  draft.completion=tasks.length?boxes.join("，")+"。":"本周尚无督学任务记录。";
  draft.workload=(work?"工作日志已登记 "+work+" 项，其中已完成 "+count("work","done")+" 项。":"本周尚无工作日志记录。")+
    (attendance?" 已确认实际到课 "+attendance+" 次。":" 本周尚无已确认实际到课记录。")+
    (attendanceUnresolved?" 有 "+attendanceUnresolved+" 组到课记录待核对。":"");
  if(quantities.length)draft.workload+="\n"+quantities.join("\n");
  draft.feedback=reviews?"本周保存了 "+reviews+" 份已确认学生周复盘。":"本周尚无已保存的确认复盘。";
  draft.parents="本周首次诉求 "+parents.concerns+" 项，后续跟进 "+parents.followUps+" 条（涉及 "+parents.linkedConcerns+
    " 项诉求），本周末次跟进为已解决 "+parents.resolved+" 项。按诉求及跟进日期统计。";
  draft.documents=(docs?"本周有 "+docs+" 份完整归档文件。":"本周尚无可核验的教学办公归档。")+
    (outcomes.length?"\n已登记任务成果\n"+outcomes.join("\n"):"");
  draft.issues=follow.length?"待继续处理："+follow.join("、"):"";
  const prior=summaries[0];
  // Keep human judgment when the user refreshes the source facts for a new revision.
  if(prior)draft.next=prior.text.next;
  for(const key of Object.keys(draft) as (keyof SopSummaryText)[]){
    if(draft[key].length>12000)draft[key]=draft[key].slice(0,11970)+"\n文字预览过长，完整任务与引用请查看事实。";
  }
  return {facts,sourceDigest:fingerprint(facts),text:draft};
}

const receiptTables=["sop_template_revisions","sop_weeks","sop_task_events","sop_week_summaries"] as const;
function populateSopWeek(db:DatabaseSync,week:string,tasks:SopTemplateTask[]) {
  const insert=db.prepare("INSERT INTO sop_week_tasks VALUES (?,?,?,?,?)");
  for(const item of tasks){
    insert.run(randomUUID(),week,item.id,"template",JSON.stringify(newSopTask(item,shiftDate(week,item.day))));
  }
}
export function writeSop(db:DatabaseSync,raw:unknown,weekDraft?:()=>SopDraft,now=Date.now()):null {
  const request=object(raw), requestId=id(request.requestId);
  if(Buffer.byteLength(JSON.stringify(request))>2*sopTemplateLimit)invalid("此次保存的内容过长。");
  const requestHash=fingerprint(request);
  for(const table of receiptTables){
    const prior=db.prepare("SELECT request_sha256 FROM "+table+" WHERE request_id=?").get(requestId);
    if(prior){
      if(prior.request_sha256!==requestHash)conflict("这个请求编号已用于另一项督学操作。");
      return null;
    }
  }
  if(request.kind==="template"){
    const previous=readTemplate(db), effectiveWeek=sopWeekStart(request.effectiveWeek);
    if(previous.revision!==integer(request.expectedRevision,0,Number.MAX_SAFE_INTEGER))conflict("固定模板已有新版本，请重新读取。");
    if(effectiveWeek<mondayOf(shanghaiParts(now).date)||effectiveWeek<previous.effectiveWeek)invalid("模板生效周须为本周或未来，且不得早于上一版。");
    const entries=templates(request.tasks),json=JSON.stringify(entries);
    if(Buffer.byteLength(JSON.stringify({kind:"supervisor-sop-template",schema:1,tasks:entries}))>sopTemplateLimit)
      invalid("模板文件不可超过 128 KiB。");
    const source=request.sourceSha256===null?null:sha(request.sourceSha256);
    db.prepare("INSERT INTO sop_template_revisions VALUES (?,?,?,?,?,?,?)")
      .run(previous.revision+1,effectiveWeek,json,source,requestId,requestHash,now);
    return null;
  }
  const week=sopWeekStart(request.week),existing=db.prepare("SELECT template_revision FROM sop_weeks WHERE week_start=?").get(week);
  if(request.kind==="enable"){
    if(existing)return null;
    const template=readTemplate(db,week);
    db.prepare("INSERT INTO sop_weeks VALUES (?,?,?,?,?)").run(week,template.revision||null,requestId,requestHash,now);
    populateSopWeek(db,week,template.tasks.filter(task=>task.enabled));
    return null;
  }
  if(!existing)return invalid("请先启用本周任务。");
  if(request.kind==="supplement"){
    const expected=integer(request.templateRevision,1,Number.MAX_SAFE_INTEGER);
    // The one-time transition is the retry receipt. Keep the original week's enable receipt.
    if(existing.template_revision===expected)return null;
    if(existing.template_revision!==null)conflict("该周已关联固定模板，请核对已生成的任务。");
    if(week<mondayOf(shanghaiParts(now).date))invalid("历史周保留原有任务。请选择本周或未来周。");
    const template=readTemplate(db,week), tasks=template.tasks.filter(task=>task.enabled);
    if(template.revision!==expected||!tasks.length)conflict("可补入的固定模板已变化，请重新读取。");
    const existingTasks=Number(db.prepare("SELECT count(*) AS total FROM sop_week_tasks WHERE week_start=?").get(week)?.total);
    if(existingTasks+tasks.length>2*taskLimit)invalid("补入后将超过本周 200 项任务上限。");
    populateSopWeek(db,week,tasks);
    db.prepare("UPDATE sop_weeks SET template_revision=? WHERE week_start=?").run(expected,week);
    return null;
  }
  if(request.kind==="task"){
    const key=id(request.id),expected=integer(request.expectedRevision,0,Number.MAX_SAFE_INTEGER);
    const row=db.prepare(taskSelect+" AND t.id=?").get(week,key);
    const prior=row?taskRecord(row):undefined;
    if(!prior&&db.prepare("SELECT 1 FROM sop_week_tasks WHERE id=?").get(key))conflict("任务属于另一机构周。");
    if((prior?.revision??0)!==expected)conflict("任务已有新修订，请重新读取并核对。");
    const values=taskInput(request.task,week,now,prior);
    const snapshot=JSON.stringify(values);
    if(!row){
      const count=db.prepare("SELECT count(*) AS total FROM sop_week_tasks WHERE week_start=?").get(week)?.total;
      if(Number(count)>=2*taskLimit)invalid("本周已达到 200 项任务上限。");
      db.prepare("INSERT INTO sop_week_tasks VALUES (?,?,NULL,'manual',?)").run(key,week,snapshot);
    }
    db.prepare("INSERT INTO sop_task_events VALUES (?,?,?,?,?,?,?,?,?,?)").run(key,expected+1,requestId,requestHash,values.scheduledOn,values.state,
      values.actualOn||null,values.actualTime?shanghaiMinute(values.actualOn,values.actualTime):null,snapshot,now);
    return null;
  }
  if(request.kind!=="summary"||!weekDraft)return invalid("督学工作流操作无效。");
  const expected=integer(request.expectedRevision,0,Number.MAX_SAFE_INTEGER);
  const revision=db.prepare("SELECT coalesce(max(revision),0) AS revision FROM sop_week_summaries WHERE week_start=?").get(week)?.revision;
  if(revision!==expected)conflict("周总结已有新版本，请重新读取并核对。");
  const draft=weekDraft();
  if(draft.facts.week!==week||sha(request.sourceDigest)!==draft.sourceDigest)conflict("本周事实已变化，请更新草稿并重新核对。");
  const fields=object(request.text);
  const contents=Object.fromEntries(Object.keys(sopSummaryLabels).map(key=>[key,text(fields[key],12000)]));
  db.prepare("INSERT INTO sop_week_summaries VALUES (?,?,?,?,?,?,?,?)")
    .run(week,expected+1,requestId,requestHash,draft.sourceDigest,JSON.stringify(draft.facts),JSON.stringify(contents),now);
  return null;
}
