import type { BillableVisit, ClockBackfill, FeeDay } from "./course-hours-model";
import type { GroupSlot, GroupView, GroupVisit } from "./group-attendance";
import { attendanceHalfDays, shanghaiMinute, shanghaiParts, weekday } from "./schedule-calendar";

export interface BackfillFields {
  start: string; end: string; onsite: string; study: string; nonBillable: string; content: string;
}
export interface PastedAttendance extends BackfillFields {
  name: string; original: string; statedDate: string; unclear: boolean;
}
export interface BackfillRow extends PastedAttendance {
  studentId: string; verified: boolean; target: BillableVisit | null; reason: string; baseline?: BillableVisit;
}
export interface BackfillLearningInput {
  studentId:string; date:string; attendanceId:string; attendanceRevision:number; subject:string; content:string; supplement:boolean;
}
type Times = { start: number; end: number; inferred: "start" | "end" | null };
export type BackfillPreview = { kind: "missing" | "conflict"; message: string; times?: Times; visit?: BillableVisit } |
  { kind: "new" | "existing" | "correct"; times: Times; visit?: BillableVisit; details: ClockBackfill };
export const blankFields:BackfillFields={start:"",end:"",onsite:"",study:"",nonBillable:"",content:""};
export const normalizeName=(name:string)=>name.normalize("NFKC").trim().replace(/\s+/g,"");

const chineseDigits="零一二三四五六七八九";
const chineseNumber="[〇零一二两三四五六七八九十]{1,3}";
function decimalNumber(value:string):string {
  const digits=value.replace(/[〇两]/g,c=>c==="〇"?"零":"二");
  if(digits.length===1&&digits!=="十")return String(chineseDigits.indexOf(digits));
  const [tens,ones,...rest]=digits.split("十");
  return rest.length||ones===undefined||tens.length>1||ones.length>1||tens==="零"||ones==="零"?value:
    String((tens?chineseDigits.indexOf(tens):1)*10+(ones?chineseDigits.indexOf(ones):0));
}

export function durationSeconds(raw:string):number|null {
  const value=raw.normalize("NFKC").trim().replace(/\s+/g,"")
    .replace(new RegExp(chineseNumber,"g"),decimalNumber)
    .replace(/^(\d+)(?:个?半小时|小时半)$/,"$1小时30分").replace(/^半小时$/,"30分").replace(/个(?=小时)/g,"");
  if(!value)return null;
  const hm=/^(\d{1,2})(?:小时|时)(?:(\d{1,2})(?:分钟|分))?$/.exec(value);
  const min=/^(\d{1,4})(?:分钟|分)$/.exec(value);
  const hours=/^(\d{1,2}(?:\.\d{1,4})?)(?:小时|时|h)?$/i.exec(value);
  const seconds=hm&&Number(hm[2]??0)<60?Number(hm[1])*3600+Number(hm[2]??0)*60:
    min?Number(min[1])*60:hours?Math.round(Number(hours[1])*3600):NaN;
  return Number.isSafeInteger(seconds)&&seconds>=0&&seconds<=86400?seconds:null;
}
const timePattern=/^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
export const backfillClockLabel=(value:number|null)=>value===null?"":shanghaiParts(value).time+
  (Math.floor(value/1000)%60?":"+String(Math.floor(value/1000)%60).padStart(2,"0"):"");
