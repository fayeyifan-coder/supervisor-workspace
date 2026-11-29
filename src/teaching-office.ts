import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Student } from "./contracts";
import { fingerprint, readReview, reviewRange, type ReviewView } from "./learning-week-review";
import { planId, planObject, planString } from "./study-plans";
import { readDetectionRevision, resolveDetectionSource } from "./student-records";
import { monthFacts, monthRanges, feedbackFrom, monthFingerprint } from "./teaching-office-month";
import { studentPlanViews } from "./study-plan-versions";
import { readWeeklyManagement } from "./learning-week-overview";
import { WorkspaceFault } from "./workspace-fault";
import type { ManualMetric, Metric, OfficeEdit, OfficeInput, OfficeItem, OfficePreview } from "./teaching-office-model";

type Stores = {m1: DatabaseSync; ops: DatabaseSync; work: DatabaseSync};
const fail = (message: string): never => { throw new WorkspaceFault("invalid", message); };
export const officeDigest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const labels: Record<string, string> = {
 complete:"明确完成", partial:"部分完成", incomplete:"未完成", skipped:"跳过", unassessed:"完成程度未评估",
 "完成":"明确完成", "已完成":"明确完成", "部分完成":"部分完成", "未完成":"未完成",
};

export function officeInput(raw: unknown): OfficeInput {
 const r=planObject(raw);
 if(!["progress","parent","weekly","plan"].includes(String(r.kind))||!["prefer-confirmed","confirmed","live"].includes(String(r.source)))fail("请选择教学文档及事实来源。");
 let ids: string[]|null=null;
 if(r.studentIds!==null){
  if(!Array.isArray(r.studentIds)||r.studentIds.length<1||r.studentIds.length>100)fail("请选择 1 至 100 名学生。");
  ids=[...new Set((r.studentIds as unknown[]).map(planId))];
 }
 const revisions:Record<string,number>=Object.create(null);
 if(r.revisions!==undefined){
  const pairs=Object.entries(planObject(r.revisions));
  if(pairs.length>100)fail("确认快照选择过多。");
  for(const [id,revision] of pairs){
   planId(id);
   if(typeof revision!=="number"||!Number.isSafeInteger(revision)||revision<=0)fail("确认快照版本无效。");
   revisions[id]=Number(revision);
  }
 }
 const range=reviewRange(r.range);
 const kind=r.kind as OfficeInput["kind"];
 if(kind==="parent"){
  const weeks=monthRanges(range.from.slice(0,7));
  if(weeks[0].from!==range.from||weeks.at(-1)!.to!==range.to)fail("家校沟通请选择完整自然月。");
 }
 const plans:OfficeInput["plans"]=Object.create(null);
 if(r.plans!==undefined){
  const choices=Object.entries(planObject(r.plans));
  if(choices.length>100)fail("选择的执行版本过多。");
  for(const [studentId,raw] of choices){
   const selected=planObject(raw),revision=Number(selected.revision);
   if(typeof selected.revision!=="number"||!Number.isSafeInteger(revision)||revision<=0)fail("执行版本无效。");
   plans![planId(studentId)]={planId:planId(selected.planId),revision};
  }
 }
 return {kind,range,source:r.source as OfficeInput["source"],studentIds:ids,revisions,plans};
}

