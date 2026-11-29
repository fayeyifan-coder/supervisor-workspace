import { useRef, useState } from "react";
import type { Student, WorkspaceApi } from "./contracts";
import { shanghaiParts } from "./schedule-calendar";
import { monthlySigninDates, signinLabels, signinSourceLabels, type MonthlySigninBlock, type MonthlySigninInput,
  type MonthlySigninResult, type SigninChange, type SigninKind, type SigninTemplateVersion } from "./signin-calendar";

const kinds=Object.keys(signinLabels) as SigninKind[];
const teacherKey="signin-responsible-teacher";
const dateLabel=(date:string)=>date.slice(5);
const groupKey=(block:MonthlySigninBlock,index:number)=>block.id+"/"+index;
type RosterEdits=Record<string,Record<string,boolean>>;

function changesFor(block:MonthlySigninBlock, edits:RosterEdits):SigninChange[]{
 return block.preview.groups.flatMap((group,index)=>Object.entries(edits[groupKey(block,index)]??{}).flatMap(([studentId,include])=>{
  const original=group.members.find(member=>member.studentId===studentId);
  if(Boolean(original)===include)return [];
  const dates=original?original.days.map(day=>day.date):[block.preview.dates[0]];
  return dates.map(date=>({group:index,studentId,date,include}));
 }));
}

