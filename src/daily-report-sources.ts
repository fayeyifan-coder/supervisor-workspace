import type {DatabaseSync} from "node:sqlite";
import type {Student} from "./contracts";
import type {GroupFacts,GroupView} from "./group-attendance";
import {expectedAttendance,type ExpectedWeek} from "./weekly-planning";
import {readWeekFacts} from "./learning-week-review";
import {attendanceHalfDays,shanghaiMinute,shanghaiParts,shiftDate,weekday} from "./schedule-calendar";
import type {OfficeArchiveView} from "./teaching-office-model";
import type {ReportCandidate,ReportFacts,ReportRef,ReportStatistics} from "./daily-report-model";

const rate=(a:number|null,b:number|null)=>a===null||!b||a>b?"":(Math.round(a/b*1000)/10)+"%";
const numberText=(n:number|null)=>n===null?"":String(n);
export function reportAttendance(date:string,view:GroupView,actual:GroupFacts,week:ExpectedWeek):ReportStatistics{
  const weekend=[0,6].includes(weekday(date));
  const rows=view.visits.filter(row=>row.date===date&&row.slot!=="day"&&(row.planState==="expected"||row.status!=="pending"));
  const conflicts=actual.conflicts.filter(row=>row.date===date);
  const timed=(actual.timedConflicts??[]).some(row=>row.date===date);
  const contested=(actual.statusConflicts??[]).filter(row=>row.date===date);
  const expected={am:expectedAttendance(week,date,"am"),pm:expectedAttendance(week,date,"pm"),day:expectedAttendance(week,date)};
  const attended=actual.visits.filter(row=>row.date===date).flatMap(row=>
    attendanceHalfDays(date,row.slot,row.checkIn,row.checkOut).map(slot=>({row,slot})));
  const stats=(slot:"am"|"pm"|"day")=>{
    const scoped=rows.filter(row=>slot==="day"||row.slot===slot);
    const plannedStudents=expected[slot].students;
    const arrivals=attended.filter(v=>slot==="day"||v.slot===slot);
    const n=view.enabled||plannedStudents.size?plannedStudents.size:null;
    const a=arrivals.length?new Set(arrivals.map(v=>v.row.studentId)).size:
      scoped.length&&scoped.every(row=>row.status!=="pending")&&!timed&&!conflicts.some(row=>slot==="day"||row.slot===slot)?0:null;
    const extra=arrivals.some(v=>!plannedStudents.has(v.row.studentId));
    const markedForReview=(n!==null&&a!==null&&a>n)||(extra&&a!==null&&n===null)||timed||
      conflicts.some(row=>slot==="day"||row.slot===slot)||contested.some(row=>slot==="day"||row.slot===slot);
    return {expected:numberText(n),actual:numberText(a),rate:markedForReview?"":rate(a,n),markedForReview};
  };
  const {markedForReview:am,...amValues}=stats("am");
  const {markedForReview:pm,...pmValues}=stats("pm");
  const {markedForReview:day,...dayValues}=stats("day");
  const empty={expected:"",actual:"",rate:""};
  const notes:string[]=[];
  if(weekend){
    notes.push("预计名单来自固定分组、精确排课及有效周期安排。上午、下午及全天分别按学生去重。");
    const missing=(slot:"am"|"pm")=>[...expected[slot].students].some(id=>
      !attended.some(v=>v.slot===slot&&v.row.studentId===id));
    if(missing("am")||missing("pm"))
      notes.push("预计名单仍有未登记实际到课的学生。");
    if(attended.some(v=>!expected[v.slot].students.has(v.row.studentId)))
      notes.push("存在临时到访。实际人数超出应出勤时，出勤率留空，须人工核对。");
    if(conflicts.length||timed||contested.length)notes.push("存在待核对的实际到课或状态，须人工确定出勤统计。");
  }
  const refs=new Map([...rows.filter(row=>row.revision>0),...expected.day.plans,...attended.map(v=>v.row)].map(row=>[row.id,{kind:"attendance" as const,id:row.id,revision:String(row.revision),studentIds:[row.studentId]}]));
  const halfDays=new Set(attended.map(v=>v.row.studentId+"/"+v.slot));
  return {values:weekend?{am:amValues,pm:pmValues,day:dayValues}:{am:empty,pm:{...empty},day:{...empty}},
    refs:weekend?[...refs.values()]:[],halfDayVisits:weekend&&halfDays.size?halfDays.size:null,notes,needsReview:weekend&&(am||pm||day)};
}