function project(stores:Stores,student:Student,view:ReviewView,input:OfficeInput): OfficeItem|undefined {
 if(input.kind==="plan"){
  const list=studentPlanViews(stores.m1,student.id).flatMap(plan=>(plan.versions??[]).map(version=>({planId:plan.id,version})));
  const choice=input.plans?.[student.id];
  const plan=list.find(row=>row.planId===choice?.planId&&row.version.revision===choice?.revision);
  return {id:student.id,alias:student.alias,grade:student.grade,range:input.range,
   digest:plan?fingerprint(plan):"",reviewRevision:null,confirmedRevisions:[],outdated:false,facts:[],plans:[],checks:[],evaluations:"",issues:"",next:"",
   planChoices:list.map(row=>({planId:row.planId,revision:row.version.revision,title:row.version.fields.title,effectiveOn:row.version.effectiveOn})),selectedPlan:plan?.version,selectedPlanId:plan?.planId};
 }
 const options=view.history.filter(row=>row.state==="confirmed");
 const selected=input.revisions?.[student.id];
 const snap=input.source==="live"?undefined:selected===undefined?options[0]:options.find(row=>row.revision===selected);
 if(!snap&&(selected!==undefined&&input.source!=="live"||input.source==="confirmed"))return;
 const facts=snap?.facts??view.facts;
 const weeks=input.kind==="parent"?monthFacts(stores,facts):undefined;
 const query=stores.ops.prepare("SELECT t.knowledge_points,b.actual_start,b.actual_end,(SELECT count(*) FROM learning_tasks s WHERE s.block_id=b.id) AS task_count FROM learning_tasks t JOIN learning_blocks b ON b.id=t.block_id WHERE t.id=? AND b.student_id=?");
 const rows=facts.facts.map(row=>{
  // Historical review facts lack these fields. Live evidence only attributes time to a single recorded chapter.
  const detail=!snap&&row.taskId?query.get(row.taskId,student.id):undefined;
  const duration=!row.evidence?.skipped&&row.completion!=="skipped"&&detail?.task_count===1&&typeof detail.actual_start==="number"&&typeof detail.actual_end==="number"&&detail.actual_end>detail.actual_start
   ?Math.floor((detail.actual_end-detail.actual_start)/60000):null;
  const completion=row.evidence?.teaching;
  const state=(row.evidence?.skipped||row.completion==="skipped")?"跳过":labels[completion??row.completion]??"完成程度未评估";
  return {id:row.id,date:row.date,subject:row.subject,content:row.content,topic:String(detail?.knowledge_points??""),minutes:duration,
   completion:state,tags:row.tags??[],issue:[row.problem,row.detailOrigin?.observation].filter(Boolean).join("；"),
   intervention:row.intervention??"",next:row.next??""};
 });
 const scores=facts.scores.map(row=>row.date+" · "+row.subject+" · "+row.title+" "+row.score+"/"+row.maximum+"（第 "+row.revision+" 版）");
 const results=facts.tracking.flatMap(row=>{
  const check=row.fields;
  if(check.kind!=="check"||!check.result)return [];
  const result=resolveDetectionSource(stores.m1,student.id,check.result);
  if(!result||result.date<facts.range.from||result.date>facts.range.to)return [];
  const record=readDetectionRevision(stores.m1,student.id,result);
  const grade=record?.fields.score&&record.fields.maximum?" "+record.fields.score+"/"+record.fields.maximum:"";
  return [result.date+" · "+result.subject+" · "+check.scope+" · "+result.title+grade+"（"+(result.kind==="training"?"专项训练":"考试")+"第 "+result.revision+" 版"+(result.plan?"，方案第 "+result.plan.revision+" 版":"")+"）"];
 });
 if(weeks)for(const week of weeks){
  const matches=results.filter(line=>line.slice(0,10)>=week.range.from&&line.slice(0,10)<=week.range.to);
  week.results=[...new Set([...week.results,...matches])];
 }
 const plans=facts.plans.map(row=>row.subject+" · "+row.content+"（第 "+row.revision+" 版）");
 return {id:student.id,alias:student.alias,grade:student.grade,range:input.range,digest:weeks?monthFingerprint(snap?.sourceDigest??view.sourceDigest,weeks):snap?.sourceDigest??fingerprint([view.sourceDigest,rows]),
  ...(weeks?{weeks,feedback:feedbackFrom(weeks)}:{}),
  reviewRevision:snap?.revision??null,confirmedRevisions:options.map(row=>row.revision),outdated:Boolean(snap&&snap.sourceDigest!==view.sourceDigest),
  attendance:{count:facts.visits.length,minutes:facts.onSiteMinutes},
  progress:{planned:facts.plans.length,executed:facts.plans.filter(x=>x.evidence?.executed??["recorded","executed"].includes(x.execution)).length,
   completed:facts.plans.filter(x=>x.evidence?.completed??x.execution==="recorded").length,
   skipped:rows.filter(x=>x.completion==="跳过").length,uncertain:facts.facts.filter(x=>x.planningNeedsReview).length},
  followUps:facts.followUps.map(row=>[row.date,row.text,row.next].filter(Boolean).join(" · ")),
  contacts:facts.contacts.map(row=>row.date+" · "+row.text),
  facts:rows,evaluations:snap?.notes.evaluation??"",issues:snap?.notes.issues??"",next:[snap?.notes.next,...rows.map(r=>r.next)].filter(Boolean).join("\n"),
  checks:[...new Set([...scores,...results])],plans};
}