export function SigninSheetPanel({api,students,studentId,day}:{
 api:WorkspaceApi;students:Student[];studentId:string;day:string;
}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false);
 const [month,setMonth]=useState(""),[supplements,setSupplements]=useState<SigninKind[]>([]),[selected,setSelected]=useState<SigninKind[]>(kinds);
 const [templates,setTemplates]=useState<SigninTemplateVersion[]>([]),[blocks,setBlocks]=useState<MonthlySigninBlock[]>([]);
 const [teacher,setTeacher]=useState(()=>localStorage.getItem(teacherKey)??"");
 const [phones,setPhones]=useState<Record<string,string>>({}),[edits,setEdits]=useState<RosterEdits>({});
 const [adding,setAdding]=useState<Record<string,string>>({});
 const [result,setResult]=useState<MonthlySigninResult>(),[notice,setNotice]=useState("");
 const inFlight=useRef(false);
 const period=month||(day||shanghaiParts(Date.now()).date).slice(0,7);
 const calendar=monthlySigninDates(period);
 const people=students.filter(s=>!studentId||s.id===studentId);
 const input:MonthlySigninInput={month:period,studentId:studentId||undefined,supplements};
 const ready=blocks.length>0&&blocks[0].preview.input.studentId===(studentId||undefined)&&
  blocks[0].preview.dates[0].slice(0,7)===period;
 const used=ready?blocks.filter(block=>selected.includes(block.kind)):[];
 const papers=used.reduce((count,block)=>count+block.sheets.length,0);
 const hasEdits=Object.keys(edits).length>0||Object.values(phones).some(Boolean);
 const latest=Object.fromEntries(kinds.map(kind=>[kind,templates.find(entry=>entry.kind===kind)]));
 const canOutput=(batch:MonthlySigninBlock[])=>!busy&&teacher.trim()&&batch.length&&batch.every(block=>latest[block.kind]);
 function reset(){
  setBlocks([]);setPhones({});setEdits({});setAdding({});setResult(undefined);setNotice("");
 }
 function changeScope(run:()=>void){
  if(hasEdits&&!window.confirm("更改打印范围会清除本次名单调整和电话。是否继续？"))return;
  reset();run();
 }
 function setIncluded(key:string,id:string,include:boolean){
  setEdits(previous=>({...previous,[key]:{...previous[key],[id]:include}}));
 }
 async function work(run:()=>Promise<void>){
  if(inFlight.current)return;
  inFlight.current=true;setBusy(true);setNotice("");
  try{await run();}catch{setNotice("无法完成月度签到操作，请核对本机模板和 Excel。");}
  finally{inFlight.current=false;setBusy(false);}
 }
 function readTemplates(){
  return work(async()=>{
   const response=await api.monthlySigninTemplates();
   if(response.ok)setTemplates(response.value);else setNotice(response.message);
  });
 }
 function register(kind:SigninKind){
  return work(async()=>{
   const response=await api.registerMonthlySigninTemplate(kind);
   if(!response.ok){setNotice(response.message);return;}
   if(!response.value)return;
   const next=response.value;
   setTemplates(previous=>[next,...previous.filter(entry=>entry.version!==next.version)]);
   setNotice(signinLabels[kind]+"原件已登记。");
  });
 }
 function preview(){
  return work(async()=>{
   const response=await api.previewMonthlySignin(input);
   if(response.ok)setBlocks(response.value);else setNotice(response.message);
  });
 }
 function generate(batch:MonthlySigninBlock[]){
  return work(async()=>{
   setResult(undefined);
   const included=new Set<string>();
   for(const block of batch)block.preview.groups.forEach((group,index)=>{
    const changes=edits[groupKey(block,index)]??{};
    for(const member of group.members)if(changes[member.studentId]!==false)included.add(member.studentId);
    for(const [id,active] of Object.entries(changes))if(active)included.add(id);
   });
   const response=await api.exportMonthlySignin({input,teacher,
    versions:Object.fromEntries(kinds.map(kind=>[kind,latest[kind]?.version])),
    phones:Object.fromEntries(Object.entries(phones).filter(([id])=>included.has(id))),
    blocks:batch.map(block=>({id:block.id,key:block.key,sheets:block.sheets,changes:changesFor(block,edits)}))});
   if(!response.ok){setNotice(response.message);return;}
   if(response.value)setResult(response.value);
  });
 }
 return <section className="panel signin-panel" aria-label="月度签到表">
  <div className="schedule-form-heading"><h2>月度签到表</h2>
   <button type="button" className="secondary" aria-expanded={open} disabled={busy} onClick={()=>{
    if(!open){setTeacher(localStorage.getItem(teacherKey)??"");void readTemplates();}setOpen(!open);
   }}>{open?"收起签到表":"生成签到表"}</button>
  </div>
  {open&&<div data-profile-switch-draft={hasEdits||busy?"":undefined}>
   <fieldset className="schedule-fields" disabled={busy}>
    <label>月份<input type="month" value={period} onChange={e=>{const value=e.target.value;changeScope(()=>{setMonth(value);setSupplements([]);});}}/></label>
    <label>负责老师<input data-signin-teacher type="text" maxLength={24} value={teacher} onChange={e=>{
     const value=e.target.value;setTeacher(value);localStorage.setItem(teacherKey,value);
    }}/></label>
   </fieldset>
   <fieldset className="schedule-fields" disabled={busy}><legend>打印材料</legend>
    {kinds.map(kind=><label key={kind}><input type="checkbox" checked={selected.includes(kind)} onChange={e=>{
     const checked=e.target.checked;setSelected(previous=>checked?[...previous,kind]:previous.filter(value=>value!==kind));
    }}/>{signinLabels[kind]}</label>)}
   </fieldset>
   {calendar&&kinds.some(kind=>calendar[kind].length>(kind==="weekday"?4:1))&&<fieldset className="schedule-fields" disabled={busy}>
    <legend>可选补打</legend>{kinds.filter(kind=>calendar[kind].length>(kind==="weekday"?4:1)).map(kind=><label key={kind}>
     <input type="checkbox" checked={supplements.includes(kind)} onChange={e=>{
      const checked=e.target.checked;changeScope(()=>setSupplements(previous=>checked?[...previous,kind]:previous.filter(value=>value!==kind)));
     }}/>{kind==="weekday"?"周内额外一周":signinLabels[kind].slice(0,2)+"第五次"}（{calendar[kind].slice(kind==="weekday"?4:1).flat().map(dateLabel).join("、")}）
    </label>)}
   </fieldset>}
   <details><summary>登记和复用原始模板</summary>
    <div className="schedule-buttons">{kinds.map(kind=><p key={kind}>
     <button type="button" className="secondary" disabled={busy} onClick={()=>void register(kind)}>{latest[kind]?"重新登记":"登记"}{signinLabels[kind]}</button>
     {" "}{latest[kind]?<span title={latest[kind].sha256}>版本 {latest[kind].version.slice(0,8)} · SHA256 {latest[kind].sha256.slice(0,12)}…</span>:"尚未登记"}
    </p>)}</div>
   </details>
   <p className="muted">默认八张。周内四张按周，周六、周日各两张按上午和下午。请核对原件保留的日期、签字区和负责人。电话缺失时留空。</p>
   <button type="button" className="secondary" disabled={busy} onClick={()=>changeScope(()=>void preview())}>预览月度预计名单</button>
   {ready&&<div className="signin-preview">
    {used.map(block=><details key={block.id} className="signin-group">
     <summary>{block.label} · {block.preview.dates.map(dateLabel).join("、")} · {block.sheets.length} 张</summary>
     {block.preview.warnings.length>0&&<ul>{block.preview.warnings.map((entry,index)=>
      <li key={index}>{dateLabel(entry.date)} {entry.time} · {entry.alias} · {entry.reason}</li>)}</ul>}
     {block.preview.groups.map((group,index)=>{
      const key=groupKey(block,index), names=edits[key]??{}, members=new Map(group.members.map(member=>[member.studentId,member]));
      const ids=[...new Set([...members.keys(),...Object.keys(names)])];
      return <section key={key}>
       <h3>{group.label}</h3>
       <div className="signin-table"><table>
        <thead><tr><th scope="col">列入</th><th scope="col">学生</th><th scope="col">预计日期及来源</th><th scope="col">联系电话</th></tr></thead>
        <tbody>{ids.map(id=>{
         const student=people.find(person=>person.id===id),member=members.get(id);
         return <tr key={id}><td><input type="checkbox" disabled={busy} checked={names[id]??Boolean(member)}
          aria-label={"列入 "+(student?.alias??"学生")} onChange={ev=>setIncluded(key,id,ev.target.checked)}/></td>
          <th scope="row">{student?.alias??member?.alias??"待核对学生"}</th>
          <td>{member?.days.map(date=>dateLabel(date.date)+" "+date.sources.map(origin=>signinSourceLabels[origin]).join("、")).join("；")??"人工补入"}</td>
          <td><input type="tel" maxLength={25} disabled={busy} value={phones[id]??""} aria-label={(student?.alias??"学生")+" 联系电话"}
           onChange={ev=>{const value=ev.target.value;setPhones(previous=>({...previous,[id]:value}));}}/></td></tr>;
        })}</tbody>
       </table></div>
       <div className="schedule-buttons"><label>补入<select disabled={busy} value={adding[key]??""} onChange={e=>{
        const value=e.target.value;setAdding(previous=>({...previous,[key]:value}));
       }}><option value="">选择学生</option>{people.filter(person=>!ids.includes(person.id)).map(person=><option key={person.id} value={person.id}>{person.alias}</option>)}</select></label>
        <button type="button" disabled={busy||!adding[key]} onClick={()=>{setIncluded(key,adding[key],true);setAdding(p=>({...p,[key]:""}));}}>加入名单</button>
       </div>
       {block.sheets.length>1&&<button type="button" disabled={!canOutput([block])} onClick={()=>void generate([{...block,sheets:[block.sheets[index]]}])}>
        仅生成{block.label}{group.label}
       </button>}
      </section>;
     })}
     <button type="button" disabled={!canOutput([block])} onClick={()=>void generate([block])}>仅生成{block.label}</button>
    </details>)}
    <div className="schedule-buttons">
     {kinds.filter(kind=>selected.includes(kind)).map(kind=><button type="button" className="secondary" key={kind}
      disabled={!canOutput(used.filter(block=>block.kind===kind))} onClick={()=>void generate(used.filter(block=>block.kind===kind))}>仅生成{signinLabels[kind]}</button>)}
     <button type="button" className="primary" disabled={!canOutput(used)} onClick={()=>void generate(used)}>生成所选 {papers} 张打印件</button>
    </div>
   </div>}
   {result&&<div role="status">
    <p>已生成 {result.pages} 张单页打印件及 {result.workbooks} 份原版工作簿。</p>
    {result.archiveWarnings>0&&<p>{result.archiveWarnings} 份工作簿归档失败，请保留输出文件。</p>}
    <p>{result.printFolder}</p>
    <button type="button" disabled={busy} onClick={()=>void work(async()=>{const response=await api.openMonthlySigninPrintFolder();if(!response.ok)setNotice(response.message);})}>打开打印件文件夹</button>
   </div>}
   {notice&&<p role="status">{notice}</p>}
  </div>}
 </section>;
}
