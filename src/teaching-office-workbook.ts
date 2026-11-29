import type { Worksheet } from "exceljs";
import type { OfficeEdit, OfficeItem, OfficeKind } from "./teaching-office-model";
import { WorkspaceFault } from "./workspace-fault";
import { templateLayout } from "./signin-sheets";
import { fillTemplate, hasTemplateCell, putTemplateText } from "./template-fill";
import { isLegacyXls, nativeXls } from "./native-xls-template";
import { studyHours } from "./schedule-calendar";

const fail=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const progressHeaders:Record<string,string>={A2:"时间",B2:"学习章节",C2:"每章节用时",D2:"每章节学前正答率",E2:"每章节学后正答率",
 F2:"健康度",G2:"习惯评价",K2:"目标完成",L2:"当日整体进度完成率",M2:"学生签名",N2:"督学师签名",O2:"主管签名",A30:"问题/干预"};
const blocks=[[3,9],[10,18],[19,22],[23,25],[26,29]] as const;
const mergeList=(sheet:Worksheet)=>(sheet.model as unknown as {merges?:string[]}).merges??[];
export type OfficeLayout={template:Buffer;sheets:Worksheet[];format:"xlsx"|"xls"};
export async function loadOfficeLayout(bytes:Buffer,kind:OfficeKind,legacy=false):Promise<OfficeLayout>{
 if(legacy&&(kind!=="parent"||!isLegacyXls(bytes)))fail("请选择机构原有的 XLS 家校沟通表。");
 const inspect=legacy?await nativeXls(bytes):bytes;
 templateLayout(inspect, true);
 const Excel=require("./exceljs.runtime.js") as typeof import("exceljs"), book=new Excel.Workbook();
 try{await book.xlsx.load(new Uint8Array(inspect).buffer);}
 catch{fail("无法读取本机机构模板。请核对原文件格式。");}
 const main=book.worksheets[0];
 if(!main||main.state!=="visible"&&main.state!==undefined)fail("找不到可用的模板首张工作表。");
 const merges=mergeList(main);
 if(kind==="weekly"){
  if(book.worksheets.some(sheet=>sheet.state==="hidden"||sheet.state==="veryHidden"||sheet.rowCount<5||sheet.columnCount!==15||
   !["A1:O1","A3:C3","G3:H3","J3:M3"].every(range=>mergeList(sheet).includes(range))))
    fail("复盘专属副本的每张工作表须采用已核对的 A:O 十五栏和原表头。");
  for(const sheet of book.worksheets)for(let row=5;row<=sheet.rowCount;row++)
   if(Array.from({length:15},(_,index)=>sheet.getCell(row,index+1)).some(cell=>cell.value!==null))
     fail("复盘模板含历史正文。请选择机构确认已清空正文的专属副本。");
 }
 if(kind==="parent"&&(main.rowCount<32||main.columnCount<9||!["A1:I1","A2:I2","A5:B5","A7:B9","A10:B11","C5:I6","C7:I9","C28:I30","C31:I32"].every(range=>merges.includes(range))))
  fail("家校沟通模板需采用已登记的四周 A1:I32 版式。");
 if(kind==="progress"&&(book.worksheets.map(sheet=>sheet.name).join(",")!=="Sheet1,Sheet2,Sheet3"||main.rowCount<30||main.columnCount<15||
  !["A1:O1","G2:J2","B30:O30",...blocks.map(([a,b])=>"A"+a+":A"+b)].every(range=>merges.includes(range))||
  !Object.entries(progressHeaders).every(([cell,text])=>main.getCell(cell).text.trim()===text)))fail("模板与本机登记的周进度表结构不符。");
 for(const sheet of kind==="weekly"?[]:book.worksheets.slice(1)){
  if(sheet.actualRowCount>0)fail("辅助工作表含原有数据。请使用机构确认可复用的空白模板，工作表不会被删除或重建。");
 }
 return {template:bytes,sheets:book.worksheets,format:legacy?"xls":"xlsx"};
}
function applyLayout(layout:OfficeLayout, edits:Map<string,string>){
 if(layout.format==="xls")return nativeXls(layout.template,edits);
 return fillTemplate(layout.template,[edits,...layout.sheets.slice(1).map(()=>new Map<string,string>())]);
}

const chapterSlots=(sheet:Worksheet,start:number,end:number)=>Array.from({length:end-start+1},(_,i)=>start+i)
 .filter(r=>hasTemplateCell(sheet,"B"+r));