export function prepareOffice(stores:Stores,students:Student[],raw:unknown,template:Buffer):OfficePreview{
 const input=officeInput(raw), byId=new Map(students.map(s=>[s.id,s]));
 const selected=input.studentIds?input.studentIds.map(id=>byId.get(id)??fail("所选学生已变化，请重新选择。")):
  students.filter(s=>(s.lifecycleStatus??"active")==="active");
 if(selected.length===0||selected.length>100)fail("请选择 1 至 100 名学生。");
 const preview:OfficePreview={kind:input.kind,token:randomUUID(),templateSha256:officeDigest(template),items:[],skipped:[]};
 const weekly=input.kind==="weekly"?readWeeklyManagement(stores,selected,{range:input.range,subject:"",lifecycle:"all",status:"all"}):undefined;
 const summary=new Map(weekly?.rows.map(row=>[row.studentId,row]));
 for(const student of selected){
  const view=readReview(stores,student.id,input.range);
  const item=project(stores,student,view,input);
  const live=summary.get(student.id);
  if(item&&live&&!item.reviewRevision&&item.progress){
   item.progress.planned=live.planned;item.progress.executed=live.executed;item.progress.completed=live.completed;
  }
  if(item)preview.items.push(item);
  else preview.skipped.push({id:student.id,alias:student.alias,message:"所选日期没有可用的确认复盘快照。"});
 }
 return preview;
}

const validMetrics = new Set<Metric>(["duration","before","after","health","progress","effective"]);
export function officeEdits(preview:OfficePreview,raw:unknown):Map<string,OfficeEdit>{
 if(!Array.isArray(raw)||raw.length>preview.items.length)return fail("人工校对项与预览不一致。");
 const items=new Map(preview.items.map(item=>[item.id,item])), output=new Map<string,OfficeEdit>();
 for(const value of raw){
  const r=planObject(value), id=planId(r.id), item=items.get(id);
  if(!item||output.has(id))return fail("人工校对项与预览学生不一致。");
  if(!Array.isArray(r.metrics)||r.metrics.length>item.facts.length*validMetrics.size)fail("人工指标数量无效。");
  const facts=new Set(item.facts.map(row=>row.id)), seen=new Set<string>();
  const metrics=(r.metrics as unknown[]).map((raw):ManualMetric=>{
   const metric=planObject(raw),factId=planId(metric.factId),key=metric.metric as Metric;
   if(!facts.has(factId)||!validMetrics.has(key)||seen.has(factId+"/"+key))fail("人工指标的学习记录无效或重复。");
   const value=planString(metric.value,24,true),unit=planString(metric.unit,20,true);
   if(!/^\d+(?:\.\d+)?$/.test(value)||!Number.isFinite(Number(value))||
    (["before","after","progress","effective"].includes(key)&&(unit!=="%"||Number(value)>100))||
    key==="duration"&&unit!=="分钟")fail("手填指标请使用合理数值及单位。");
   seen.add(factId+"/"+key);
   return {factId,metric:key,value,unit,source:planString(metric.source,200,true)};
  });
  output.set(id,{id,metrics,feedback:r.feedback===undefined?undefined:planString(r.feedback,500),evaluation:planString(r.evaluation,4000),issues:planString(r.issues,4000),next:planString(r.next,4000)});
 }
 return output;
}