function timestamp(date:string,value:string) {
  const match=timePattern.exec(value.normalize("NFKC").trim());
  if(!match)return null;
  const minute=shanghaiMinute(date,match[1].padStart(2,"0")+":"+match[2]);
  return minute===null?null:minute+Number(match[3]??0)*1000;
}
export function resolveBackfillTime(date:string,fields:BackfillFields,baseline?:BillableVisit):
  { times:Times; study:number|null; nonBillable:number|null }|{ kind:"missing"|"conflict"; message:string } {
  let start=baseline&&fields.start===backfillClockLabel(baseline.inAt)?baseline.inAt:timestamp(date,fields.start);
  let end=baseline&&fields.end===backfillClockLabel(baseline.outAt)?baseline.outAt:timestamp(date,fields.end);
  const onsite=durationSeconds(fields.onsite),study=durationSeconds(fields.study),nonBillable=durationSeconds(fields.nonBillable);
  if(fields.start&&start===null||fields.end&&end===null||fields.onsite&&(onsite===null||onsite===0)||
    fields.study&&study===null||fields.nonBillable&&nonBillable===null)
    return {kind:"conflict",message:"检查时间格式及所填时长。"};
  let inferred:Times["inferred"]=null;
  const dayStart=shanghaiMinute(date,"00:00");
  if(start===null&&end!==null&&onsite){start=end-onsite*1000;inferred="start";}
  if(end===null&&start!==null&&onsite){end=start+onsite*1000;inferred="end";}
  if(start===null||end===null)return {kind:"missing",message:"填写到校与离校，或一个时刻加连续在校时长。"};
  if(dayStart===null||end>=dayStart+86400000||start<dayStart||end<=start||onsite!==null&&end-start!==onsite*1000)
    return {kind:"conflict",message:"到离校时间与在校时长矛盾，或跨越机构日期。"};
  if((study??0)*1000>end-start||(nonBillable??0)*1000>end-start)
    return {kind:"conflict",message:"学习或不计费时长超过在校时长。"};
  return {times:{start,end,inferred},study,nonBillable};
}

export const overlaps=(start:number,end:number,otherStart:number|null,otherEnd:number|null)=>
  otherStart!==null&&start<(otherEnd??Infinity)&&otherStart<end;

export function backfillPreview(date:string,slot:GroupSlot,row:BackfillRow,day:FeeDay,groups:GroupVisit[],now:number):BackfillPreview {
  if(!row.studentId)return {kind:"conflict",message:"请人工选择学生。"};
  const interval=resolveBackfillTime(date,row,row.baseline);
  if("kind" in interval)return interval;
  const {times,study,nonBillable}=interval;
  const {start,end}=times;
  const halves=attendanceHalfDays(date,"day",start,end);
  if(end>now||slot!=="day"&&!halves.includes(slot))return {kind:"conflict",message:"实际时间在未来或与所选场次不符。",times};
  const visits=day.visits.filter(visit=>visit.studentId===row.studentId);
  const exact=visits.filter(visit=>visit.inAt===start&&visit.outAt===end);
  const original=row.target??exact[0];
  const latest=original&&visits.find(v=>v.id===original.id&&v.kind===original.kind);
  if(row.target&&(!latest||latest.revision!==row.target.revision))
    return {kind:"conflict",message:"原考勤版本已变化，请重新选择。",times,visit:latest};
  if(exact.length>1||latest?.attendanceNeedsReview||latest?.contradictions?.length||latest?.status==="conflict"||
    groups.some(g=>g.studentId===row.studentId&&(g.slot==="day"||halves.includes(g.slot))&&(g.status==="leave"||g.status==="absent")))
    return {kind:"conflict",message:"先核对重叠、请假或缺勤记录。",times,visit:latest};
  const other=visits.find(v=>v.id!==latest?.id&&(overlaps(start,end,v.inAt,v.outAt)||
    v.kind==="group"&&v.inAt===null&&(v.slot==="day"||halves.includes(v.slot))));
  if(other&&(!latest||other.kind!=="group"||other.inAt!==null))
    return {kind:"conflict",message:"该时间与原考勤重叠。核对后可选择原到离校记录更正。",times,visit:other};
  if((study!==null||nonBillable!==null)&&latest&&latest.kind!=="clock")
    return {kind:"conflict",message:"原来源是精确签到或分组考勤，请从原入口补充时长。",times,visit:latest};
  const details={studySeconds:study??latest?.backfill?.studySeconds??null,
    nonBillableMs:nonBillable===null?(latest?.backfill?.nonBillableMs??null):nonBillable*1000,original:row.original||latest?.backfill?.original||""};
  if((details.studySeconds??0)*1000>end-start||(details.nonBillableMs??0)>end-start)
    return {kind:"conflict",message:"更正后原时长超过本次在校时间，请录入已核对数值。",times,visit:latest};
  if(latest&&latest.inAt===start&&latest.outAt===end&&details.studySeconds===(latest.backfill?.studySeconds??null)&&
    details.nonBillableMs===(latest.backfill?.nonBillableMs??null))
    return {kind:"existing",times,visit:latest,details};
  if(row.original.length>2000)return {kind:"conflict",message:"单行原文超过 2000 字，请拆分后核对。",times,visit:latest};
  return {kind:latest?"correct":"new",times,visit:latest,details};
}

