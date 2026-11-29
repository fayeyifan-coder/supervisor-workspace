import type { DatabaseSync } from "node:sqlite";
import { mondayOf, shanghaiMinute, shiftDate, studyHours } from "./schedule-calendar";
import { fingerprint, readReview, readWeekFacts, type ReviewRange, type WeekFacts } from "./learning-week-review";
import { parentStatuses } from "./parent-follow-up";
import { WorkspaceFault } from "./workspace-fault";
import { officeCompletion } from "./teaching-office-model";
import type { OfficeMonthWeek } from "./teaching-office-model";

export function monthRanges(month:string):ReviewRange[]{
 const from=month+"-01";
 if(!/^\d{4}-\d{2}$/.test(month)||shanghaiMinute(from,"00:00")===null)throw new WorkspaceFault("invalid","请选择有效的自然月。");
 const to=shiftDate(shiftDate(from,32).slice(0,7)+"-01",-1),result:ReviewRange[]=[];
 for(let day=from;day<=to;){
  const sunday=shiftDate(mondayOf(day),6),end=sunday>to?to:sunday;
  result.push({from:day,to:end});day=shiftDate(end,1);
 }
 return result;
}

export function monthFacts(stores:{m1:DatabaseSync;ops:DatabaseSync;work:DatabaseSync},facts:WeekFacts):OfficeMonthWeek[]{
 const history=stores.m1.prepare("SELECT request_id AS id,followed_on AS date,status FROM parent_followups WHERE concern_id IN(SELECT request_id FROM parent_concerns WHERE student_id=?) AND followed_on BETWEEN ? AND ?")
  .all(facts.studentId,facts.range.from,facts.range.to);
 const action=new Map(history.map(({id,status})=>[String(id),parentStatuses[status as keyof typeof parentStatuses]]));
 const inside=(d:string,range:ReviewRange)=>d>=range.from&&d<=range.to;
 return monthRanges(facts.range.from.slice(0,7)).map(range=>{
  const candidates=[range,{from:mondayOf(range.from),to:range.to},{from:shiftDate(mondayOf(range.from),1),to:range.to}];
  const inMonth=candidates.filter(r=>r.from>=range.from&&r.from<=r.to&&r.to<=range.to);
  const confirmed=inMonth.map(r=>readReview(stores,facts.studentId,r).history.find(row=>row.state==="confirmed"))
   .filter(r=>r!==undefined).sort((a,b)=>b.savedAt-a.savedAt)[0];
  const events=facts.contacts.filter(row=>inside(row.date,range));
  const rows=facts.facts.filter(row=>inside(row.date,range));
  const attendance=confirmed?.facts??(facts.groupAttendance?readWeekFacts(stores,facts.studentId,range):undefined);
  const group=attendance?.groupAttendance;
  const label=group?"到课 "+group.days+" 天 / "+attendance!.visits.length+" 次 · 实际学习 "+studyHours(group.studySeconds)
    +(group.missing?" · "+group.missing+" 次待补录":"")+(group.pendingConflicts?" · 有记录待核对":""):undefined;
  return {range,learning:rows.map(row=>row.date+" · "+[row.subject,row.content,officeCompletion(row.completion,row.evidence),row.problem,row.intervention].filter(Boolean).join(" · ")),
   ...(label?{attendance:label}:{}),
   results:facts.scores.filter(row=>inside(row.date,range)).map(row=>row.date+" · "+row.title+" "+row.score+"/"+row.maximum+"（第 "+row.revision+" 版）"),
   contacts:events.filter(row=>action.has(row.id)).map(row=>row.date+" · "+row.text),
   statuses:events.filter(row=>action.has(row.id)).map(row=>row.date+" · "+action.get(row.id)+(row.next?" · 下次 "+row.next:"")),
   concerns:events.filter(row=>!action.has(row.id)).map(row=>row.date+" · "+row.text),
   review:confirmed?{revision:confirmed.revision,digest:confirmed.sourceDigest,evaluation:confirmed.notes.evaluation,issues:confirmed.notes.issues,next:confirmed.notes.next}:null,
   sources:events.map(row=>row.id)};
 });
}
export function feedbackFrom(weeks:OfficeMonthWeek[]){
 const rows=weeks.flatMap(week=>week.learning),scores=weeks.flatMap(week=>week.results);
 if(!rows.length&&!scores.length)return "";
 const latest=rows.at(-1)?.split(" · ").slice(1,3).join(" · ");
 const short=(value:string,limit:number)=>Array.from(value).slice(0,limit).join("");
 const intro="您好，本月已登记"+rows.length+"条学习记录和"+scores.length+"条考试成绩。";
 const body=latest?"最近一次学习记录为"+short(latest,32)+"。":scores.length?"最近一条成绩记录为"+short(scores.at(-1)!,30)+"。":"";
 return intro+body+"请与孩子一起回顾已登记的学习内容，有新的学习情况也欢迎补充。";
}
export const monthFingerprint=(digest:string,weeks:OfficeMonthWeek[])=>fingerprint([digest,weeks.map(w=>
 w.attendance?[w.range,w.sources,w.review?.digest,w.attendance]:[w.range,w.sources,w.review?.digest])]);