const officeNames={progress:"个人学习进度表",parent:"家校沟通表",weekly:"多人复盘表",plan:"学习规划文档",signin:"签到表"} as const;
const completionNames:Record<string,string>={complete:"已登记完成",partial:"部分完成",incomplete:"未完成",unassessed:"完成程度未评估",
  done:"任务流程已结束",skipped:"任务已跳过",in_progress:"进行中"};
export function readReportFacts(stores:{m1:DatabaseSync;ops:DatabaseSync;work:DatabaseSync},date:string,students:Student[],
  view:GroupView,attendance:GroupFacts,office:OfficeArchiveView|null,week:ExpectedWeek):ReportFacts{
  const begin=shanghaiMinute(date,"00:00")!,end=shanghaiMinute(shiftDate(date,1),"00:00")!;
  const {m1,work}=stores, candidates:ReportCandidate[]=[];
  const aliases=new Map(students.map(student=>[student.id,student.alias]));
  const add=(kind:ReportRef["kind"],id:string,revision:string|number,studentIds:string[],status:string,text:string,detail?:string)=>{
    candidates.push({ref:{kind,id,revision:String(revision),studentIds:studentIds.filter(id=>aliases.has(id))},status,text,detail});
  };
  for(const visit of attendance.visits){
    const name=aliases.get(visit.studentId)??"学生";
    const times=[visit.checkIn!==null?"签到 "+shanghaiParts(visit.checkIn).time:"",visit.checkOut!==null?"签退 "+shanghaiParts(visit.checkOut).time:""]
      .filter(Boolean).join("，");
    const period=visit.slot==="am"?"上午":visit.slot==="pm"?"下午":"";
    add("attendance",visit.id,visit.revision,[visit.studentId],"实际到课",name+period+"已到课"+(times?"（"+times+"）":""));
  }
  for(const student of students){
    const facts=readWeekFacts(stores,student.id,{from:date,to:date});
    for(const item of facts.facts){
      const status=completionNames[item.completion]??"本日学习记录";
      const text=student.alias+" · "+item.subject+" · "+item.content+"（"+status+"）";
      add("learning",item.id,item.recordedAt??item.taskId??"recorded",[student.id],status,text);
    }
    for(const item of facts.pendingTasks){
      add("learning",item.id,"planned",[student.id],"计划 · 待处理","待处理学习任务："+student.alias+" · "+item.subject+" · "+item.content);
    }
  }
  for(const row of work.prepare("SELECT id,title,student_id,status,updated_at,started_at FROM work_items WHERE work_date=? ORDER BY updated_at,id").all(date)){
    const status=row.status==="done"?"工作日志 · 已完成":row.status==="cancelled"?"工作日志 · 已取消":"工作日志 · 待处理";
    const prefix=row.status==="done"?"":row.status==="cancelled"?"已取消：":"待处理：";
    add("work",String(row.id),Number(row.updated_at),row.student_id?[String(row.student_id)]:[],status,prefix+String(row.title),
      row.started_at?"已登记开始 "+row.started_at:undefined);
  }
  for(const row of m1.prepare(`SELECT e.task_id,e.revision,e.snapshot_json,e.actual_at FROM sop_task_events e
    WHERE e.state='done' AND e.revision=(SELECT max(c.revision) FROM sop_task_events c WHERE c.task_id=e.task_id)
    AND (e.actual_on=? OR (e.actual_on IS NULL AND EXISTS (
      SELECT 1 FROM sop_task_events entered WHERE entered.task_id=e.task_id AND entered.state='done'
      AND entered.revision=COALESCE((SELECT max(p.revision) FROM sop_task_events p
        WHERE p.task_id=e.task_id AND p.state!='done' AND p.revision<e.revision),0)+1
      AND entered.changed_at>=? AND entered.changed_at<?)))
    ORDER BY e.changed_at,e.task_id`).all(date,begin,end)){
    const item=JSON.parse(String(row.snapshot_json)) as {title:string;outcome?:string};
    add("sop",String(row.task_id),Number(row.revision),[],"已完成 SOP",item.title+(item.outcome?" · "+item.outcome:""),
      row.actual_at!==null?"已登记执行 "+shanghaiParts(Number(row.actual_at)).time:"");
  }
  for(const row of m1.prepare("SELECT request_id,student_id,recorded_at,concern FROM parent_concerns WHERE reported_on=? ORDER BY recorded_at,request_id").all(date)){
    add("parent",String(row.request_id),Number(row.recorded_at),[String(row.student_id)],"新登记诉求",
      (aliases.get(String(row.student_id))??"学生")+"家长诉求登记："+row.concern,"登记诉求没有确认沟通方式。");
  }
  for(const row of m1.prepare(`SELECT f.request_id,f.revision,f.status,f.note,c.student_id FROM parent_followups f
    JOIN parent_concerns c ON c.request_id=f.concern_id WHERE f.followed_on=? ORDER BY f.recorded_at,f.request_id`).all(date)){
    add("parent",String(row.request_id),Number(row.revision),[String(row.student_id)],row.status==="resolved"?"家长跟进 · 已结案":"家长跟进记录",
      (aliases.get(String(row.student_id))??"学生")+"家长跟进："+row.note);
  }
  for(const {record,integrity} of office?.entries??[]){
    const time=Date.parse(record.createdAt);
    if(integrity!=="ok"||time<begin||time>=end)continue;
    add("office",record.id,record.sha256,[...new Set(record.sources.map(row=>row.studentId))],
      record.status==="final"?"最终归档":"已生成文档",(record.status==="final"?"登记最终归档件：":"生成")+officeNames[record.kind]);
  }
  const warnings:string[]=[];
  if(!office)warnings.push("教学办公归档本次无法读取，可从原入口核对。");
  else if(office.entries.some(row=>row.integrity!=="ok"&&Date.parse(row.record.createdAt)>=begin&&Date.parse(row.record.createdAt)<end))
    warnings.push("有本日教学办公归档未通过文件核对，未加入候选。");
  if(attendance.conflicts.length||attendance.timedConflicts?.length||attendance.statusConflicts?.length)warnings.push("有实际到课待核对，暂未列入已确认的到课候选。");
  return {activeStudents:students.filter(student=>!student.lifecycleStatus||student.lifecycleStatus==="active").length,
    statistics:reportAttendance(date,view,attendance,week),candidates,warnings};
}

export function recentReportLearning(m1:DatabaseSync,date:string,studentId:string):ReportCandidate[]{
  return m1.prepare("SELECT l.id,l.study_date,l.subject,l.task,l.created_at,d.details_json FROM learning_records l "+
    "LEFT JOIN learning_record_details d ON d.lesson_id=l.id WHERE l.student_id=? AND l.study_date BETWEEN ? AND ? "+
    "ORDER BY l.study_date DESC,l.created_at DESC,l.id LIMIT 15").all(studentId,shiftDate(date,-30),date).map(row=>{
      const details=row.details_json?JSON.parse(String(row.details_json)) as {intervention?:string}:undefined;
      const intervention=details?.intervention?.trim();
      return {ref:{kind:"learning",id:String(row.id),revision:String(row.created_at),studentIds:[studentId]},
        status:String(row.study_date)+" · 已登记学习",text:String(row.subject)+" · "+row.task,
        ...(intervention?{detail:"教师干预："+intervention}:{}),category:"学科辅导"};
    });
}
