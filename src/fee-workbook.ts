import { createHash, randomUUID } from "node:crypto";
import type { Cell, Worksheet } from "exceljs";
import type { Student } from "./contracts";
import { gradeKey } from "./grade-groups";
import { hoursInput, type FeeChange, type FeeImportChoice, type FeeImportRow, type FeeSource, type FeeType,
  type HourSummary } from "./course-hours-model";
import { shanghaiMinute } from "./schedule-calendar";
import { templateLayout } from "./signin-sheets";
import { WorkspaceFault } from "./workspace-fault";

const invalid=(message:string):never=>{throw new WorkspaceFault("invalid",message);};
const balanceColumns=["C","H","O"] as const;
const excel=()=>require("./exceljs.runtime.js") as typeof import("exceljs");
const typeLabels:Record<string,FeeType>={"课包":"package","年卡":"annual","半年卡":"halfYear","月卡":"monthly","其他":"other"};
const normalize=(value:string)=>value.normalize("NFKC").trim();
const expiry=(value:unknown)=>{
  if(value instanceof Date&&Number.isFinite(value.getTime()))return value.toISOString().slice(0,10);
  if(typeof value!=="string")return null;
  const match=/^(\d{4})[.年/-](\d{1,2})[.月/-](\d{1,2})日?$/.exec(normalize(value));
  if(!match)return null;
  const date=match[1]+"-"+match[2].padStart(2,"0")+"-"+match[3].padStart(2,"0");
  return shanghaiMinute(date,"00:00")===null?null:date;
};
function cellValue(cell:Cell):unknown {
  const value=cell.value;
  if(!value||typeof value!=="object"||value instanceof Date)return value;
  if("result" in value)return value.result;
  if("richText" in value)return value.richText.map(span=>span.text).join("");
  return null;
}
const cellText=(cell:Cell)=>{const value=cellValue(cell);return typeof value==="string"||typeof value==="number"?String(value).trim().slice(0,100):"";};
const nameMatch=(name:string)=>normalize(name).replace(/\s/g,"");
function sheetRows(sheet:Worksheet,kind:FeeImportRow["sheet"],students:Student[]):FeeImportRow[]{
  const header=kind==="term"?1:2;
  if(sheet.getCell("A"+header).text.trim()!=="姓名"||sheet.getCell("B"+header).text.trim()!=="年级"||
    (kind==="package"?!normalize(sheet.getCell("C2").text).startsWith("剩余课时"):!/(缴费|收费)类型/.test(sheet.getCell("E1").text)))
    return invalid("收费表列布局与模板不符，请核对姓名、年级、收费和余额列。");
  if(sheet.rowCount>1000||sheet.columnCount>128)return invalid("收费表超出本机导入范围。");
  const rows:FeeImportRow[]=[];
  for(let row=header+1;row<=sheet.rowCount;row++){
    const name=cellText(sheet.getCell("A"+row)),grade=cellText(sheet.getCell("B"+row));
    if(!name||/^(姓名|合计|总计|统计)$/.test(name))continue;
    const expiryCell=sheet.getCell("G"+row),expiresOn=kind==="term"?expiry(cellValue(expiryCell)):null;
    const matching=students.filter(student=>nameMatch(student.alias)===nameMatch(name));
    const gradeMatches=matching.filter(student=>gradeKey(student.grade)===gradeKey(grade)&&gradeKey(grade)!=="other");
    const possibleStudents=(gradeMatches.length===1&&matching.length===1?gradeMatches:matching).map(s=>s.id);
    rows.push({key:kind+"/"+row,row,sheet:kind,name,grade,expiresOn,expiryText:kind==="term"?(expiresOn??cellText(expiryCell)):"",
      suggestedType:kind==="package"?"package":typeLabels[normalize(cellText(sheet.getCell("E"+row)))]??"unknown",
      possibleStudents,balances:kind==="term"?[]:balanceColumns.map(column=>{
        const raw=cellText(sheet.getCell(column+row)),quantityMs=hoursInput(normalize(raw).replace(/\s*小时$/,""));
        const month=column==="C"?"":cellText(sheet.getCell(column==="H"?"D1":"I1"));
        return {column,label:[month,cellText(sheet.getCell(column+"2"))||"余额"].filter(Boolean).join(" · "),
          raw,quantityMs:quantityMs!==null&&quantityMs>=0?quantityMs:null};
      })});
  }
  return rows;
}
export async function readFeeWorkbook(bytes:Buffer,students:Student[]){
  if(!bytes.length||bytes.length>2*1024*1024)return invalid("请选择不超过 2 MiB 的本机 XLSX 收费表。");
  templateLayout(bytes,true);
  const book=new (excel().Workbook)();
  try{await book.xlsx.load(new Uint8Array(bytes).buffer);}catch{return invalid("无法读取本机收费表。");}
  const term=book.getWorksheet("有机器"),pack=book.getWorksheet("课包");
  if(!term||!pack)return invalid("需要包含「有机器」及「课包」两张工作表。");
  const rows=[...sheetRows(term,"term",students),...sheetRows(pack,"package",students)];
  if(!rows.length||rows.length>300)return invalid("收费表没有可预览记录，或记录超过 300 行。");
  return {digest:createHash("sha256").update(bytes).digest("hex"),rows};
}
export function selectedFeeImports(preview:{digest:string;rows:FeeImportRow[]},raw:unknown){
  if(!Array.isArray(raw)||raw.length===0||raw.length>100)return invalid("请人工选择 1 至 100 条收费记录。");
  const selected=new Set<string>(),students=new Set<string>();
  return raw.map(value=>{
    if(!value||typeof value!=="object")return invalid("导入匹配无效。");
    const choice=value as FeeImportChoice;
    const row=preview.rows.find(row=>row.key===choice.key);
    if(!row||selected.has(choice.key)||students.has(choice.studentId))return invalid("同一批内每条来源及每名学生只可确认一次。");
    selected.add(choice.key);students.add(choice.studentId);
    const balance=choice.opening&&row.balances.find(balance=>balance.column===choice.opening!.column);
    if(choice.type==="package"&&(!choice.opening||!balance||balance.quantityMs===null)||choice.type!=="package"&&choice.opening)
      return invalid("课包必须明确选择有效余额列及截止日期。");
    const source:FeeSource={workbook:preview.digest,sheet:row.sheet,row:row.row,...(balance?{column:balance.column}:{})};
    const change:FeeChange={kind:"term",requestId:choice.requestId,studentId:choice.studentId,expectedRevision:choice.expectedRevision,
      type:choice.type,effectiveOn:choice.effectiveOn,expiresOn:choice.expiresOn,note:choice.note,
      ...(choice.opening&&balance?{opening:{date:choice.opening.date,quantityMs:balance.quantityMs!}}:{})};
    return {change,source};
  });
}
export class LocalFeePreviews {
  private readonly pending=new Map<string,Awaited<ReturnType<typeof readFeeWorkbook>>>();
  set(workbook:Awaited<ReturnType<typeof readFeeWorkbook>>){
    this.pending.clear();
    const token=randomUUID();this.pending.set(token,workbook);
    return {token,rows:workbook.rows};
  }
  select(token:unknown,choices:unknown){
    const workbook=typeof token==="string"?this.pending.get(token):undefined;
    if(!workbook)return invalid("收费预览已失效，请重新打开原表。");
    return selectedFeeImports(workbook,choices);
  }
}
function columnHeads(summary:HourSummary){
  return ["学生","年级",...summary.periods.flatMap(p=>["在校小时","学习小时","确认课消小时","待核对建议小时","待复核原课消小时","待复核原课消笔数","其他待处理项"]
    .map(metric=>p.label+" "+p.from+" 至 "+p.to+" "+metric)),"当前剩余小时"];
}
function dataRows(summary:HourSummary){
  return summary.rows.map(row=>[row.alias,row.grade,...row.values.flatMap(v=>[v.onsiteMs/3600000,
    v.studySeconds===null?null:v.studySeconds/3600,v.confirmedMs/3600000,v.pendingMs/3600000,v.reviewMs/3600000,v.reviewCount,v.incomplete]),
    row.remainingMs===null?null:row.remainingMs/3600000]);
}
export function courseHoursText(summary:HourSummary){
  const safe=(value:string|number|null)=>typeof value==="string"
    ? (/^[=+\-@]/.test(value.trim())?"'":"")+value.replace(/[\t\r\n]/g," "):value??"";
  return [columnHeads(summary),...dataRows(summary)].map(row=>row.map(safe).join("\t")).join("\n");
}
export async function courseHoursWorkbook(summary:HourSummary){
  const book=new (excel().Workbook)();
  book.creator="Supervisor Workspace";
  const sheet=book.addWorksheet("课包课时统计",{views:[{state:"frozen",xSplit:2,ySplit:1}]});
  sheet.addRow(columnHeads(summary));
  sheet.addRows(dataRows(summary));
  sheet.getRow(1).font={bold:true};
  sheet.getRow(1).alignment={wrapText:true,vertical:"middle"};
  sheet.getRow(1).height=45;
  sheet.columns.forEach((column,index)=>{column.width=index<2?18:22;if(index>=2)column.numFmt="0.####";});
  return Buffer.from(await book.xlsx.writeBuffer());
}
export async function planningWorkbook(rows:string[][]){
  const book=new (excel().Workbook)();
  const sheet=book.addWorksheet("每周预计排课",{views:[{state:"frozen",xSplit:2,ySplit:1}]});
  sheet.addRows(rows);
  sheet.getRow(1).font={bold:true};
  sheet.columns.forEach(column=>{column.width=24;column.alignment={wrapText:true,vertical:"top"};});
  return Buffer.from(await book.xlsx.writeBuffer());
}
