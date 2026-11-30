import { createHash, randomUUID } from "node:crypto";
import { lstat, link, mkdtemp, open, realpath, rmdir, stat, unlink } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { fillTemplate, hasTemplateCell, putTemplateText } from "./template-fill";
import type { Student } from "./contracts";
import type { OperationsDatabase } from "./operations";
import { scheduleId, scheduleObject } from "./recurring-schedule";
import { shanghaiMinute, shanghaiParts } from "./schedule-calendar";
import { defaultSigninSlots, monthlySigninDates, monthlyPrintSheets, signinDates, signinLabels, type MonthlySigninBlock, type SigninKind, type SigninChange, type SigninInput,
  type SigninPreview, type SigninResult, type SigninSource } from "./signin-calendar";
import { requireExportDestination } from "./business-export-files";
import { WorkspaceFault } from "./workspace-fault";

function invalid(message: string): never { throw new WorkspaceFault("invalid", message); }

export function readSigninPlan(store: OperationsDatabase, students: Student[], raw: unknown, now = Date.now(), printDates?: string[]): SigninPreview {
  const { kind, period, slots, studentId, includePendingFlex, weekendGrouping } = scheduleObject(raw);
  if ((kind !== "weekday" && kind !== "saturday" && kind !== "sunday") || typeof period !== "string") invalid("请选择正确的签到表周期。");
  const dates = printDates ?? signinDates(kind, period);
  if (!dates.length) invalid("请选择有效的机构日期。");
  if (!Array.isArray(slots) || (kind === "weekday" ? slots.length !== 0 : slots.length !== 4)) invalid("周末需要四个打印时段。");
  const periods = slots.map(raw => {
    const { start, end } = scheduleObject(raw);
    if (typeof start !== "string" || typeof end !== "string" || start >= end ||
      shanghaiMinute(dates[0], start) === null || shanghaiMinute(dates[0], end) === null) invalid("打印时段无效。");
    return { start, end };
  });
  if (periods.some((slot, index) => index > 0 && slot.start < periods[index - 1].end)) invalid("打印时段需要按时间顺序排列，且不能重叠。");
  const selected = studentId === undefined ? undefined : scheduleId(studentId);
  const names = new Map(students.filter(row => !selected || row.id === selected).map(row => [row.id, row.alias]));
  if (selected && !names.has(selected)) invalid("筛选学生已变化。");
  if (includePendingFlex !== undefined && typeof includePendingFlex !== "boolean") invalid("未确认弹性名单选项无效。");
  if (weekendGrouping !== undefined && weekendGrouping !== "start" && weekendGrouping !== "coverage") invalid("请选择有效的周末归组方式。");
  const input: SigninInput = {kind, period, slots: periods, studentId: selected,
    ...(kind === "weekday" ? {includePendingFlex: includePendingFlex ?? true} : {weekendGrouping: weekendGrouping ?? "start"})};
  const preview: SigninPreview = { input, dates, groups: (kind === "weekday" ? ["周二至周五"] :
    periods.map(slot => slot.start + "–" + slot.end)).map(label => ({ label, members: [] })), warnings: [] };
  const grouped=store.groupingEnabled?store.groupedAttendance().printRoster(dates):undefined;
  const { visits, conflicts } = store.plannedSigninVisits(dates[0], dates.at(-1)!, now,printDates!==undefined);
  const add = (row: { studentId: string; startAt: number; endAt: number }, source: SigninSource, conflict = false) => {
    if (selected && row.studentId !== selected) return;
    const alias = names.get(row.studentId);
    if (alias === undefined) invalid("签到表发现无法关联的学生档案。");
    const { date, time } = shanghaiParts(row.startAt);
    if (!dates.includes(date)) return;
    const covers = input.weekendGrouping === "coverage";
    const groups = kind === "weekday" ? [0] : periods.flatMap((slot, index) => {
      const matches = covers ? row.startAt < shanghaiMinute(date, slot.end)! && row.endAt > shanghaiMinute(date, slot.start)!
        : time >= slot.start && time < slot.end;
      return matches ? [index] : [];
    });
    if (conflict || !groups.length) {
      const reason = covers ? "安排与打印时段没有交集" : "开始时间未落入任一打印时段";
      preview.warnings.push({alias, date, time, reason: conflict ? "周期安排重叠或超出营业时段" : reason});
      return;
    }
    for (const index of groups) {
      const list = preview.groups[index].members;
      let member = list.find(item => item.studentId === row.studentId);
      if (!member) { member = {studentId: row.studentId, alias, days: []}; list.push(member); }
      const day = member.days.find(item => item.date === date);
      if (!day) member.days.push({date, sources: [source]});
      else if (!day.sources.includes(source)) day.sources.push(source);
    }
  };
  visits.forEach(row => add(row, row.source));
  conflicts.forEach(row => add(row, "rule", true));
  // These are memberships, deduplicated by student and date within each printed group.
  // Resolving a morning overlap must not remove the original afternoon membership.
  for(const row of grouped??[]){
    if(selected&&row.studentId!==selected)continue;
    const alias=names.get(row.studentId);
    if(alias===undefined)invalid("分组签到名单发现无法关联的学生。");
    const group=preview.groups[kind==="weekday"||row.slot==="am"?0:2];
    let member=group.members.find(item=>item.studentId===row.studentId);
    if(!member){member={studentId:row.studentId,alias,days:[]};group.members.push(member);}
    const day=member.days.find(item=>item.date===row.date);
    if(!day)member.days.push({date:row.date,sources:["appointment"]});
    else if(!day.sources.includes("appointment"))day.sources.push("appointment");
  }
  if (input.includePendingFlex) {
    for (const window of store.flexWindows(dates[0], dates.at(-1)!, selected)) {
      add({studentId: window.studentId, startAt: shanghaiMinute(window.date, window.start)!,
        endAt: shanghaiMinute(window.date, window.end)!}, "flex");
    }
  }
  sortMembers(preview);
  return preview;
}

