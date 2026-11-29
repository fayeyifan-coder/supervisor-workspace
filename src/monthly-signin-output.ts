import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { requireExportDestination } from "./business-export-files";
import { monthlyPrintSheets, type MonthlySigninBlock, type MonthlySigninResult } from "./signin-calendar";
import { WorkspaceFault } from "./workspace-fault";

type PrintWorkbook={block:MonthlySigninBlock;bytes:Buffer};
const messages={
 excel:"本机 Excel 未能生成签到打印件。请检查 Excel 与已登记原始模板。",
 format:"原件的所选工作表无法按一张纸输出。请核对打印环境或更换机构确认的模板。",
};
const execute=promisify(execFile);
const renderScript=String.raw`$ErrorActionPreference='Stop'
$root=$env:SW_SIGNIN_PRINT_ROOT
$items=Get-Content -LiteralPath (Join-Path $root 'sheets.json') -Raw -Encoding utf8 | ConvertFrom-Json
$excel=New-Object -ComObject Excel.Application
try {
 $excel.DisplayAlerts=$false
 $excel.AutomationSecurity=3
 $excel.EnableEvents=$false
 foreach($item in $items){
  $book=$excel.Workbooks.Open((Join-Path $root $item.workbook),0,$true)
  try{
   for($i=0;$i -lt $item.sheets.Count;$i++){
    $sheet=$book.Worksheets.Item([string]$item.sheets[$i])
    $sheet.ExportAsFixedFormat(0,(Join-Path $root ($item.workbook+'-'+$i+'.pdf')),0,$false,$false)
   }
  } finally { $book.Close($false) }
 }
} finally { $excel.Quit();[void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel) }`;
export function singleSigninPage(bytes:Buffer):boolean{
 const pdf=bytes.toString("latin1");
 return pdf.startsWith("%PDF-")&&pdf.includes("%%EOF")&&[...pdf.matchAll(/\/Type\s*\/Page\b/gu)].length===1;
}

async function renderSelectedSheets(input:PrintWorkbook[]):Promise<Buffer[][]>{
 if(process.platform!=="win32")throw new WorkspaceFault("invalid",messages.excel);
 const root=await mkdtemp(join(tmpdir(),"sw-signin-month-"));
 const items=input.map(({block},i)=>({workbook:String(i)+".xlsx",sheets:block.sheets}));
 const paths=items.flatMap(item=>[item.workbook,...item.sheets.map((_,i)=>item.workbook+"-"+i+".pdf")]);
 const scriptHost=join(process.env.SystemRoot??"C:\\Windows","System32","WindowsPowerShell","v1.0","powershell.exe");
 try{
  await writeFile(join(root,"sheets.json"),JSON.stringify(items),{flag:"wx"});
  await Promise.all(items.map((item,i)=>writeFile(join(root,item.workbook),input[i].bytes,{flag:"wx"})));
  try{
   await execute(scriptHost,["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(renderScript,"utf16le").toString("base64")],
    {timeout:120000,windowsHide:true,maxBuffer:64*1024,env:{...process.env,SW_SIGNIN_PRINT_ROOT:root}});
  }catch{throw new WorkspaceFault("failed",messages.excel);}
  const outputs=await Promise.all(items.map(item=>Promise.all(item.sheets.map((_,i)=>readFile(join(root,item.workbook+"-"+i+".pdf"))))));
  if(outputs.some(pages=>pages.some(page=>!singleSigninPage(page))))throw new WorkspaceFault("invalid",messages.format);
  return outputs;
 }finally{
  for(const path of [...paths,"sheets.json"])await unlink(join(root,path)).catch(()=>undefined);
  await rmdir(root).catch(()=>undefined);
 }
}

export function monthlySigninWorkbookName(month:string,block:MonthlySigninBlock){
 const single=block.kind!=="weekday"&&block.sheets.length===1;
 const section=single?(block.sheets[0]===monthlyPrintSheets[block.kind][0]?"-上午":"-下午"):"";
 return month+"-"+block.label.replaceAll(" ","")+section+".xlsx";
}

export async function publishMonthlySignin(parent:string,month:string,input:PrintWorkbook[],forbidden:string[]):Promise<MonthlySigninResult>{
 requireExportDestination(parent,forbidden);
 const pages=await renderSelectedSheets(input);
 const tag=randomUUID(), pending=join(parent,".pending-signin-"+tag), folder=join(parent,month+"-签到表-"+tag);
 const print="打印件", workbooks="原版工作簿";
 const targetFiles:{name:string;data:Buffer}[]=[];
 let printed=0;
 for(const [i,{block,bytes}] of input.entries()){
  const name=monthlySigninWorkbookName(month,block);
  targetFiles.push({name:join(workbooks,name),data:bytes});
  for(const [page,data] of pages[i].entries()){
   const section=block.sheets.length===1?"":page===0?"-上午":"-下午";
   const label=name.slice(0,-5)+section;
   targetFiles.push({name:join(print,String(++printed).padStart(2,"0")+"-"+label+".pdf"),data});
  }
 }
 await mkdir(pending);
 try{
  await mkdir(join(pending,print));await mkdir(join(pending,workbooks));
  for(const file of targetFiles)await writeFile(join(pending,file.name),file.data,{flag:"wx"});
  requireExportDestination(parent,forbidden);
  await rename(pending,folder);
 }catch(error){
  for(const file of targetFiles)await unlink(join(pending,file.name)).catch(()=>undefined);
  await rmdir(join(pending,print)).catch(()=>undefined);await rmdir(join(pending,workbooks)).catch(()=>undefined);
  await rmdir(pending).catch(()=>undefined);
  throw error;
 }
 return {folder,printFolder:join(folder,print),pages:printed,workbooks:input.length,archiveWarnings:0};
}
