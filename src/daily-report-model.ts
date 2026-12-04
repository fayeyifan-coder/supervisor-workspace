import {shanghaiMinute,weekday} from "./schedule-calendar";
import {personalReportHours,type PersonalShift} from "./personal-work-model";

export const reportBodyLimit=24_000;
export const reportTemplateVersion=1;
export const reportTypes={weekday:"周内",branch:"周末 · 校区格式",weekend:"周末 · 公司通用",brief:"周末简洁"} as const;
export type ReportType=keyof typeof reportTypes;
export const reportCategories=["日常事务","督学管理","学科辅导","学习规划","家校沟通","教学办公"] as const;
export type ReportCategory=typeof reportCategories[number];
export const reportSourceLabels={attendance:"实际到课",learning:"学习登记",work:"工作日志",sop:"SOP",punch:"已确认个人打卡",parent:"家长诉求与跟进",office:"教学办公",history:"本人日报",library:"常用事项",handover:"交接参考",company:"公司样例"} as const;
export interface ReportRef {kind:keyof typeof reportSourceLabels;id:string;revision:string;studentIds:string[]}
export interface ReportCandidate {ref:ReportRef;status:string;text:string;detail?:string;category?:ReportCategory}
export interface ReportItem {id:string;text:string;state:"ready"|"review";ref?:ReportRef;category?:ReportCategory}
export interface ReportSlot {id:string;time:string;half:"am"|"pm";items:ReportItem[];heads?:{expected:string;actual:string}}
export interface ReportIdentity {campus:string;role:string;teacher:string}
export interface ReportTemplateItem {id:string;category:ReportCategory;text:string;enabled:boolean;studentId?:string;
  usage?:"clue"|"phrase";source?:ReportRef}
export interface ReportCombination {id:string;title:string;time:string;items:{category:ReportCategory;text:string}[]}
export interface ReportSettings {revision:number;identity:ReportIdentity;items:ReportTemplateItem[];combinations?:ReportCombination[]}
export const reportReferenceKinds={handover:"交接参考日报",company:"公司格式样例"} as const;
export type ReportReferenceKind=keyof typeof reportReferenceKinds;
export interface ReportReference {id:string;date:string;referenceKind:ReportReferenceKind;title:string;body:string;savedAt:number}
export interface ReportNumbers {expected:string;actual:string;rate:string}
export interface ReportDraft {
  type:ReportType;templateVersion:1|2;settingsRevision:number;identity:ReportIdentity;monthWeek:string;studentCount:string;
  slots:ReportSlot[];attendance:{am:ReportNumbers;pm:ReportNumbers;day:ReportNumbers};
  attendanceRefs:ReportRef[];todayLessons:string;monthLessons:string;summary:string;plan:string;nextWeek:boolean;
  branchRate?:string;branchLessonTotal?:string;shiftPreset?:PersonalShift;
}
export interface ReportRevision {
  date:string;revision:number;state:"draft"|"confirmed";draft:ReportDraft;body:string;
  origin:"composed"|"pasted";savedAt:number;confirmedAt:number|null;
}
export interface ReportListing {date:string;revision:number;type:ReportType;state:ReportRevision["state"];savedAt:number;confirmedRevision:number|null}
export interface ReportDay {history:ReportRevision[];settings:ReportSettings;shift?:PersonalShift;
  courseHours?:{dayMs:number;monthMs:number;dayCount:number;monthCount:number;dayReviewCount?:number;monthReviewCount?:number}}
export interface ReportStatistics {
  values:ReportDraft["attendance"];refs:ReportRef[];notes:string[];halfDayVisits:number|null;needsReview:boolean;
}
export interface ReportFacts {activeStudents:number;candidates:ReportCandidate[];statistics:ReportStatistics;warnings:string[]}
export type ReportSave =
  | {kind:"settings";requestId:string;expectedRevision:number;identity:ReportIdentity;items:ReportTemplateItem[];combinations?:ReportCombination[]}
  | {kind:"reference";requestId:string;expectedRevision:0;date:string;referenceKind:ReportReferenceKind;title:string;body:string}
  | {kind:"report";requestId:string;expectedRevision:number;date:string;state:ReportRevision["state"];draft:ReportDraft;body:string;origin:ReportRevision["origin"]};