function sortMembers(preview: SigninPreview) {
  for (const group of preview.groups) {
    for (const member of group.members) member.days.sort((a, b) => a.date.localeCompare(b.date));
    group.members.sort((a, b) => a.alias.localeCompare(b.alias, "zh-CN") || a.studentId.localeCompare(b.studentId));
  }
}

export function adjustSigninPlan(preview: SigninPreview, students: Student[], raw: unknown): void {
  if (!Array.isArray(raw) || raw.length > 5_000) invalid("打印名单调整超出支持范围。");
  const names = new Map(students.map(student => [student.id, student.alias]));
  for (const item of raw) {
    const { group, studentId, date, include } = scheduleObject(item) as unknown as SigninChange;
    const id = scheduleId(studentId);
    if (!Number.isInteger(group) || group < 0 || group >= preview.groups.length || !preview.dates.includes(date) ||
      !names.has(id) || typeof include !== "boolean" ||
      (preview.input.studentId && preview.input.studentId !== id)) invalid("打印名单调整与预览不匹配。");
    const list = preview.groups[group].members;
    const index = list.findIndex(member => member.studentId === id);
    if (index === -1) {
      if (include) list.push({studentId: id, alias: names.get(id)!, days: [{date, sources: ["manual"]}]});
    } else {
      const member = list[index];
      if (!include) member.days = member.days.filter(day => day.date !== date);
      else if (!member.days.some(day => day.date === date)) member.days.push({date, sources: ["manual"]});
      if (!member.days.length) list.splice(index, 1);
    }
  }
  sortMembers(preview);
}

