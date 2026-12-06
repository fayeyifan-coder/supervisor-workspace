import type { DatabaseSync } from "node:sqlite";
import type { AttendancePlan, ScheduleSaveInput } from "./contracts";
import type { FeeType } from "./course-hours-model";
import type { GroupSlot, GroupVisit } from "./group-attendance";
import { isExpectedVisit, minute, shanghaiMinute, shanghaiParts, weekday, type ScheduleHours } from "./schedule-calendar";

export type PlanningInterval={startAt:number;endAt:number;studentId:string;source:"appointment"|"rule"};
export type PlanningWeek={week:string;hours:ScheduleHours;plans:AttendancePlan[];groups:GroupVisit[];
  projected:PlanningInterval[];conflicts:{studentId:string;startAt:number;endAt:number}[];
  templateRevision:number;types:Record<string,FeeType>};
export type PlanningChange=
 | {kind:"save";input:ScheduleSaveInput}
 | {kind:"cancel";id:string;studentId:string;expectedRevision:number;requestId:string;reason:string};
export type HandoverPreview={plans:AttendancePlan[];groups:GroupVisit[];
  fixed:{week:string;groups:string[]}[];templateRevision:number;
  rules:{id:string;description:string}[];tasks:{id:string;date:string;description:string}[];
  missingDepartures:{id:string;date:string;description:string}[];remainingMs:number|null;blank:boolean};
export function parsePlanningCell(cell:string,date:string,hours:ScheduleHours) {
  const text=cell.trim().normalize("NFKC");
  const groups:GroupSlot[]=[];
  const times:{startAt:number;endAt:number}[]=[];
  const day=weekday(date);
  if(!text||text==="未排课")return {groups,times};
  for(const entry of text.split(/[、,;\n]+/).map(value=>value.trim()).filter(Boolean)){
    if(entry==="待定"&&day>=2&&day<=5){groups.push("day");continue;}
    if(["上午","下午","全天"].includes(entry)){
      const halves=entry==="全天"?["am","pm"] as const:entry==="上午"?["am"] as const:["pm"] as const;
      if(day===0||day===6){groups.push(...halves);continue;}
      for(const half of halves){
        const periods=hours[day].filter(period=>half==="am"?period.start<"12:00":period.end>"12:00");
        if(!periods.length)throw Error("当天没有对应的营业时段，请填写具体时间。");
        for(const period of periods){
          const start=half==="pm"&&period.start<"12:00"?"12:00":period.start;
          const end=half==="am"&&period.end>"12:00"?"12:00":period.end;
          times.push({startAt:shanghaiMinute(date,start)!,endAt:shanghaiMinute(date,end)!});
        }
      }
      continue;
    }
    const parts=/^(\d{2}:\d{2})\s*[-–—至]\s*(\d{2}:\d{2})$/.exec(entry);
    const a=parts&&shanghaiMinute(date,parts[1]),b=parts&&shanghaiMinute(date,parts[2]);
    if(a===null||b===null||a>=b)throw Error("请输入上午、下午、全天，或 09:00–11:00；多个时段用顿号分隔。");
    times.push({startAt:a,endAt:b});
  }
  times.sort((a,b)=>a.startAt-b.startAt);
  if(times.some((time,index)=>index>0&&times[index-1].endAt>time.startAt)||
    times.some(time=>groups.some(slot=>slot==="day"||slot==="am"&&shanghaiParts(time.startAt).time<"12:00"||
      slot==="pm"&&shanghaiParts(time.endAt).time>"12:00")))
    throw Error("同一学生的预计时段有重叠，请拆分或核对。");
  return {groups:[...new Set(groups)],times};
}
const slotName={day:"待定",am:"上午",pm:"下午"};
export function plannedCell(week:PlanningWeek,studentId:string,date:string) {
  const atDate=(time:number)=>shanghaiParts(time).date===date;
  const timed=[...week.plans.filter(p=>p.studentId===studentId&&atDate(p.startAt)&&isExpectedVisit(p)),
    ...week.projected.filter(p=>p.studentId===studentId&&atDate(p.startAt))].sort((a,b)=>a.startAt-b.startAt);
  const groups=week.groups.filter(g=>g.studentId===studentId&&g.date===date&&g.planState==="expected"&&g.status!=="leave");
  const uncovered=groups.filter(g=>!timed.some(t=>g.slot==="day"||g.slot==="am"&&shanghaiParts(t.startAt).time<"12:00"||
    g.slot==="pm"&&shanghaiParts(t.endAt).time>"12:00"));
  const label=[...uncovered.map(g=>slotName[g.slot]),...timed.map(t=>shanghaiParts(t.startAt).time+"–"+shanghaiParts(t.endAt).time)].join("、");
  let end=-Infinity,minutes=0;
  for(const row of timed){minutes+=Math.max(0,row.endAt-Math.max(row.startAt,end))/minute;end=Math.max(end,row.endAt);}
  return {label,groups,timed,minutes:timed.length?minutes:null,unknownDuration:uncovered.length>0};
}
export function planningDay(week:PlanningWeek,date:string,studentIds:string[]) {
  const cells=[...new Set(studentIds)].map(id=>({id,cell:plannedCell(week,id,date)}));
  const noon=shanghaiMinute(date,"12:00")!;
  const half=(slot:"am"|"pm")=>cells.filter(({cell})=>cell.groups.some(row=>row.slot===slot)||
    cell.timed.some(row=>slot==="am"?row.startAt<noon:row.endAt>noon)).length;
  const rows=cells.flatMap(({id,cell})=>cell.timed.map(row=>({...row,id})));
  const boundaries=[...new Set(rows.flatMap(row=>[row.startAt,row.endAt]))].sort((a,b)=>a-b);
  const intervals=boundaries.slice(0,-1).flatMap((startAt,i)=>{
    const endAt=boundaries[i+1];
    const count=new Set(rows.filter(row=>row.startAt<endAt&&row.endAt>startAt).map(row=>row.id)).size;
    return count?[{startAt,endAt,count}]:[];
  });
  return {total:cells.filter(({cell})=>cell.label).length,am:half("am"),pm:half("pm"),
    unknown:cells.filter(({cell})=>cell.unknownDuration).length,intervals};
}
export function hasStudentReferences(stores:readonly DatabaseSync[],studentId:string) {
  for(const [index,db] of stores.entries()){
    const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    for(const {name} of tables){
      if(index===0&&name==="students")continue;
      const quote=(value:unknown)=>'"'+String(value).replaceAll('"','""')+'"';
      const table=quote(name);
      const fields=db.prepare("PRAGMA table_info("+table+")").all();
      if(fields.length&&db.prepare("SELECT 1 FROM "+table+" WHERE "+fields.map(field=>
        "(typeof("+quote(field.name)+")='text' AND instr(lower("+quote(field.name)+"),?)>0)").join(" OR ")+" LIMIT 1")
        .get(...fields.map(()=>studentId.toLowerCase())))return true;
    }
  }
  return false;
}
