import {shanghaiMinute,weekday} from "./schedule-calendar";

export const reportBodyLimit=24_000;
export const reportTemplateVersion=1;
export const reportTypes={weekday:"周内",weekend:"周末完整",brief:"周末简洁"} as const;
export type ReportType=keyof typeof reportTypes;
export const reportCategories=["日常事务","督学管理","学科辅导","学习规划","家校沟通","教学办公"] as const;
export type ReportCategory=typeof reportCategories[number];
export const reportSourceLabels={attendance:"实际到课",learning:"学习登记",work:"工作日志",sop:"SOP",parent:"家长诉求与跟进",office:"教学办公",history:"历史日报",library:"常用事项"} as const;
export interface ReportRef {kind:keyof typeof reportSourceLabels;id:string;revision:string;studentIds:string[]}
export interface ReportCandidate {ref:ReportRef;status:string;text:string;detail?:string}
export interface ReportItem {id:string;text:string;state:"ready"|"review";ref?:ReportRef}
export interface ReportSlot {id:string;time:string;half:"am"|"pm";items:ReportItem[]}
export interface ReportIdentity {campus:string;role:string;teacher:string}
export interface ReportTemplateItem {id:string;category:ReportCategory;text:string;enabled:boolean}
export interface ReportSettings {revision:number;identity:ReportIdentity;items:ReportTemplateItem[]}
export interface ReportNumbers {expected:string;actual:string;rate:string}
export interface ReportDraft {
  type:ReportType;templateVersion:1;settingsRevision:number;identity:ReportIdentity;monthWeek:string;studentCount:string;
  slots:ReportSlot[];attendance:{am:ReportNumbers;pm:ReportNumbers;day:ReportNumbers};
  attendanceRefs:ReportRef[];todayLessons:string;monthLessons:string;summary:string;plan:string;nextWeek:boolean;
}
export interface ReportRevision {
  date:string;revision:number;state:"draft"|"confirmed";draft:ReportDraft;body:string;
  origin:"composed"|"pasted";savedAt:number;confirmedAt:number|null;
}
export interface ReportListing {date:string;revision:number;type:ReportType;state:ReportRevision["state"];savedAt:number;confirmedRevision:number|null}
export interface ReportDay {history:ReportRevision[];settings:ReportSettings}
export interface ReportStatistics {
  values:ReportDraft["attendance"];refs:ReportRef[];notes:string[];halfDayVisits:number|null;needsReview:boolean;
}
export interface ReportFacts {activeStudents:number;candidates:ReportCandidate[];statistics:ReportStatistics;warnings:string[]}
export type ReportSave =
  | {kind:"settings";requestId:string;expectedRevision:number;identity:ReportIdentity;items:ReportTemplateItem[]}
  | {kind:"report";requestId:string;expectedRevision:number;date:string;state:ReportRevision["state"];draft:ReportDraft;body:string;origin:ReportRevision["origin"]};

const blankNumbers=():ReportNumbers=>({expected:"",actual:"",rate:""});
export const blankReportIdentity=():ReportIdentity=>({campus:"",role:"",teacher:""});
export const weekdayPresetTimes=["9:00-12:00","13:00-15:00","15:00-19:00"] as const;
const weekendTimes=["8:00-10:00","10:00-12:00","14:00-16:00","16:00-18:00"];
export const suggestedReportType=(date:string):ReportType=>[0,6].includes(weekday(date))?"weekend":"weekday";
export const validReportDate=(date:unknown):date is string=>shanghaiMinute(date,"00:00")!==null;
export function suggestedMonthWeek(date:string):string{
  const month=Number(date.slice(5,7)), day=Number(date.slice(8,10));
  const offset=(weekday(date.slice(0,8)+"01")+6)%7;
  return month+"月第"+(Math.floor((day-1+offset)/7)+1)+"周";
}
export function newReportSlot(id:string,time="",half:ReportSlot["half"]="am"):ReportSlot{
  return {id,time,half,items:[]};
}
export function newReportDraft(date:string,settings:ReportSettings,type:ReportType=suggestedReportType(date)):ReportDraft{
  return {type,templateVersion:reportTemplateVersion,settingsRevision:settings.revision,identity:{...settings.identity},
    monthWeek:suggestedMonthWeek(date),studentCount:"",slots:type==="weekday"?[newReportSlot("weekday-1")]:
      weekendTimes.map((time,i)=>newReportSlot("weekend-"+i,time,i<2?"am":"pm")),
    attendance:{am:blankNumbers(),pm:blankNumbers(),day:blankNumbers()},attendanceRefs:[],
    todayLessons:"",monthLessons:"",summary:"",plan:"",nextWeek:false};
}

function numbered(texts:readonly string[]):string[]{
  return texts.flatMap((text,index)=>{
    const [first,...lines]=text.split(/\r\n?|\n/);
    return [(index+1)+"."+first,...lines];
  });
}
function numberLines(value:string):string[]{
  const lines=value.split(/\r\n?|\n/).filter(line=>line.trim());
  return lines.length?numbered(lines):["1."];
}
function slotLines(slots:ReportSlot[]):string[]{
  return slots.flatMap(slot=>{
    const lines=slot.items.filter(item=>item.state==="ready"&&item.text.trim()).map(item=>item.text);
    return ["⏰"+slot.time,...(lines.length?numbered(lines):["1."])];
  });
}
function halfLines(numbers:ReportNumbers):string[]{
  // The company half-day template uses bare headcount labels and a full-width rate colon.
  return ["应出勤人数"+(numbers.expected?" "+numbers.expected:""),
    "实际出勤人数"+(numbers.actual?" "+numbers.actual:""),"出勤率："+numbers.rate];
}
export function renderReportBody(date:string,draft:ReportDraft):string{
  const {campus,role,teacher}=draft.identity;
  const head=[campus+" "+role+"  "+teacher,
    "日期："+Number(date.slice(5,7))+"月"+Number(date.slice(8,10))+"日  星期"+"日一二三四五六"[weekday(date)],
    draft.monthWeek,"带生人数："+draft.studentCount,"工作内容："];
  const morning=slotLines(draft.slots.filter(slot=>slot.half==="am")),afternoon=slotLines(draft.slots.filter(slot=>slot.half==="pm"));
  const content=draft.type==="weekday"?slotLines(draft.slots):draft.type==="brief"?[...morning,...afternoon]:[
    ...morning,"","",...halfLines(draft.attendance.am),"","",
    ...afternoon,"","",...halfLines(draft.attendance.pm),"","",
    "数据汇总","应出勤:"+draft.attendance.day.expected,"实际出勤:"+draft.attendance.day.actual,"出勤率:"+draft.attendance.day.rate,
    "","","今日课消："+draft.todayLessons,"当月总课消:"+draft.monthLessons,"","",
  ];
  return [...head,...content,"今日总结：",...numberLines(draft.summary),
    draft.nextWeek&&weekday(date)===0?"下周计划：":"明日计划：",...numberLines(draft.plan)].join("\n");
}

export function useReportStructure(date:string,settings:ReportSettings,previous:ReportDraft):ReportDraft{
  return {...newReportDraft(date,settings,previous.type),
    slots:previous.slots.map(({id,time,half})=>({id,time,half,items:[]}))};
}