const maxTemplateBytes = 8 * 1024 * 1024;
export function templateLayout(input: Buffer, strict = false) {
  // Bound the expanded template before loading it. ExcelJS only receives supported local OOXML.
  if (input.length < 22 || input.length > maxTemplateBytes) invalid("签到模板大小无效。");
  const signature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const end = input.lastIndexOf(signature);
  if (end < 0 || end + 22 > input.length || end + 22 + input.readUInt16LE(end + 20) !== input.length) invalid("无法读取 XLSX 模板结构。");
  let offset = input.readUInt32LE(end + 16), expanded = 0;
  const count = input.readUInt16LE(end + 10);
  if (!count || count > 200 || input.readUInt16LE(end + 4) || input.readUInt16LE(end + 6) ||
    count !== input.readUInt16LE(end + 8) || offset + input.readUInt32LE(end + 12) !== end) invalid("模板压缩结构不受支持。");
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || input.readUInt32LE(offset) !== 0x02014b50) invalid("模板目录不完整。");
    const next = offset + 46 + input.readUInt16LE(offset + 28) + input.readUInt16LE(offset + 30) + input.readUInt16LE(offset + 32);
    if (next > end) invalid("模板目录不完整。");
    if(strict){
      const name=input.toString("utf8",offset+46,offset+46+input.readUInt16LE(offset+28));
      if(/(?:vba|externalLinks|embeddings|activeX|queryTables|connections|macroSheets|customXml|comments|threadedComments)/iu.test(name)||
        input.readUInt16LE(offset+8)&1)invalid("模板含外部链接、宏、批注、加密或嵌入对象，请使用干净的 XLSX 副本。");
    }
    expanded += input.readUInt32LE(offset + 24);
    offset = next;
  }
  if (offset !== end || expanded > 32 * 1024 * 1024) invalid("模板展开内容超过支持上限。");
}

export function signinPhones(preview: SigninPreview, raw: unknown): Map<string,string> {
  if(raw===undefined)return new Map();
  const values=scheduleObject(raw), ids=new Set(preview.groups.flatMap(group=>group.members.map(member=>member.studentId)));
  const phones=new Map<string,string>();
  for(const [id,value] of Object.entries(values)){
    if(!ids.has(id)||typeof value!=="string"||!(/^[+0-9 ()\-]{0,25}$/u.test(value)) ||
      value.trim()!==""&&!/\d{3}/.test(value.replace(/\D/g,""))) invalid("联系电话需对应本次名单，并填写有效号码。");
    phones.set(id,value.trim());
  }
  return phones;
}

const signinPrintSheets = {
  weekday: [["Sheet2",30]],
  saturday: [["周六8-10",33],["周六10-12",33],["2-4",34],["4-6",32]],
  sunday: [["8-10",32],["2-4",31],["10-12",32],["4-6",33]],
} as const;