const blankNumbers=():ReportNumbers=>({expected:"",actual:"",rate:""});
export const blankReportIdentity=():ReportIdentity=>({campus:"",role:"",teacher:""});
export const weekdayPresetTimes=["9:00-12:00","13:00-15:00","15:00-19:00"] as const;
const weekendTimes=["8:00-10:00","10:00-12:00","14:00-16:00","16:00-18:00"];
export const branchWeekendTimes=["08:00—10:00","10:00—12:00","14:00—16:00","16:00—18:00"];
export const suggestedReportType=(date:string):ReportType=>[0,6].includes(weekday(date))?"branch":"weekday";
export const reportStorageType=(type:ReportType):Exclude<ReportType,"branch">=>type==="branch"?"weekend":type;
export const reportLayoutVersion=(type:ReportType):1|2=>type==="branch"?2:reportTemplateVersion;
export const validReportDate=(date:unknown):date is string=>shanghaiMinute(date,"00:00")!==null;
export function suggestedMonthWeek(date:string):string{
  const month=Number(date.slice(5,7)), day=Number(date.slice(8,10));
  const offset=(weekday(date.slice(0,8)+"01")+6)%7;
  return month+"月第"+(Math.floor((day-1+offset)/7)+1)+"周";
}
export function newReportSlot(id:string,time="",half:ReportSlot["half"]="am"):ReportSlot{
  return {id,time,half,items:[]};
}
export function reportShiftSlots(shift:PersonalShift):ReportSlot[]{
  return personalReportHours[shift].map((time,index)=>newReportSlot("shift-"+shift+"-"+index,time,time<"12:00"?"am":"pm"));
}
export function newReportDraft(date:string,settings:ReportSettings,type:ReportType=suggestedReportType(date),shift?:PersonalShift):ReportDraft{
  return {type,templateVersion:reportLayoutVersion(type),settingsRevision:settings.revision,identity:{...settings.identity},
    monthWeek:suggestedMonthWeek(date),studentCount:"",slots:shift?reportShiftSlots(shift):type==="weekday"?[newReportSlot("weekday-1")]:
      (type==="branch"?branchWeekendTimes:weekendTimes).map((time,i)=>newReportSlot("weekend-"+i,time,i<2?"am":"pm")),
    attendance:{am:blankNumbers(),pm:blankNumbers(),day:blankNumbers()},attendanceRefs:[],
    todayLessons:"",monthLessons:"",summary:"",plan:"",nextWeek:false,...(shift?{shiftPreset:shift}:{})};
}

