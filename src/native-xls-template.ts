import { execFile } from "node:child_process";
import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { templateFault } from "./template-fill";

const execute=promisify(execFile);
const excelScript = [
  "$ErrorActionPreference='Stop'",
  "$root=$env:SW_XLS_PRINT_ROOT",
  "$source=Join-Path $root 'original.xls'",
  "$proof=Join-Path $root 'fields.json'",
  "$view=Join-Path $root 'layout.xlsx'",
  "$result=Join-Path $root 'filled.xls'",
  "$excel=New-Object -ComObject Excel.Application",
  "function Get-PrintShape($book){",
  "  $rows=foreach($sheet in $book.Worksheets){",
  "    $range=$sheet.UsedRange; $p=$sheet.PageSetup",
  "    if($range.Rows.Count -gt 100 -or $range.Columns.Count -gt 30){throw 'layout bounds'}",
  "    $cells=foreach($cell in $range.Cells){",
  "      $merge=if($cell.MergeCells){$cell.MergeArea.Address()}else{''}",
  "      $borders=foreach($edge in 5..10){$edgeItem=$cell.Borders.Item($edge);@($edgeItem.LineStyle,$edgeItem.Weight,$edgeItem.Color)}",
  "      $font=$cell.Font; $fill=$cell.Interior",
  "      @($cell.Address(),$merge,$cell.Style.Name,$cell.NumberFormat,$cell.HorizontalAlignment,$cell.VerticalAlignment,$cell.WrapText,$cell.ShrinkToFit,$cell.Orientation,$cell.IndentLevel,$font.Name,$font.Size,$font.Bold,$font.Italic,$font.Color,$font.Underline,$fill.Color,$fill.Pattern,$borders)",
  "    }",
  "    $columns=foreach($column in $range.Columns){@($column.ColumnWidth,$column.Hidden)}",
  "    $heights=foreach($row in $range.Rows){@($row.RowHeight,$row.Hidden)}",
  "    $breaks=@(foreach($break in $sheet.HPageBreaks){$break.Location.Address()})+@(foreach($break in $sheet.VPageBreaks){$break.Location.Address()})",
  "    @{sheet=$sheet.Name;visible=$sheet.Visible;range=$range.Address();columns=@($columns);rows=@($heights);cells=@($cells);breaks=$breaks;print=@($p.Orientation,$p.PaperSize,$p.PrintArea,$p.PrintTitleRows,$p.PrintTitleColumns,$p.LeftMargin,$p.RightMargin,$p.TopMargin,$p.BottomMargin,$p.HeaderMargin,$p.FooterMargin,$p.LeftHeader,$p.CenterHeader,$p.RightHeader,$p.LeftFooter,$p.CenterFooter,$p.RightFooter,$p.CenterHorizontally,$p.CenterVertically,$p.Zoom,$p.FitToPagesTall,$p.FitToPagesWide,$p.Order)}",
  "  }",
  "  ConvertTo-Json -InputObject @($rows) -Depth 7 -Compress",
  "}",
  "function Verify-LocalTemplate($book){",
  "  if($book.HasVBProject -or @($book.LinkSources(1)|Where-Object {$_}).Count -or $book.Connections.Count -gt 0 -or $book.Worksheets.Count -ne $book.Sheets.Count){throw 'unsafe template content'}",
  "  foreach($sheet in $book.Worksheets){",
  "    if($sheet.Comments.Count -gt 0 -or $sheet.Shapes.Count -gt 0 -or $sheet.UsedRange.Rows.Count -gt 100 -or $sheet.UsedRange.Columns.Count -gt 30){throw 'unknown template content'}",
  "  }",
  "}",
  "try{",
  " $excel.DisplayAlerts=$false; $excel.AutomationSecurity=3; $excel.EnableEvents=$false; $excel.AskToUpdateLinks=$false",
  " $book=$excel.Workbooks.Open($source,0,$true)",
  " try{",
  "   if($book.FileFormat -notin 56,-4143){throw 'not native XLS'}",
  "   Verify-LocalTemplate $book",
  "   if(!(Test-Path -LiteralPath $proof)){ $book.SaveAs($view,51); exit 0 }",
  "   $raw=Get-Content -LiteralPath $proof -Raw -Encoding utf8|ConvertFrom-Json; $fields=@{}; foreach($property in $raw.PSObject.Properties){$fields[$property.Name]=$property.Value}",
  "   $shape=Get-PrintShape $book",
  "   $values=[Collections.Generic.List[object]]::new()",
  "   for($i=1;$i -le $book.Worksheets.Count;$i++){",
  "     $sheet=$book.Worksheets.Item($i)",
  "     foreach($cell in $sheet.UsedRange.Cells){",
  "       $address=$cell.Address().Replace('$','')",
  "       if($i -ne 1 -or !$fields.ContainsKey($address)){$values.Add(@($i,$address,$cell.Formula))}",
  "     }",
  "   }",
  "   foreach($field in $fields.GetEnumerator()){",
  "     if($field.Key -cnotmatch '\\A[A-I](?:[4-9]|[12][0-9]|3[0-2])\\z'){throw 'field outside approved layout'}",
  "     $cell=$book.Worksheets.Item(1).Range($field.Key)",
  "     if($cell.HasFormula -or ($cell.MergeCells -and $cell.Address() -ne $cell.MergeArea.Cells.Item(1,1).Address())){throw 'unsafe fill field'}",
  "     if($field.Value -eq ''){$cell.ClearContents()}else{$cell.Value2=\"'\"+[string]$field.Value}",
  "   }",
  "   $book.SaveCopyAs($result)",
  " }finally{$book.Close($false)}",
  " $verified=$excel.Workbooks.Open($result,0,$true)",
  " try{",
  "   if($verified.FileFormat -notin 56,-4143 -or (Get-PrintShape $verified) -cne $shape){throw 'native output layout changed'}",
  "   foreach($entry in $values){if(![object]::Equals($verified.Worksheets.Item($entry[0]).Range($entry[1]).Formula,$entry[2])){throw 'fixed value changed'}}",
  "   foreach($field in $fields.GetEnumerator()){",
  "     $target=$verified.Worksheets.Item(1).Range($field.Key)",
  "     if($target.HasFormula -or [string]$target.Value2 -cne [string]$field.Value){throw 'filled value changed'}",
  "   }",
  " }finally{$verified.Close($false)}",
  "}finally{$excel.Quit();[void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel)}",
].join("\r\n");

