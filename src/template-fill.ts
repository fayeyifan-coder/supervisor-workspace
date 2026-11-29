import type { Worksheet } from "exceljs";
import { WorkspaceFault } from "./workspace-fault";

export const templateFault = (message: string): never => { throw new WorkspaceFault("invalid", message); };

const cellTag = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
const attribute = (xml: string, key: string) => new RegExp("(?:^|\\s)" + key + '=("[^"]*"|\'[^\']*\')').exec(xml)?.[1].slice(1,-1);
const escapeXml = (text: string) => text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/\r/g,"&#13;");
const textPayload = /<(?:v|is)(?:\s[^>]*?)?(?:\/>|>[\s\S]*?<\/(?:v|is)>)/g;

export async function fillTemplate(template: Buffer, edits: readonly ReadonlyMap<string,string>[]): Promise<Buffer> {
  const ZIP = require("./jszip.runtime.js") as typeof import("jszip");
  const zip = await new ZIP().loadAsync(template);
  const part = (name: string) => zip.file(name)?.async("string") ?? templateFault("模板缺少工作簿组成文件。");
  const workbook = await part("xl/workbook.xml");
  const rels = await part("xl/_rels/workbook.xml.rels");
  const sheetPaths = Array.from(workbook.matchAll(/<sheet\b([^>]+)>/g), ([,xml]) => {
    const id = attribute(xml,"r:id");
    const relation = Array.from(rels.matchAll(/<Relationship\b([^>]+)>/g),m=>m[1]).find(row=>attribute(row,"Id")===id);
    const target = relation && attribute(relation,"Target");
    const path = target?.startsWith("/") ? target.slice(1) : "xl/"+target;
    if(!id || !target || !/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path))templateFault("模板工作表引用不受支持。");
    return path;
  });
  if (!sheetPaths.length || new Set(sheetPaths).size!==sheetPaths.length || edits.length!==sheetPaths.length)
    templateFault("填写项与原模板工作表不一致。");
  const replacedStrings = new Set<number>();
  const usedStrings = new Set<number>();
  const sharedIndex = (body: string) => {
    const payload = /<v>(\d+)<\/v>/.exec(body);
    if(!payload) return templateFault("模板文本引用无法核对。");
    return Number(payload[1]);
  };
  for (const [index,path] of sheetPaths.entries()) {
    const original = await part(path), pending = new Map(edits[index]);
    const xml = original.replace(cellTag,(raw: string, attrs: string, body = "") => {
      const reference = attribute(attrs,"r") ?? "", type = attribute(attrs,"t");
      const text = pending.get(reference);
      if(text===undefined){
        if(type==="s")usedStrings.add(sharedIndex(body));
        return raw;
      }
      if(/<f(?:\s|\/|>)/.test(body)||body.replace(textPayload,"").trim())
        return templateFault("模板填写区有公式或特殊内容，请核对单元格 "+reference+"。");
      if(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u.test(text) || text.length>32767)
        return templateFault("填写内容无法完整放入单元格 "+reference+"。");
      pending.delete(reference);
      if(type==="s")replacedStrings.add(sharedIndex(body));
      if(!text && !body.trim())return raw;
      const header = attrs.replace(/\s+t=(?:"[^"]*"|'[^']*')/,"");
      return text
        ? '<c'+header.trimEnd()+' t="inlineStr"><is><t xml:space="preserve">'+escapeXml(text)+'</t></is></c>'
        : '<c'+header.trimEnd()+'/>';
    });
    if(pending.size)templateFault("原模板没有可原样填写的单元格 "+pending.keys().next().value+"，请核对后重试。");
    if(xml!==original)zip.file(path,xml);
  }
  // Old names/phones must also disappear from unused shared string storage.
  const orphaned = [...replacedStrings].filter(index=>!usedStrings.has(index));
  if(orphaned.length){
    const shared = await part("xl/sharedStrings.xml"), clear = new Set(orphaned);
    let index = 0;
    const xml = shared.replace(/<si\b[^>]*(?:\/>|>[\s\S]*?<\/si>)/g, raw =>
      clear.delete(index++) ? "<si><t></t></si>" : raw);
    if(clear.size)templateFault("模板文本引用不完整。");
    zip.file("xl/sharedStrings.xml",xml);
  }
  return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
}

export function hasTemplateCell(sheet: Worksheet, address: string): boolean {
  const cell=sheet.getCell(address);
  return (!cell.isMerged || cell.master.address===cell.address) &&
    (cell.value!==null || Object.keys(cell.style).length>0);
}

export function putTemplateText(sheet: Worksheet, edits: Map<string,string>, address: string, text: string): void {
  const cell=sheet.getCell(address);
  if(!text && cell.value===null)return;
  if(cell.value!==null && typeof cell.value==="object" && "richText" in cell.value)templateFault("模板 "+address+" 含局部字体样式，当前无法原样替换。");
  if(!hasTemplateCell(sheet,address))templateFault("模板缺少填写位置 "+address+"，请核对模板。");
  if(text){
    const merge=(sheet.model as unknown as {merges?:string[]}).merges?.find(range=>range.startsWith(address+":"));
    const end=merge?sheet.getCell(merge.split(":")[1]):cell;
    let width=0,height=0;
    for(let c=Number(cell.col);c<=Number(end.col);c++)width+=sheet.getColumn(c).width??sheet.properties.defaultColWidth??8.43;
    for(let r=Number(cell.row);r<=Number(end.row);r++)height+=sheet.getRow(r).height??sheet.properties.defaultRowHeight??15;
    const font=cell.font?.size || 11, chars=Math.max(1,Math.floor((width-1)*11/font));
    const rows=Math.max(1,Math.floor(height/(font*1.22)));
    const lineWidths=text.split(/\r\n?|\n/).map(line=>Array.from(line).reduce((n,c)=>n+(c.codePointAt(0)!>255?2:1),0));
    const fit=cell.alignment?.wrapText===true
      ? lineWidths.reduce((n,length)=>n+Math.max(1,Math.ceil(length/chars)),0)<=rows
      : lineWidths.length===1&&lineWidths[0]<=chars;
    if(!fit)templateFault("模板 "+address+" 的空间不足。请核对内容或使用机构认可的更大容量模板。");
  }
  edits.set(address,text);
}