export async function signinWorkbook(template: Buffer, preview: SigninPreview, rawTeacher: unknown, phones: ReadonlyMap<string,string>=new Map()): Promise<Buffer> {
  const teacher=typeof rawTeacher==="string"?rawTeacher.trim():"";
  if(!/^[\p{L}\p{M}·]{1,24}$/u.test(teacher))invalid("请为本次签到表填写统一的负责老师姓名。");
  templateLayout(template,true);
  const Excel = require("./exceljs.runtime.js") as typeof import("exceljs");
  const book = new Excel.Workbook();
  try { await book.xlsx.load(new Uint8Array(template).buffer); }
  catch { invalid("无法打开签到表模板，请选择本地 .xlsx 原件。"); }
  const registered=signinPrintSheets[preview.input.kind];
  if(book.worksheets.length!==preview.groups.length||book.worksheets.length!==registered.length||
    book.worksheets.some((sheet,index)=>sheet.name!==registered[index][0]))
    invalid("模板工作表名称或顺序与选定的原件类型不一致。");
  const mappedGroups=new Set<number>();
  const edits=book.worksheets.map((sheet,index)=>{
    if(sheet.getCell("A3").text.trim()!=="学生姓名"||sheet.getCell("B3").text.trim()!=="联系电话")
      invalid("签到原模板需含 A3 学生姓名与 B3 联系电话。");
    const cell=sheet.getCell("A2"), current=cell.text, field=/(负责老师[：:][ \t]*)([^\s：:]+)(?=\s|$)/gu;
    if([...current.matchAll(field)].length!==1)invalid("原模板的负责老师位置无法唯一确认。");
    let groupIndex=0;
    if(preview.input.kind!=="weekday"){
      const matches=[...current.slice(0,current.indexOf("负责老师")).matchAll(/(\d{1,2})\s*[:：﹕]\s*(\d{2})\s*[-–—－~～至]+\s*(\d{1,2})\s*[:：﹕]\s*(\d{2})/gu)];
      if(matches.length!==1)invalid("原签到模板时段无法唯一识别，请核对第 "+(index+1)+" 张工作表。");
      const [,startHour,startMinute,endHour,endMinute]=matches[0];
      const start=startHour.padStart(2,"0")+":"+startMinute, end=endHour.padStart(2,"0")+":"+endMinute;
      groupIndex=preview.input.slots.findIndex(slot=>slot.start===start&&slot.end===end);
    }
    if(groupIndex<0||mappedGroups.has(groupIndex))invalid("所选排课时段与原模板不一致。请核对打印时段，原件时段不会改写。");
    mappedGroups.add(groupIndex);
    const group=preview.groups[groupIndex], values=new Map<string,string>();
    if(cell.value!==null&&typeof cell.value==="object"&&"richText" in cell.value)
      invalid("负责老师字段含局部文字样式，请使用机构认可的可填写原件。");
    values.set("A2",current.replace(field,(_value,label:string)=>label+teacher));
    const rows:number[]=[];
    for(let row=5;row<=registered[index][1];row++){
      const name=sheet.getCell(row,1),phone=sheet.getCell(row,2);
      if(!name.style.border||!phone.style.border||!hasTemplateCell(sheet,name.address)||!hasTemplateCell(sheet,phone.address))break;
      for(let col=3;col<=sheet.columnCount;col++)
        if(sheet.getCell(row,col).text.trim())invalid("模板签到区已有内容。请使用签名区为空的机构原件副本。");
      rows.push(row);
    }
    if(!rows.length||group.members.length>rows.length)
      invalid("签到模板第 "+(index+1)+" 张表只有 "+rows.length+" 个名单位置，请核对名单或更换机构认可的模板。");
    for(const [position,row] of rows.entries()){
      const member=group.members[position];
      putTemplateText(sheet,values,"A"+row,member?.alias??"");
      putTemplateText(sheet,values,"B"+row,member?phones.get(member.studentId)??"":"");
    }
    return values;
  });
  return fillTemplate(template,edits);
}


export async function loadSigninTemplate(path: string, allowLegacy=false): Promise<Buffer> {
  if (!(allowLegacy?[".xlsx",".xls"]:[".xlsx"]).includes(extname(path).toLowerCase()) || !/^[A-Za-z]:\\/.test(path)) invalid("请选择支持的本机机构模板原件。");
  const entry = await lstat(path);
  if (!entry.isFile() || entry.size > maxTemplateBytes || (await realpath(path)).toLowerCase() !== path.toLowerCase()) invalid("无法确认模板为本机独立文件。");
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size !== entry.size || info.ino !== entry.ino || info.dev !== entry.dev) invalid("模板文件已变化，请重新选择。");
    const buffer = Buffer.alloc(entry.size);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== buffer.length || (await file.stat()).mtimeMs !== info.mtimeMs) invalid("模板文件已变化，请重新选择。");
    return buffer;
  } finally { await file.close(); }
}