export async function progressWorkbook(layout:OfficeLayout,item:OfficeItem,manual?:OfficeEdit):Promise<Buffer>{
 const sheet=layout.sheets[0],edits=new Map<string,string>(), groups=new Map<string,OfficeItem["facts"]>();
 for(const fact of item.facts){
  if(!groups.has(fact.date))groups.set(fact.date,[]);
  groups.get(fact.date)!.push(fact);
 }
 const dates=[...groups].sort(([left],[right])=>left.localeCompare(right));
 if(dates.length>blocks.length)fail("周进度模板只有 "+blocks.length+" 个日期块。请核对日期范围或选用机构认可的模板。");
 const metrics=new Map((manual?.metrics??[]).map(m=>[m.factId+"/"+m.metric,m]));
 const put=(address:string,text:string)=>putTemplateText(sheet,edits,address,text);
 for(const [index,[start,end]] of blocks.entries()){
  const [date,facts]=dates[index]??["",[]];
  const slots=chapterSlots(sheet,start,end);
  if(facts.length>slots.length)fail("周进度模板第 "+(index+1)+" 个日期块只有 "+slots.length+" 个学习记录位置。");
  // Date cells and printable facts are worksheet values. Labels, checklists and signatures stay with their template.
  put("A"+start,date);
  for(const [position,row] of slots.entries()){
   const fact=facts[position];
   put("B"+row,fact?[fact.subject,fact.content,fact.topic].filter(Boolean).join(" · "):"");
   for(const [metric,column] of [["duration","C"],["before","D"],["after","E"],["health","F"],["progress","L"]] as const){
    const entry=fact&&metrics.get(fact.id+"/"+metric);
    put(column+row,entry?entry.value+entry.unit:metric==="duration"&&fact?.minutes!=null?fact.minutes+"分钟":"");
   }
   put("K"+row,fact?.completion??"");
   for(const col of ["M","N","O"]){
    const c=sheet.getCell(col+row);
    if(c.master.text.trim())fail("原模板的签字区有内容，请选择签字区为空的机构原件副本。");
   }
  }
 }
 put("B30",[manual?.issues??item.issues,...item.facts.flatMap(f=>[f.issue,f.intervention])].filter(Boolean).join("；"));
 return applyLayout(layout,edits);
}

const monthSlots=[5,12,19,26];
const withoutRevision=(value:string)=>value.replace(/（(?:专项训练|考试)?第 \d+ 版(?:，方案第 \d+ 版)?）$/u,"");
export async function parentWorkbook(layout:OfficeLayout,item:OfficeItem,manual?:OfficeEdit):Promise<Buffer>{
 const sheet=layout.sheets[0],edits=new Map<string,string>(),weeks=item.weeks??[];
 if(weeks.length>monthSlots.length)fail("原家校沟通模板只有四个周块。此范围超出容量，请人工核对机构要求。");
 const put=(address:string,text:string)=>putTemplateText(sheet,edits,address,text);
 put("C4",item.grade);
 put("F4",item.alias);
 for(const [index,start] of monthSlots.entries()){
  const week=weeks[index];
  const summarize=(values:(string|undefined)[])=>values.filter(Boolean).join("；");
  put("C"+start,week?summarize([week.range.from+" 至 "+week.range.to,...week.concerns]):"");
  put("C"+(start+2),week?summarize([week.attendance,...week.learning,...week.results.map(withoutRevision),week.review?.issues,week.review?.next,
   ...(index===weeks.length-1?[manual?.issues??item.issues,manual?.next??item.next]:[])]):"");
  put("C"+(start+5),week?summarize([...week.contacts,...week.statuses]):"");
 }
 return applyLayout(layout,edits);
}

export function officeWorkbook(kind:OfficeKind,layout:OfficeLayout,item:OfficeItem,manual:OfficeEdit|undefined,_at:string){
 return kind==="parent"?parentWorkbook(layout,item,manual):progressWorkbook(layout,item,manual);
}

export async function teamWorkbook(layout:OfficeLayout,items:OfficeItem[],edits:Map<string,OfficeEdit>):Promise<Buffer>{
 const sections=layout.sheets.map(sheet=>{
  const slots:number[]=[];
  for(let row=5;row<=sheet.rowCount;row++){
   if(!["A","B","C"].every(col=>hasTemplateCell(sheet,col+row)))break;
   slots.push(row);
  }
  return {sheet,slots};
 });
 const capacity=sections.reduce((total,section)=>total+section.slots.length,0);
 if(items.length>capacity)fail("原周复盘模板只有 "+capacity+" 个可填写的学生位置，请先核对名单。");
 let next=0;
 const filled=sections.map(({sheet,slots})=>{
  const values=new Map<string,string>();
  const learningColumn=[2,3,4].some(row=>{
   const title=sheet.findRow(row)?.findCell(4)?.master.value;
   return typeof title==="string"&&/实际学习|学习时长/.test(title);
  });
  for(const row of slots){
   const index=next++,item=items[index],manual=item&&edits.get(item.id);
   const put=(col:string,text:string)=>putTemplateText(sheet,values,col+row,text);
   put("A",item?String(index+1):"");
   put("B",item?.alias??"");put("C",item?.grade??"");
   put("D",learningColumn&&item?.attendance?.days!==undefined
     ?(item.attendance.studySeconds==null?"":studyHours(item.attendance.studySeconds))
     :item?.attendance?.minutes!=null?item.attendance.minutes+" 分钟":"");
   put("E",""); // This institution indicator has no verified data.
   put("F",item?.contacts?.join("；")??"");
   put("G",item?.plans.map(withoutRevision).join("；")??"");
   put("H",item?[...item.facts.map(f=>f.content+" · "+f.completion),...item.checks.map(withoutRevision)].join("；"):"");
   const habits=item?.facts.flatMap(f=>f.tags)??[];
   for(const [col,pattern] of [["I",/作业/],["J",/草稿/],["K",/笔记/],["L",/审题/],["M",/错题/]] as const)
    put(col,[...new Set(habits.filter(h=>pattern.test(h)))].join("；"));
   put("N",item?[manual?.issues??item.issues,...item.facts.flatMap(f=>[f.issue,f.intervention])].filter(Boolean).join("；"):"");
   put("O",item?[manual?.evaluation??item.evaluations,manual?.next??item.next,...(item.followUps??[])].filter(Boolean).join("；"):"");
  }
  return values;
 });
 return fillTemplate(layout.template,filled);
}
