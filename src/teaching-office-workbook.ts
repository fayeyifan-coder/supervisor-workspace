import type { Workbook, Worksheet } from "exceljs";
import type { Metric, OfficeEdit, OfficeItem, OfficeKind } from "./teaching-office-model";
import { WorkspaceFault } from "./workspace-fault";
import { templateLayout } from "./signin-sheets";

const fail=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const progressHeaders:Record<string,string>={A2:"时间",B2:"学习章节",C2:"每章节用时",D2:"每章节学前正答率",E2:"每章节学后正答率",
 F2:"健康度",G2:"习惯评价",K2:"目标完成",L2:"当日整体进度完成率",M2:"学生签名",N2:"督学师签名",O2:"主管签名",A30:"问题/干预"};
const blocks=[[3,9],[10,18],[19,22],[23,25],[26,29]] as const;
const mergeList=(sheet:Worksheet)=>(sheet.model as unknown as {merges?:string[]}).merges??[];
export async function loadOfficeLayout(bytes:Buffer,kind:OfficeKind):Promise<Worksheet>{
 templateLayout(bytes, true);
 const Excel=require("./exceljs.runtime.js") as typeof import("exceljs"), book=new Excel.Workbook();
 try{await book.xlsx.load(new Uint8Array(bytes).buffer);}
 catch{fail("无法读取本机 XLSX 模板。旧 XLS 请在本机另存为 XLSX。");}
 const main=book.worksheets[0];
 if(!main||main.state!=="visible"&&main.state!==undefined)fail("找不到可用的模板首张工作表。");
 const merges=mergeList(main);
 if(kind==="weekly"&&(main.rowCount<5||main.columnCount<15||!["A1:O1","A3:C3","G3:H3","J3:M3"].every(range=>merges.includes(range))))
  fail("复盘模板需采用已登记的 A:O 表头与合并结构。");
 if(kind==="parent"&&(main.rowCount<32||main.columnCount<9||!["A1:I1","A2:I2","A5:B5","A7:B9","A10:B11","C5:I6","C7:I9","C28:I30","C31:I32"].every(range=>merges.includes(range))))
  fail("家校沟通模板需采用已登记的四周 A1:I32 版式。");
 if(kind==="progress"&&(main.rowCount<30||main.columnCount<15||
  !["A1:O1","G2:J2","B30:O30",...blocks.map(([a,b])=>"A"+a+":A"+b)].every(range=>merges.includes(range))||
  !Object.entries(progressHeaders).every(([cell,text])=>main.getCell(cell).text.trim()===text)))fail("模板与本机登记的周进度表结构不符。");
 return main;
}
type Extra={label:string;text:string};
const titles:Record<Metric,string>={duration:"章节用时",before:"学前正答率",after:"学后正答率",health:"健康度",progress:"整体进度完成率",effective:"有效占比"};

function copyLayout(book:Workbook,source:Worksheet,name:string,rows:number,columns:number) {
 const target=book.addWorksheet(name);
 for(let c=1;c<=columns;c++)target.getColumn(c).width=source.getColumn(c).width??source.properties.defaultColWidth??12;
 for(let r=1;r<=rows;r++){
  target.getRow(r).height=source.getRow(r).height??source.properties.defaultRowHeight??20;
  for(let c=1;c<=columns;c++){
   const style=source.getCell(r,c).style;
   target.getCell(r,c).style=structuredClone({font:style.font,fill:style.fill,border:style.border,
    alignment:{...style.alignment,wrapText:true,shrinkToFit:false},numFmt:"@"});
  }
 }
 for(const range of mergeList(source)){
  const end=/:[A-Z]+([0-9]+)$/.exec(range);
  if(end&&Number(end[1])<=rows)target.mergeCells(range);
 }
 const page=source.pageSetup;
 target.pageSetup={...target.pageSetup,paperSize:page.paperSize??9,orientation:page.orientation??"portrait",
  margins:page.margins,printArea:"A1:"+target.getCell(rows,columns).address,fitToPage:true,fitToWidth:1,fitToHeight:rows<=35?1:0,
  horizontalCentered:page.horizontalCentered,verticalCentered:page.verticalCentered};
 return target;
}