export function expectedBackfillStudents(week:GroupView,date:string,slot:GroupSlot):string[]{
  if(week.enabled)return [...new Set(week.visits.filter(row=>row.date===date&&row.planState==="expected"&&
    (slot==="day"||row.slot==="day"||row.slot===slot)).map(row=>row.studentId))];
  const day=weekday(date);
  const weekdayKey=(["tue","wed","thu","fri"] as const)[day-2];
  if(day!==0&&day!==6)return weekdayKey?week.roster[weekdayKey]:[];
  const prefix=day===6?"sat":"sun";
  return slot==="day"?[...new Set([...week.roster[prefix==="sat"?"sat-am":"sun-am"],...week.roster[prefix==="sat"?"sat-pm":"sun-pm"]])]:
    week.roster[prefix+"-"+slot as keyof GroupView["roster"]];
}

const tableNames:Record<string,keyof BackfillFields|"name"|"statedDate">={
  姓名:"name",学生:"name",学生姓名:"name",日期:"statedDate",到课日期:"statedDate",到校:"start",到校时间:"start",实际到校时间:"start",
  离校:"end",离校时间:"end",实际离校时间:"end",在校时长:"onsite",实际在校时长:"onsite",
  学习时长:"study",实际学习时长:"study",不计费时长:"nonBillable",学习内容:"content",督学事项:"content",学习内容及督学事项:"content",
};
const timeText="[0-2]?\\d:[0-5]\\d(?::[0-5]\\d)?";
const numeral="(?:\\d{1,4}|"+chineseNumber+")";
const qtyText=numeral+"\\s*(?:个?半小时|小时半)|半小时|(?:\\d+(?:\\.\\d+)?|"+chineseNumber+
  ")\\s*个?(?:小时|时)(?:\\s*"+numeral+"\\s*(?:分钟|分))?|"+numeral+"\\s*(?:分钟|分)";