export function reportTimeBounds(time:string):[string,string]|null{
  const range=/^\s*(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})\s*$/.exec(time);
  if(!range)return null;
  const start=range[1].padStart(5,"0"),end=range[2].padStart(5,"0");
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start)&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end)&&start<end?[start,end]:null;
}
export function splitReportSlot(slot:ReportSlot,cut:string,id:string):[ReportSlot,ReportSlot]|null{
  const bounds=reportTimeBounds(slot.time);
  if(!bounds||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(cut)||cut<=bounds[0]||cut>=bounds[1])return null;
  return [{...slot,time:bounds[0]+"—"+cut,heads:undefined},newReportSlot(id,cut+"—"+bounds[1],slot.half)];
}
export function mergeReportSlots(a:ReportSlot,b:ReportSlot):ReportSlot|null{
  const first=reportTimeBounds(a.time),second=reportTimeBounds(b.time);
  if(!first||!second||first[1]!==second[0]||a.items.length+b.items.length>32)return null;
  return {...a,time:first[0]+"—"+second[1],items:[...a.items,...b.items],heads:undefined};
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
function slotLines(slots:ReportSlot[],branch=false):string[]{
  return slots.flatMap(slot=>{
    const lines=slot.items.filter(item=>item.state==="ready"&&item.text.trim()).map(item=>item.text);
    return ["⏰"+slot.time,...(branch?["应出勤："+(slot.heads?.expected??""),"实际出勤："+(slot.heads?.actual??"")]:[]),
      ...(lines.length?numbered(lines):["1."])];
  });
}
function halfLines(numbers:ReportNumbers):string[]{
  // The company half-day template uses bare headcount labels and a full-width rate colon.
  return ["应出勤人数"+(numbers.expected?" "+numbers.expected:""),
    "实际出勤人数"+(numbers.actual?" "+numbers.actual:""),"出勤率："+numbers.rate];
}
export function renderReportBody(date:string,draft:ReportDraft):string{
  const {campus,role,teacher}=draft.identity;
  const company=draft.type==="weekend";
  const dayName="日一二三四五六"[weekday(date)];
  const count=draft.studentCount.trim();
  const studentCount=!company&&/^[0-9０-９]+$/u.test(count)?count+"人":draft.studentCount;
  const head=[campus+" "+role+"  "+teacher,
    "日期："+Number(date.slice(5,7))+"月"+Number(date.slice(8,10))+(company?"日  星期":"号  周")+dayName,
    draft.monthWeek,"带生人数："+studentCount,"工作内容："];
  const planTitle=draft.nextWeek&&(draft.type==="branch"||weekday(date)===0)?"下周计划：":"明日计划：";
  if(draft.type==="branch")return [...head,...slotLines(draft.slots,true),
    "今日总结：",...numberLines(draft.summary),planTitle,...numberLines(draft.plan),
    "今日课消："+draft.todayLessons,"出勤率："+(draft.branchRate??""),"截止目前课消总计："+(draft.branchLessonTotal??"")].join("\n");
  const morning=slotLines(draft.slots.filter(slot=>slot.half==="am")),afternoon=slotLines(draft.slots.filter(slot=>slot.half==="pm"));
  const content=draft.type==="weekday"?slotLines(draft.slots):draft.type==="brief"?[...morning,...afternoon]:[
    ...morning,"","",...halfLines(draft.attendance.am),"","",
    ...afternoon,"","",...halfLines(draft.attendance.pm),"","",
    "数据汇总","应出勤:"+draft.attendance.day.expected,"实际出勤:"+draft.attendance.day.actual,"出勤率:"+draft.attendance.day.rate,
    "","","今日课消："+draft.todayLessons,"当月总课消:"+draft.monthLessons,"","",
  ];
  return [...head,...content,"今日总结：",...numberLines(draft.summary),
    planTitle,...numberLines(draft.plan)].join("\n");
}

export const genericReportTasks:ReadonlyArray<{category:ReportCategory;text:string}>=[
  {category:"督学管理",text:"布置课堂任务"},{category:"督学管理",text:"巡堂、维持纪律"},
  {category:"督学管理",text:"检查后台学习数据"},{category:"家校沟通",text:"群内分享学生上课情况"},
  {category:"学科辅导",text:"检查笔记及草稿"},{category:"学科辅导",text:"批改试卷、讲解错题"},
  {category:"家校沟通",text:"家长反馈及面聊"},{category:"教学办公",text:"填写学习进度表"},
  {category:"教学办公",text:"统计整理课消"},{category:"日常事务",text:"打扫卫生、机器充电"},
];
export function reportItemCategory(item:{category?:ReportCategory;ref?:ReportRef}):ReportCategory{
  return item.category??(item.ref?.kind==="learning"?"学科辅导":item.ref?.kind==="parent"?"家校沟通":
    item.ref?.kind==="office"?"教学办公":item.ref?.kind==="attendance"?"督学管理":"日常事务");
}
export function reusableReportItems(slot:ReportSlot):ReportItem[]{
  return slot.items.filter(item=>item.state==="ready"&&item.text.trim()&&
    (!item.ref||item.ref.kind==="library"&&!item.ref.studentIds.length));
}
export function confirmedReportItems(report:ReportRevision):ReportItem[]{
  if(report.state!=="confirmed")return [];
  const lines=(value:string)=>value.split(/\r\n?|\n/).map(line=>line.trim());
  const confirmed="\n"+lines(report.body).map(line=>line.replace(/^\d+[.．、]\s*/,"")).join("\n")+"\n";
  return report.draft.slots.flatMap(slot=>slot.items.filter(item=>item.state==="ready"&&
    item.text.trim()&&confirmed.includes("\n"+lines(item.text.trim()).join("\n")+"\n")));
}
export function reportSummaryDraft(slots:readonly ReportSlot[]):string{
  const grouped=new Map<ReportCategory,Set<string>>();
  for(const slot of slots)for(const item of slot.items){
    const text=item.text.trim().replace(/\s+/g," ");
    if(item.state!=="ready"||!text)continue;
    const category=reportItemCategory(item),group=grouped.get(category)??new Set<string>();
    group.add(text);grouped.set(category,group);
  }
  return [...grouped].map(([category,entries])=>category+"："+[...entries].join("；")).join("\n");
}

export function useReportStructure(date:string,settings:ReportSettings,previous:ReportDraft):ReportDraft{
  return {...newReportDraft(date,settings,previous.type),
    slots:previous.slots.map(({id,time,half})=>({id,time,half,items:[]}))};
}