function addExtra(book:Workbook,notes:Extra[]){
 if(!notes.length)return;
 const tab=book.addWorksheet("记录明细与来源");
 tab.columns=[{header:"栏目",width:28},{header:"记录",width:87}];
 for(const entry of notes){
  if(!entry.text)continue;
  // Bound each printed fragment and never truncate the original entry.
  for(const line of entry.text.split("\n")){
   const pieces=Array.from(line).reduce<string[]>((parts,char,index)=>{
    if(index%36===0)parts.push("");parts[parts.length-1]+=char;return parts;
   },[]);
   for(const [index,piece] of pieces.entries()){
    const row=tab.addRow([index===0?entry.label:"（续）",piece]);row.height=31;
   }
  }
 }
 tab.getRow(1).font={name:"Microsoft YaHei",bold:true,size:11};
 tab.eachRow(row=>row.eachCell(c=>{c.alignment={vertical:"middle",wrapText:true};c.numFmt="@";}));
 tab.pageSetup={paperSize:9,orientation:"portrait",fitToPage:true,fitToWidth:1,fitToHeight:0,
  printArea:"A1:B"+Math.max(1,tab.rowCount),printTitlesRow:"1:1"};
}

function compact(sheet:Worksheet,address:string,text:string,extra:Extra[],label:string){
 if(!text)return;
 const cell=sheet.getCell(address),range=mergeList(sheet).find(r=>r.startsWith(address+":"));
 const final=range?sheet.getCell(range.split(":")[1]):cell;
 const width=Array.from({length:Number(final.col)-Number(cell.col)+1},(_,i)=>sheet.getColumn(Number(cell.col)+i).width??12).reduce((a,b)=>a+b,0);
 const height=Array.from({length:Number(final.row)-Number(cell.row)+1},(_,i)=>sheet.getRow(Number(cell.row)+i).height??24).reduce((a,b)=>a+b,0);
 const chars=Array.from(text).reduce((n,c)=>n+(c.charCodeAt(0)>255?2:1),0);
 const fit=chars<=Math.floor(Math.max(3,width-1)*Math.max(1,Math.floor(height/15)))&&!text.includes("\n");
 if(fit)cell.value=text;
 else{
  const ref=String(extra.length+1);
  extra.push({label:"["+ref+"] "+label,text});cell.value="见明细 "+ref;
 }
}

export async function progressWorkbook(source:Worksheet,item:OfficeItem,manual:OfficeEdit|undefined,at:string):Promise<Buffer>{
 const Excel=require("./exceljs.runtime.js") as typeof import("exceljs"),book=new Excel.Workbook();
 book.creator="Supervisor Workspace";
 const notes:Extra[]=[];
 const groups=new Map<string,OfficeItem["facts"]>();
 for(const fact of item.facts){
  if(!groups.has(fact.date))groups.set(fact.date,[]);
  groups.get(fact.date)!.push(fact);
 }
 const items=[...groups].map(([date,rows]):[string,OfficeItem["facts"]]=>[date,[...rows]]).sort(([left],[right])=>left.localeCompare(right));
 const lookup=new Map((manual?.metrics??[]).map(m=>[m.factId+"/"+m.metric,m]));
 let i=0,page=0;
 do{
  page++;
  const sheet=copyLayout(book,source,page===1?"学习进度":"学习进度（续"+page+"）",30,15);
  for(const [position,title] of Object.entries(progressHeaders)){
   const cell=sheet.getCell(position);cell.value=title;cell.alignment={...cell.alignment,vertical:"middle",wrapText:true};
  }
  const header=sheet.getRow(2);header.height=Math.max(header.height??24,42);
  sheet.getCell("A1").value=item.alias+" "+item.grade+" 学习进度表 "+item.range.from+" 至 "+item.range.to;
  for(const [start,end] of blocks){
   const group=items[i];
   if(!group)break;
   const [date,facts]=group;
   sheet.getCell(start,1).value=date;
   for(let r=start;r<=end&&facts.length;r++){
    const fact=facts.shift()!;
    const put=(col:string,value:string,label:string)=>compact(sheet,col+r,value,notes,fact.date+" "+label);
    const chapter=[fact.subject,fact.content,fact.topic].filter(Boolean).join(" · ");
    put("B",chapter,"学习章节");
    for(const [metric,column] of [["duration","C"],["before","D"],["after","E"],["health","F"],["progress","L"]] as const){
     const supplied=lookup.get(fact.id+"/"+metric);
     if(supplied)put(column,supplied.value+supplied.unit,titles[metric]);
     else if(metric==="duration"&&fact.minutes!==null)put(column,fact.minutes+"分钟","记录的单章节学习用时");
    }
    for(const [col,pattern] of [["G",/专注|听课|提问/],["H",/审题/],["I",/草稿|笔记/],["J",/错题/]] as const){
     put(col,fact.tags.filter(tag=>pattern.test(tag)).join("；"),"学习习惯");
    }
    put("K",fact.completion,"目标完成");
    if(fact.issue||fact.intervention)notes.push({label:date+" 问题与干预",text:[chapter,fact.issue,fact.intervention].filter(Boolean).join("；")});
   }
   if(!facts.length)i++;
  }
  sheet.getCell("B30").value="详见「记录明细与来源」";
 }while(i<items.length);
 const evaluation=manual?.evaluation??item.evaluations,issues=manual?.issues??item.issues,next=manual?.next??item.next;
 notes.push({label:"事实来源",text:(item.reviewRevision?"已确认复盘第 "+item.reviewRevision+" 版":"本次读取实时事实")+" · "+item.digest});
 notes.push({label:manual?"人工综合评价":"已确认复盘评价",text:evaluation});
 notes.push({label:manual?"人工问题分析":"已确认复盘问题分析",text:issues});
 notes.push({label:"下周安排",text:next});
 notes.push({label:"计划与版本",text:item.plans.join("\n")});
 notes.push({label:"检测和已登记成绩",text:item.checks.join("\n")});
 for(const metric of manual?.metrics??[]){
  const fact=item.facts.find(row=>row.id===metric.factId)!;
  notes.push({label:fact.date+" · 手填"+titles[metric.metric],text:metric.value+metric.unit+" · 来源 "+metric.source+" · 填写时间 "+at+" · "+fact.content});
 }
 addExtra(book,notes);
 return Buffer.from(await book.xlsx.writeBuffer({useStyles:true,useSharedStrings:true}));
}