const spokenClock=new RegExp("(上午|下午|晚上|中午|凌晨)?\\s*("+numeral+")(?:点钟?|时|時)(?:\\s*(半|一刻|三刻|"+numeral+"分?))?","g");
const fullDate=/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]/;
function natural(original:string):PastedAttendance{
  let text=original.normalize("NFKC").trim();
  const statedDate=fullDate.exec(text)?.[0]??"";
  if(statedDate)text=text.replace(statedDate,"").trim();
  const name=/^[^\s:：,，;；\d]+?(?=$|[\s:：,，;；\d]|(?:上午|下午|晚上|中午|凌晨)\s*[零〇一二两三四五六七八九十\d])/.exec(text)?.[0]??"";
  text=text.slice(name.length).replace(/^[\s:：,，;；]+/,"");
  let unclear=false;
  const uncertainTime=/(?:几点|几小时|还没(?:走|到)|没到校|未到校|未离校|尚未(?:到|走)|(?:计划|预计|打算|大约|大概|可能).*(?:点|:\d)|(?:点|:\d{2}).*(?:或者|或是|左右|以后|之前))/;
  const timeUncertain=uncertainTime.test(text);
  if(!timeUncertain)text=text.replace(spokenClock,(part,half:string|undefined,rawHour:string,rawMinute:string|undefined)=>{
    const numeric=(raw:string)=>Number(/^\d+$/.test(raw)?raw:decimalNumber(raw));
    const hours=numeric(rawHour);
    const minutes=rawMinute==="半"?30:rawMinute==="一刻"?15:rawMinute==="三刻"?45:rawMinute?numeric(rawMinute.replace(/分$/,"")):0;
    if(!(hours>=0&&hours<=23&&minutes>=0&&minutes<60)||!half&&hours>=1&&hours<=12){
      unclear=true;return "［"+part+"］";
    }
    return (half??"")+hours+":"+String(minutes).padStart(2,"0");
  }).replace(/(上午|下午|晚上|中午|凌晨)\s*(\d{1,2})(:[0-5]\d(?::[0-5]\d)?)/g,(part,half:string,rawHours:string,minutes:string)=>{
    const hours=Number(rawHours);
    const ambiguous=hours>23||hours===0&&half!=="凌晨"||half==="凌晨"&&hours>6||half==="上午"&&hours>=12||
      half==="晚上"&&hours===12||half==="中午"&&hours!==1&&(hours<11||hours>13);
    if(ambiguous){unclear=true;return "［"+part+"］";}
    const addTwelve=half==="中午"?hours===1:(half==="下午"||half==="晚上")&&hours<12;
    return String(addTwelve?hours+12:hours)+minutes;
  });
  if(timeUncertain)unclear=true;
  const take=(pattern:RegExp)=>{const match=pattern.exec(text);if(match)text=text.replace(match[0]," ");return match;};
  const range=timeUncertain?null:take(new RegExp("("+timeText+")\\s*(?:[-—–~至到])\\s*("+timeText+")"));
  const clock=(label:string)=>take(new RegExp("(?:("+timeText+")\\s*(?:才|就|已经)?\\s*(?:"+label+")|(?:"+label+")\\s*[:：]?\\s*("+timeText+"))"));
  const a=range||timeUncertain?null:clock("实际到校|到校|到课|签到"),
    b=range||timeUncertain?null:clock("实际离校|离校|签退|离开|走了|走(?!读|访|神)");
  const duration=(label:string)=>{
    const match=new RegExp("(?:"+label+")\\s*[:：]?\\s*("+qtyText+")").exec(text);
    if(!match)return "";
    if(/^\s*(?:左右|多|以上|以下|不到|或者|或是)/.test(text.slice(match.index+match[0].length))){
      unclear=true;
      return "";
    }
    text=text.replace(match[0]," ");
    return match[1];
  };
  const study=duration("实际学习时长|学习时长|实际学习|学习了"),nonBillable=duration("不计费时长|不计费|免计费");
  const onsite=duration("连续在校时长|在校时长|连续在校|在校|待了|来了|待在校")||take(new RegExp("^(?:[\\s,，;；]+)?("+qtyText+")(?:\\s|[,，;；。]|$)"))?.[1]||"";
  if(new RegExp(timeText).test(text)||text.search(spokenClock)>=0)unclear=true;
  return {name,statedDate,start:range?.[1]??a?.[1]??a?.[2]??"",end:range?.[2]??b?.[1]??b?.[2]??"",onsite,study,nonBillable,
    content:text.trim().replace(/^[,，;；。\s]+/,""),original,unclear};
}
// Excel's quoted TSV cells may contain tabs, double quotes, and line breaks.
function tsv(text:string) {
  const rows:{cells:string[];original:string}[]=[];
  let cells:string[]=[],cell="",rowStart=0,quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'&&(quoted||!cell)){
      if(quoted&&text[i+1]==='"'){cell+='"';i++;}
      else quoted=!quoted;
    }else if(!quoted&&(c==="\t"||c==="\n")){
      cells.push(cell.trim());cell="";
      if(c==="\n"){rows.push({cells,original:text.slice(rowStart,i).replace(/\r$/,"")});cells=[];rowStart=i+1;}
    }else cell+=c;
  }
  rows.push({cells:[...cells,cell.trim()],original:text.slice(rowStart)});
  return {rows:rows.filter(row=>row.cells.some(Boolean)),quoted};
}
export function parseBackfillPaste(text:string):PastedAttendance[]{
  if(!text.includes("\t"))return text.split(/\r?\n/).filter(line=>line.trim()).map(natural);
  const {rows,quoted}=tsv(text);
  const header=rows[0]?.cells.map(value=>tableNames[value.replace(/\s+/g,"")])??[];
  const hasHeader=header.includes("name")&&header.some(field=>field==="start"||field==="end"||field==="onsite");
  const positional=["name","start","end","onsite","study","nonBillable","content"] as const;
  return (hasHeader?rows.slice(1):rows).map(({cells,original})=>{
    const row:PastedAttendance={...blankFields,name:"",original,statedDate:"",unclear:quoted};
    for(let i=0;i<cells.length;i++){
      const field=(hasHeader?header:positional)[i];
      if(!field){if(cells[i])row.unclear=true;continue;}
      row[field]=field==="content"&&row.content?[row.content,cells[i]].filter(Boolean).join("；"):cells[i];
    }
    return row;
  });
}