export function isLegacyXls(template:Buffer){
 return template.subarray(0,8).equals(Buffer.from("d0cf11e0a1b11ae1","hex"));
}

export async function nativeXls(template:Buffer, fields?:ReadonlyMap<string,string>):Promise<Buffer>{
 if(process.platform!=="win32"||!isLegacyXls(template))return templateFault("请选择需要保留原格式的本机 XLS 家校沟通模板。");
 const root=await mkdtemp(join(tmpdir(),"sw-xls-print-"));
 const names=["original.xls","fields.json","layout.xlsx","filled.xls"];
 try{
  await writeFile(join(root,names[0]),template,{flag:"wx"});
  if(fields)await writeFile(join(root,names[1]),JSON.stringify(Object.fromEntries(fields)),{flag:"wx"});
  const host=process.env.SystemRoot
    ? join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe") : "powershell.exe";
  await execute(host,["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(excelScript,"utf16le").toString("base64")],
    {timeout:90000,windowsHide:true,maxBuffer:64*1024,env:{...process.env,SW_XLS_PRINT_ROOT:root}});
  const output=await readFile(join(root,fields?names[3]:names[2]));
  if(fields&&!isLegacyXls(output))return templateFault("机构 XLS 输出格式无法原样保留，未生成打印件。");
  return output;
 }catch{
  return templateFault("无法用本机 Microsoft Excel 保真填写 XLS。请检查模板与版式，或直接在 Office 中复制原件并填写。");
 }finally{
  for(const name of names)await unlink(join(root,name)).catch(()=>undefined);
  await rmdir(root).catch(()=>undefined);
 }
}