const monthSlots=[5,12,19,26];
export async function parentWorkbook(source:Worksheet,item:OfficeItem,manual:OfficeEdit|undefined):Promise<Buffer>{
 const Excel=require("./exceljs.runtime.js") as typeof import("exceljs"),book=new Excel.Workbook();
 book.creator="Supervisor Workspace";
 const extra:Extra[]=[];
 const weeks=item.weeks??[];
 for(let index=0;index<weeks.length;index+=4){
  const sheet=copyLayout(book,source,index?"家校沟通（续）":"家校沟通",32,9);
  sheet.getCell("A1").value="家校沟通表";
  sheet.getCell("A2").value=item.alias+" · "+item.grade+" · "+item.range.from.slice(0,7)+(index?"（续）":"");
  for(const [cell,label] of Object.entries({A3:"时间",C3:"年级",E3:"督学日期",F3:"学生",G3:"学生情况",I3:"家长",A4:"",C4:item.grade}))sheet.getCell(cell).value=label;
  const height=(r:number,min:number)=>{const row=sheet.getRow(r);row.height=Math.max(row.height??24,min);};
  height(4,42);compact(sheet,"F4",item.alias,extra,"学生姓名");
  sheet.getCell("F4").alignment={...sheet.getCell("F4").alignment,vertical:"middle",wrapText:true};
  for(const [pos,week] of weeks.slice(index,index+4).entries()){
   const start=monthSlots[pos], label="第 "+(index+pos+1)+" 周";
   const text=week.range.from+" 至 "+week.range.to;
   for(const [offset,title] of [[0,label+"学生情况"],[1,"时间和方式"],[2,"学习与解决方案"],[5,"沟通记录与结果"]] as const){
    const cell=sheet.getCell("A"+(start+offset));cell.value=title;
    cell.alignment={...cell.alignment,vertical:"middle",wrapText:true};height(start+offset,32);
   }
   compact(sheet,"C"+start,text,extra,label+"日期");
   compact(sheet,"C"+(start+2),[...week.learning,...week.results,...week.concerns,
    week.review?.evaluation,week.review?.issues,week.review?.next].filter(Boolean).join("；"),extra,label+"学习与跟进依据");
   compact(sheet,"C"+(start+5),[...week.contacts,...week.statuses].join("；"),extra,label+"已登记跟进");
   if(!week.learning.length&&!week.results.length&&!week.contacts.length&&!week.concerns.length)sheet.getCell("C"+(start+2)).value="尚未登记";
   if(week.contacts.length)extra.push({label:label+"沟通方式",text:"已有跟进记录，沟通方式未单独登记。"});
   if(week.review)extra.push({label:label+"确认复盘来源",text:"第 "+week.review.revision+" 版 · "+week.review.digest});
  }
 }
 extra.push({label:"资料来源",text:item.digest},{label:"总体评价",text:manual?.evaluation??item.evaluations},
  {label:"问题分析",text:manual?.issues??item.issues},{label:"居家建议与下月计划",text:manual?.next??item.next},
  {label:"待发送家长反馈初稿",text:manual?.feedback??item.feedback??""});
 addExtra(book,extra);
 return Buffer.from(await book.xlsx.writeBuffer({useStyles:true,useSharedStrings:true}));
}