export async function writeSigninFile(path: string, bytes: Buffer, preview: SigninPreview, forbidden: string[]): Promise<SigninResult> {
  const parent = dirname(path);
  if (extname(path).toLowerCase() !== ".xlsx" || !/^[^<>:"/\\|?*\x00-\x1f]+\.xlsx$/iu.test(basename(path))) invalid("请选择有效的 XLSX 文件名。");
  requireExportDestination(parent, forbidden);
  const staging = await mkdtemp(join(parent, ".sw-signin-" + randomUUID() + "-"));
  const temp = join(staging, "sheet.xlsx");
  try {
    const file = await open(temp, "wx");
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally { await file.close(); }
    requireExportDestination(parent, forbidden);
    if ((await stat(temp)).size !== bytes.length) throw new WorkspaceFault("failed", "签到表写入不完整。");
    await link(temp, path); // Atomic publication. Existing file (including the selected template) is never replaced.
    return { location: path, names: preview.groups.reduce((n, group) => n + group.members.length, 0),
      slots: preview.groups.reduce((n, group) => n + group.members.reduce((sum, member) => sum + member.days.length, 0), 0) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new WorkspaceFault("conflict", "目标文件已经存在，未覆盖。请选择其他文件名。");
    throw error;
  } finally {
    await unlink(temp).catch(() => undefined);
    await rmdir(staging).catch(() => undefined);
  }
}

export function signinPlanKey(preview: SigninPreview): string {
  return createHash("sha256").update(JSON.stringify(preview)).digest("hex");
}

function mergedSigninGroup(groups: SigninPreview["groups"], label: string) {
  const members=new Map<string,SigninPreview["groups"][number]["members"][number]>();
  for(const group of groups)for(const next of group.members){
    let member=members.get(next.studentId);
    if(!member){member={studentId:next.studentId,alias:next.alias,days:[]};members.set(member.studentId,member);}
    for(const day of next.days){
      const previous=member.days.find(value=>value.date===day.date);
      if(previous)previous.sources=[...new Set([...previous.sources,...day.sources])];
      else member.days.push({date:day.date,sources:[...day.sources]});
    }
  }
  return {label,members:[...members.values()]};
}

export function readMonthlySignin(store:OperationsDatabase,students:Student[],raw:unknown,now=Date.now()):MonthlySigninBlock[]{
  const {month,studentId,supplements=[]}=scheduleObject(raw);
  const dates=typeof month==="string"?monthlySigninDates(month):null;
  if(!dates)invalid("请选择有效的签到月份。");
  if(!Array.isArray(supplements)||new Set(supplements).size!==supplements.length||
    supplements.some(kind=>!Object.hasOwn(dates,kind)))invalid("补打类型无效。");
  const result:MonthlySigninBlock[]=[];
  for(const kind of Object.keys(dates) as SigninKind[]){
    for(const [index,days] of dates[kind].entries()){
      const weekday=kind==="weekday",extra=weekday?index>=4:index>0;
      if(extra&&!supplements.includes(kind))continue;
      const preview=readSigninPlan(store,students,{
        kind,period:weekday?days[0]:month,studentId,
        slots:weekday?[]:defaultSigninSlots(),includePendingFlex:weekday,weekendGrouping:"coverage",
      },now,days);
      if(!weekday)preview.groups=[
        mergedSigninGroup(preview.groups.slice(0,2),"上午"),
        mergedSigninGroup(preview.groups.slice(2),"下午"),
      ];
      sortMembers(preview);
      const label=weekday?"周内第 "+(index+1)+" 周":signinLabels[kind].slice(0,2)+(extra?"补打":"");
      result.push({id:kind+"-"+index,kind,label,extra,sheets:monthlyPrintSheets[kind],preview,key:signinPlanKey(preview)});
    }
    if(supplements.includes(kind)&&dates[kind].length<=(kind==="weekday"?4:1))invalid("该月份的此类签到表没有额外日期。");
  }
  return result;
}

export function monthlyWorkbookPreview(block:MonthlySigninBlock):SigninPreview{
  const {preview}=block;
  if(block.kind==="weekday")return preview;
  const empty={label:"未选打印",members:[]};
  return {...preview,groups:[block.sheets.includes(monthlyPrintSheets[block.kind][0])?preview.groups[0]:empty,empty,
    block.sheets.includes(monthlyPrintSheets[block.kind][1])?preview.groups[1]:empty,empty]};
}