export function officeWorkbook(kind:OfficeKind,source:Worksheet,item:OfficeItem,manual:OfficeEdit|undefined,at:string){
 return kind==="parent"?parentWorkbook(source,item,manual):progressWorkbook(source,item,manual,at);
}

export async function teamWorkbook(source:Worksheet,items:OfficeItem[],edits:Map<string,OfficeEdit>):Promise<Buffer>{
 const Excel=require("./exceljs.runtime.js") as typeof import("exceljs"),book=new Excel.Workbook(),extra:Extra[]=[];
 const sheet=copyLayout(book,source,"多学生周复盘",items.length+4,15);
 sheet.getCell("A1").value="学生每周复盘 · "+items[0].range.from+" 至 "+items[0].range.to;
 const visits=items.reduce((n,row)=>n+(row.attendance?.count??0),0);
 sheet.getCell("A2").value=items.length+" 名 · 实际到课 "+items.filter(row=>row.attendance?.count).length+" 人 / "+visits+" 人次";
 for(const [cell,label] of Object.entries({A4:"序号",B4:"名字",C4:"年级",D3:"周出勤课时",E3:"有效占比",F3:"家长沟通",G3:"目标完成情况",
   G4:"计划",H4:"实际",I3:"作业",J3:"习惯",J4:"草稿",K4:"笔记",L4:"审题",M4:"错题",N3:"问题/干预",O3:"备注"})){
  sheet.getCell(cell).value=label;
 }
 for(const [index,item] of items.entries()){
  const row=index+5,manual=edits.get(item.id),progress=item.progress;
  sheet.getCell(row,1).value=index+1;sheet.getCell(row,2).value=item.alias;sheet.getCell(row,3).value=item.grade;
  const put=(col:string,value:string,label:string)=>compact(sheet,col+row,value,extra,item.alias+" "+label);
  put("D",item.attendance?item.attendance.count+" 次"+(item.attendance.minutes!==null?" · 在校 "+item.attendance.minutes+" 分钟":""):"","实际到课");
  put("F",item.contacts?.join("\n")??"","已登记诉求与跟进");
  put("G",item.plans.join("\n"),"计划");
  const hasLearning=Boolean(progress?.planned||progress?.skipped||progress?.uncertain||item.facts.length||item.checks.length);
  if(!hasLearning)sheet.getCell("H"+row).value="未登记";
  if(hasLearning)put("H",[progress?"已确认计划项 "+progress.planned+" · 有执行 "+progress.executed+" · 明确完成 "+progress.completed+" · 跳过 "+progress.skipped+" · 待核对来源 "+progress.uncertain:"",
    ...item.facts.map(f=>f.date+" · "+f.content+" · "+f.completion),...item.checks].filter(Boolean).join("\n"),"实际执行与检测");
  const habits=item.facts.flatMap(f=>f.tags);
  for(const [col,pattern] of [["I",/作业/],["J",/草稿/],["K",/笔记/],["L",/审题/],["M",/错题/]] as const){
   put(col,[...new Set(habits.filter(h=>pattern.test(h)))].join("；"),"已登记观察");
  }
  put("N",[manual?.issues??item.issues,...item.facts.flatMap(f=>[f.issue,f.intervention])].filter(Boolean).join("\n"),"问题及教师干预");
  put("O",[manual?.evaluation??item.evaluations,manual?.next??item.next,...(item.followUps??[])].filter(Boolean).join("\n"),"评价及下周安排");
  extra.push({label:item.alias+" 来源",text:(item.reviewRevision?"确认复盘第 "+item.reviewRevision+" 版":"实时事实")+" · "+item.digest});
 }
 sheet.pageSetup.printTitlesRow="1:4";
 addExtra(book,extra);
 return Buffer.from(await book.xlsx.writeBuffer({useStyles:true,useSharedStrings:true}));
}
