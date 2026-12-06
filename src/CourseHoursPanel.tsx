import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import type {Result,Student,WorkspaceApi} from "./contracts";
import {feeLabels,hoursDisplay,hoursInput,type BillableVisit,type ClockChange,type CoursePeriod,type FeeChange,type FeeDay,
  type FeeImportChoice,type FeeImportPreview,type FeeType,type FeeView,type HourEntry,type HourSummary} from "./course-hours-model";
import type {GroupSlot,GroupVisit} from "./group-attendance";
import {groupByGrade} from "./grade-groups";
import {attendanceHalfDays,occupiedMilliseconds,shanghaiMinute,shanghaiParts,shiftDate} from "./schedule-calendar";
import "./course-hours.css";

const now=()=>shanghaiParts(Date.now()).date;
const id=()=>crypto.randomUUID();
const entryLabel={opening:"期初余额",credit:"新增课时",adjustment:"课时调整",charge:"确认课消",reverse:"撤销课消"};
const sourceLabel={clock:"到离校",precise:"精确签到",group:"分组考勤"};
const visitLabel={missingTime:"时间待补录",conflict:"考勤重叠待核对",priorBalance:"已包含在期初",missingBalance:"期初余额待登记",
  pending:"课消待确认",confirmed:"课消已确认",review:"课消来源变化",notPackage:"非课包"};
const timeText=(at:number|null)=>at===null?"":shanghaiParts(at).time+":"+String(Math.floor(at/1000)%60).padStart(2,"0");
function localTime(date:string,value:string){
  if(!/^\d{2}:\d{2}(?::[0-5]\d)?$/.test(value))return null;
  const minute=shanghaiMinute(date,value.slice(0,5));
  return minute===null?null:minute+Number(value.slice(6)||0)*1000;
}
function useOperation(){
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[unknown,setUnknown]=useState(false);
  const inFlight=useRef(false);
  const pending=useRef<()=>void>(undefined);
  function run<T>(action:()=>Promise<Result<T>>,success:(value:T)=>void){
    if(inFlight.current)return;
    inFlight.current=true;setBusy(true);setError("");
    pending.current=()=>run(action,success);
    void action().then(result=>{
      if(result.ok){pending.current=undefined;setUnknown(false);success(result.value);}
      else{
        if(result.code!=="unknown"){pending.current=undefined;setUnknown(false);}else setUnknown(true);
        setError(result.message);
      }
    }).catch(()=>{setUnknown(true);setError("操作结果待核对。请重试同一请求。");})
      .finally(()=>{inFlight.current=false;setBusy(false);});
  }
  return {busy,error,unknown,run,retry:()=>pending.current?.(),message:setError};
}
type Operation=ReturnType<typeof useOperation>;
function Feedback({operation}:{operation:Operation}){
  return <>{operation.error&&<p className="notice pending" role="status">{operation.error}</p>}
    {operation.unknown&&<button type="button" className="secondary" disabled={operation.busy} onClick={operation.retry}>重试同一请求</button>}</>;
}
function FeeOptions(){
  return <>{Object.entries(feeLabels).map(([key,label])=><option value={key} key={key}>{label}</option>)}</>;
}
function StudentOptions({students}:{students:Student[]}){
  return <>{groupByGrade(students).map(group=><optgroup key={group.key} label={group.label}>
    {group.students.map(student=><option value={student.id} key={student.id}>{student.alias}</option>)}
  </optgroup>)}</>;
}
function ledgerQuantity(entry:HourEntry){
  return hoursDisplay(entry.kind==="charge"?-entry.quantityMs:entry.quantityMs);
}

export function StudentFeePanel({api,studentId,refresh,onActivity}:{api:WorkspaceApi;studentId:string;refresh:number;onActivity:(state:{busy:boolean;dirty:boolean})=>void}){
  const [value,setValue]=useState<FeeView>(),[readError,setReadError]=useState("");
  const [edit,setEdit]=useState<"term"|"credit"|"adjustment">();
  const [type,setType]=useState<FeeType>("unknown"),[effective,setEffective]=useState(now),[expires,setExpires]=useState("");
  const [opening,setOpening]=useState(false),[cutoff,setCutoff]=useState(""),[hours,setHours]=useState(""),[note,setNote]=useState("");
  const operation=useOperation();
  useEffect(()=>{
    let current=true;
    void api.feeView(studentId).then(r=>{if(current){if(r.ok)setValue(r.value);else setReadError(r.message);}})
      .catch(()=>{if(current)setReadError("无法读取收费档案。");});
    return()=>{current=false;};
  },[api,studentId,refresh]);
  useEffect(()=>{onActivity({busy:operation.busy||operation.unknown,dirty:Boolean(edit)});
    return()=>onActivity({busy:false,dirty:false});},[onActivity,operation.busy,operation.unknown,edit]);
  const current=value?.terms.filter(t=>t.effectiveOn<=now()).sort((a,b)=>b.effectiveOn.localeCompare(a.effectiveOn)||b.revision-a.revision)[0];
  const canPackage=current?.type==="package"&&value?.cutoff;
  function start(mode:typeof edit){
    setEdit(mode);setType(current?.type??"unknown");setEffective(now());setExpires(current?.expiresOn??"");
    setOpening(false);setCutoff("");setHours("");setNote(mode==="term"?current?.note??"":"");operation.message("");
  }
  function save(){
    if(!value||!edit)return;
    const quantityMs=hoursInput(hours);
    if((edit!=="term"||opening)&&quantityMs===null){operation.message("请输入精确到四位小数的小时数。");return;}
    const change:FeeChange=edit==="term"?{kind:"term",requestId:id(),studentId,expectedRevision:value.terms[0]?.revision??0,type,
      effectiveOn:effective,expiresOn:type==="package"?null:expires||null,note,
      ...(opening&&type==="package"&&quantityMs!==null?{opening:{date:cutoff,quantityMs}}:{})}:
      {kind:edit,requestId:id(),studentId,date:effective,quantityMs:quantityMs!,reason:note};
    operation.run(()=>api.feeSave(change),updated=>{setValue(updated);setEdit(undefined);});
  }
  const locked=operation.busy||operation.unknown;
  return <section className="panel course-section" data-profile-switch-draft={edit||locked?"":undefined}>
    <header className="course-head"><div><h2>收费与课时</h2><div className="course-current">
      <strong>{feeLabels[current?.type??"unknown"]}</strong>
      {current?.type==="package"?<>剩余 <strong>{hoursDisplay(value?.remainingMs??null)}</strong>{value?.remainingMs!=null&&value.remainingMs<=0&&
        <small role="status">{value.remainingMs<0?"余额为负，请核对课消或续包。":"余额为零，请核对后续安排。"}</small>}</>:
        current?.expiresOn&&<>到期 <strong>{current.expiresOn}</strong></>}
    </div></div>
    <button type="button" className="secondary" disabled={!value||locked||Boolean(edit)} onClick={()=>start("term")}>登记收费版本</button></header>
    {readError&&<p role="alert">{readError}</p>}
    {!value&&!readError&&<p role="status">正在读取收费档案…</p>}
    {canPackage&&!edit&&<div className="course-actions">
      <button type="button" className="secondary" disabled={locked} onClick={()=>start("credit")}>新增课时</button>
      <button type="button" className="secondary" disabled={locked} onClick={()=>start("adjustment")}>课时调整</button>
    </div>}
    {edit&&<fieldset className="course-form" disabled={locked}>
      <legend>{edit==="term"?"登记收费版本":entryLabel[edit]}</legend>
      {edit==="term"&&<label>收费类型<select value={type} onChange={e=>{setType(e.target.value as FeeType);setOpening(false);}}><FeeOptions/></select></label>}
      <label>{edit==="term"?"生效日期":"发生日期"}<input type="date" value={effective} onChange={e=>setEffective(e.target.value)}/></label>
      {edit==="term"&&type!=="package"&&<label>到期日期<input type="date" value={expires} onChange={e=>setExpires(e.target.value)}/></label>}
      {edit==="term"&&type==="package"&&<label className="course-check"><input type="checkbox" checked={opening} onChange={e=>setOpening(e.target.checked)}/>确认新的期初余额</label>}
      {edit==="term"&&opening&&<label>余额截止日（日终）<input type="date" value={cutoff} onChange={e=>setCutoff(e.target.value)}/></label>}
      {(opening||edit!=="term")&&<label>课时（小时）<input inputMode="decimal" value={hours} onChange={e=>setHours(e.target.value)}/></label>}
      <label>{edit==="term"?"备注":"原因"}<input value={note} maxLength={500} onChange={e=>setNote(e.target.value)}/></label>
      {opening&&<p className="muted course-wide">余额已包含截止日及以前的课消。</p>}
      <div className="course-actions course-wide"><button type="button" className="primary" onClick={save}>保存</button>
        <button type="button" className="secondary" onClick={()=>start(undefined)}>取消</button></div>
    </fieldset>}
    <Feedback operation={operation}/>
    {value&&<details><summary>收费版本与课时流水</summary>
      <ul className="course-history">{value.terms.map(term=><li key={term.revision}>
        {term.effectiveOn} · {feeLabels[term.type]} · 第 {term.revision} 版{term.expiresOn&&" · 到期 "+term.expiresOn}{term.note&&" · "+term.note}
      </li>)}</ul>
      <div className="course-table"><table><thead><tr><th>日期</th><th>变动</th><th className="course-num">课时</th><th>来源及原因</th></tr></thead>
        <tbody>{value.entries.map(entry=><tr key={entry.id}><td>{entry.date}</td><td>{entryLabel[entry.kind]}</td>
          <td className="course-num">{ledgerQuantity(entry)}</td>
          <td>{entry.basis&&sourceLabel[entry.basis.kind]+" 第 "+entry.basis.revision+" 版 · "}{entry.reason||"—"}</td></tr>)}</tbody>
      </table>{!value.entries.length&&<p className="muted">尚无课时流水。</p>}</div>
    </details>}
  </section>;
}

type TimedEdit={kind:"time";studentId:string;visit?:BillableVisit}|{kind:"charge";visit:BillableVisit}|{kind:"reverse";entry:HourEntry};
type RegisterFilter=""|"notHere"|"present"|"open"|"left"|"missing"|"review";
export function BillingToday({api,students,date,slot,data,groups,preciseExpected,feeFilter,disabled,onSaved,onEditing,onPresent,onPrecision}:{api:WorkspaceApi;students:Student[];date:string;slot:GroupSlot;
  data?:FeeDay;groups:GroupVisit[];preciseExpected:ReadonlySet<string>;feeFilter:FeeType|"";disabled:boolean;onSaved:()=>void;onPrecision:()=>void;
  onEditing:(active:boolean)=>void;onPresent:(entries:{id:string;visit?:GroupVisit}[],studySeconds?:number)=>void}){
  const operation=useOperation();
  const [editor,setEditor]=useState<TimedEdit>(),[inAt,setInAt]=useState(""),[outAt,setOutAt]=useState("");
  const [count,setCount]=useState(""),[deduction,setDeduction]=useState("0"),[reason,setReason]=useState("");
  const [useSuggestedDeduction,setUseSuggestedDeduction]=useState(false);
  const [showHistory,setShowHistory]=useState(false);
  const [search,setSearch]=useState(""),[grade,setGrade]=useState(""),[filter,setFilter]=useState<RegisterFilter>("");
  const [picked,setPicked]=useState<string[]>([]),[batchTime,setBatchTime]=useState(false),[dayNow,setDayNow]=useState(now);
  useEffect(()=>{const timer=window.setInterval(()=>setDayNow(now()),10_000);return()=>window.clearInterval(timer);},[]);
  const locked=disabled||operation.busy||operation.unknown;
  const editing=Boolean(editor)||batchTime||operation.busy||operation.unknown;
  useLayoutEffect(()=>{onEditing(editing);return()=>onEditing(false);},[editing,onEditing]);
  const names=new Map(students.map(s=>[s.id,s.alias]));
  const sameDay=date===dayNow;
  const needsReview=data?.reviews??[];
  const reversalCutoff=editor?.kind==="reverse"?data?.cutoffs[editor.entry.studentId]:null;
  const gradeGroups=groupByGrade(students);
  const byGroup=new Map(groups.map(v=>[v.studentId,v]));
  const rows=gradeGroups.flatMap(g=>g.students.filter(s=>!grade||g.key===grade)).flatMap(student=>{
    if(!data)return [];
    const visits=data.visits.filter(v=>v.studentId===student.id).sort((a,b)=>(a.inAt??0)-(b.inAt??0));
    const group=byGroup.get(student.id),type=data.types[student.id]??"unknown";
    const exact=preciseExpected.has(student.id),expected=exact||group?.planState==="expected"&&group.status!=="leave";
    const query=search.trim().toLowerCase();
    if(feeFilter&&type!==feeFilter||query&&!student.alias.toLowerCase().includes(query)||
      !group&&!visits.length&&!query&&type!=="package"&&!expected||
      !group&&!visits.length&&(student.lifecycleStatus??"active")!=="active")return [];
    const open=visits.find(v=>v.inAt!==null&&v.outAt===null);
    const sceneVisits=visits.filter(v=>slot==="day"||(v.kind==="group"?v.slot===slot:attendanceHalfDays(date,v.slot,v.inAt,v.outAt).includes(slot)));
    const sceneOpen=sceneVisits.some(v=>v.inAt!==null&&v.outAt===null);
    const contradictions=[...new Set(sceneVisits.flatMap(v=>v.contradictions??[]))];
    const review=contradictions.length>0||sceneVisits.some(v=>v.status==="review"||v.status==="conflict")||
      needsReview.some(v=>v.studentId===student.id&&(slot==="day"||v.basis&&attendanceHalfDays(date,"day",v.basis.inAt,v.basis.outAt).includes(slot)));
    const present=sceneVisits.length>0||group?.status==="attended";
    const missing=sceneVisits.some(v=>v.kind==="group"&&type!=="package"?v.studySeconds===null:v.inAt===null||v.outAt===null&&!sameDay);
    if(filter==="notHere"&&present||filter==="present"&&!present||
      filter==="open"&&(!sceneOpen||!sameDay)||filter==="left"&&(!sceneVisits.some(v=>v.outAt!==null)||sceneOpen)||
      filter==="missing"&&!missing||filter==="review"&&!review)return [];
    return [{student,visits,sceneVisits,group,type,open,review,present,missing,contradictions,exact,expected}];
  }).sort((a,b)=>Number(b.expected)-Number(a.expected));
  const selected=rows.filter(row=>picked.includes(row.student.id));
  const billing=selected.filter(row=>row.type==="package");
  const cards=selected.filter(row=>row.type!=="package"&&!row.review&&(!row.group||row.group.status==="pending")&&!row.present&&(!row.exact||Boolean(row.group)));
  const describe=(entries:{student:{alias:string}}[])=>entries.map(row=>row.student.alias).join("、");
  function clockAction(studentId:string,visit?:BillableVisit):ClockChange{
    return {kind:visit?"departure":"arrival",requestId:id(),id:visit?.id??id(),expectedRevision:visit?.revision??0,studentId,date};
  }
  function clockBatch(changes:ClockChange[]){
    operation.run(()=>api.attendanceClockBatch(changes),()=>{setPicked([]);setBatchTime(false);onSaved();});
  }
  function bulkNow(leaving:boolean){
    const entries=billing.filter(row=>!row.review&&(leaving?row.open?.kind==="clock":!row.open));
    if(entries.length!==billing.length||!entries.length||date!==now())return;
    const at=timeText(Date.now());
    if(window.confirm(date+" "+at+"，按确认瞬间登记"+(leaving?"离校":"到校")+"："+describe(entries)))
      clockBatch(entries.map(row=>clockAction(row.student.id,leaving?row.open:undefined)));
  }
  function cardPresent(entries:typeof rows,hours?:number){
    if(!entries.length||date>now())return;
    if(entries.length>1&&!window.confirm(date+" 确认实际到课："+describe(entries)+(hours===undefined?"":"，实际学习 "+hours+" 小时")))return;
    onPresent(entries.map(row=>({id:row.student.id,visit:row.group})),hours===undefined?undefined:hours*3600);
    setPicked([]);
  }
  function edit(value:TimedEdit){
    setEditor(value);setReason("");operation.message("");
    if(value.kind==="time"){setInAt(timeText(value.visit?.inAt??null));setOutAt(timeText(value.visit?.outAt??null));}
    if(value.kind==="charge"){setCount("");setDeduction("0");setUseSuggestedDeduction(false);}
  }
  function clock(change:ClockChange){
    operation.run(()=>api.attendanceClock(change),()=>{setEditor(undefined);onSaved();});
  }
  function quick(studentId:string,visit?:BillableVisit){
    clock(clockAction(studentId,visit));
  }
  function save(){
    if(!editor)return;
    if(editor.kind==="time"){
      const visit=editor.visit,start=visit&&inAt===timeText(visit.inAt)?visit.inAt:localTime(date,inAt);
      const end=visit&&outAt===timeText(visit.outAt)?visit.outAt:outAt?localTime(date,outAt):null;
      if(start===null||outAt&&end===null){operation.message("请填写有效到校和离校时间。");return;}
      clock({kind:"correction",id:visit?.id??id(),expectedRevision:visit?.revision??0,requestId:id(),studentId:editor.studentId,date,inAt:start,outAt:end,reason});
      return;
    }
    let change:FeeChange;
    if(editor.kind==="reverse")change={kind:"reverse",requestId:id(),studentId:editor.entry.studentId,entryId:editor.entry.id,reason};
    else{
      const {visit}=editor;
      const nonBillableMs=useSuggestedDeduction?(visit.backfill?.nonBillableMs??0):hoursInput(deduction);
      const quantityMs=count.trim()===""&&visit.onsiteMs!==null&&nonBillableMs!==null?visit.onsiteMs-nonBillableMs:hoursInput(count);
      if(quantityMs===null||nonBillableMs===null||quantityMs<0||nonBillableMs<0){operation.message("请核对确认课时及不计费时长。");return;}
      change={kind:"charge",requestId:id(),studentId:visit.studentId,date:visit.date,
        basis:{kind:visit.kind,id:visit.id,revision:visit.revision},quantityMs,nonBillableMs,reason};
    }
    operation.run(()=>api.feeSave(change),()=>{setEditor(undefined);onSaved();});
  }
  return <section className="course-section group-work" data-profile-switch-draft={editing?"":undefined} aria-label="课包到离校">
    <header className="course-head"><h2>当天学生</h2>
      <button type="button" className="secondary" aria-pressed={showHistory} onClick={()=>setShowHistory(!showHistory)}>当日记录</button></header>
    <Feedback operation={operation}/>
    <div className="group-actions">
      <label>临时学生或姓名<input type="search" value={search} disabled={editing} onChange={e=>{setSearch(e.target.value);setPicked([]);}}/></label>
      <label>年级<select value={grade} disabled={editing} onChange={e=>{setGrade(e.target.value);setPicked([]);}}><option value="">全部年级</option>
        {gradeGroups.map(g=><option key={g.key} value={g.key}>{g.label}</option>)}</select></label>
      <label>到课状态（{slot==="day"?"当日":"本场"}）<select value={filter} disabled={editing} onChange={e=>{setFilter(e.target.value as RegisterFilter);setPicked([]);}}>
        <option value="">全部状态</option><option value="notHere">未到课</option><option value="present">已到课</option>
        <option value="open">在校中</option><option value="left">已离校</option><option value="missing">待补录</option>
        <option value="review">待复核</option></select></label>
    </div>
    {!data?<p role="status">正在读取到课…</p>:!rows.length&&<p className="muted">当前筛选下没有学生。</p>}
    {selected.length>0&&<div className="group-actions">
      <span>已选 {selected.length} 人</span>
      <button type="button" className="secondary" disabled={locked||editing||!sameDay||!billing.length||billing.some(r=>r.open||r.review)} onClick={()=>bulkNow(false)}>批量到校</button>
      <button type="button" className="secondary" disabled={locked||editing||!sameDay||!billing.length||billing.some(r=>r.open?.kind!=="clock"||r.review)} onClick={()=>bulkNow(true)}>批量离校</button>
      <button type="button" className="secondary" disabled={locked||editing||date>dayNow||!billing.length||billing.some(r=>r.open||r.review)} onClick={()=>{setInAt("");setOutAt("");setReason("");setBatchTime(true);}}>批量补录统一时间</button>
      <button type="button" className="secondary" disabled={locked||editing||!cards.length} onClick={()=>cardPresent(cards)}>批量确认非课包到课</button>
    </div>}
    {batchTime&&<fieldset className="course-form" disabled={locked}><legend>{date} · {describe(billing)}</legend>
      <label>实际到校<input type="time" step="1" value={inAt} onChange={e=>setInAt(e.target.value)}/></label>
      <label>实际离校<input type="time" step="1" value={outAt} onChange={e=>setOutAt(e.target.value)}/></label>
      <label>原因<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button type="button" className="primary" onClick={()=>{
        const start=localTime(date,inAt),end=outAt?localTime(date,outAt):null;
        if(start===null||outAt&&end===null||!reason.trim()||!billing.length){operation.message("请核对名单及实际时刻并填写原因。");return;}
        if(window.confirm(date+" "+inAt+" 至 "+(outAt||"待补录")+"："+describe(billing)))
          clockBatch(billing.map(row=>({kind:"correction",id:id(),requestId:id(),studentId:row.student.id,date,expectedRevision:0,inAt:start,outAt:end,reason})));
      }}>确认实际时刻</button><button type="button" className="secondary" onClick={()=>setBatchTime(false)}>取消</button>
    </fieldset>}
    <div className="course-table"><table><thead><tr><th>选择</th><th>学生</th><th>{showHistory||slot==="day"?"当天记录":"本场记录"}</th><th className="course-num">全天已知在校</th><th>操作</th></tr></thead><tbody>
      {rows.map(row=>{
        const {student,visits,sceneVisits,type,group,present,review,missing,contradictions,open:onsite}=row;
        const packageType=type==="package";
        const actual=occupiedMilliseconds(visits.filter(v=>v.status!=="conflict"&&!v.contradictions?.length));
        const cardAction=!packageType&&!review&&!present&&(!row.exact||Boolean(group))&&(!group||group.status==="pending");
        const latest=sceneVisits.find(v=>v===onsite)??sceneVisits.at(-1);
        const visible=showHistory?visits:latest?[latest]:[];
        return <tr key={student.id}>
          <td><input type="checkbox" aria-label={"选中 "+student.alias} checked={picked.includes(student.id)} disabled={locked||editing}
            onChange={e=>setPicked(e.target.checked?[...picked,student.id]:picked.filter(v=>v!==student.id))}/></td>
          <th scope="row">{student.alias}<small>{student.grade} · {feeLabels[type]}{row.expected&&" · 预计"}</small></th>
          <td>{review&&<small>{contradictions.length?"考勤矛盾 · 实际到课与"+contradictions.map(s=>s==="leave"?"请假":"缺勤").join("、")+"记录并存，待复核":"待复核 · 请核对实际考勤"}</small>}{visible.length?visible.map(v=><div key={v.id} className="course-visit">
            <span>{timeText(v.inAt)||"—"} 至 {timeText(v.outAt)||"待补录"}</span>
            <small>{sameDay&&v===onsite?"在校 · ":""}{sourceLabel[v.kind]} · {v.contradictions?.length?"请假或缺勤与实际到课矛盾":visitLabel[v.status]}</small>
          </div>):<span className="muted">{present?"已到课":group?.status==="leave"?"请假":group?.status==="absent"?"缺勤":"未到校"}</span>}
          {visits.length>1&&!showHistory&&<small>共 {visits.length} 次 · 可查看当日记录</small>}</td>
          <td className="course-num">{hoursDisplay(actual)}{missing&&<small>待补录</small>}</td>
          <td><div className="course-actions">
            {packageType&&sameDay&&!review&&(!onsite||onsite.kind==="clock")&&<button type="button" className="secondary" disabled={locked||editing}
              onClick={()=>quick(student.id,onsite)}>{onsite?"登记离校":"登记到校"}</button>}
            {packageType&&date<=dayNow&&<button type="button" className="secondary" disabled={locked||editing}
              onClick={()=>edit({kind:"time",studentId:student.id})}>补录</button>}
            {cardAction&&<button type="button" className="secondary" disabled={locked||editing||date>dayNow}
              onClick={()=>cardPresent([row])}>确认到课</button>}
            {row.exact&&!group&&!present&&type!=="package"&&<button type="button" className="secondary" disabled={locked||editing} onClick={onPrecision}>精确签到</button>}
          </div>{visible.map(v=><div className="course-actions" key={v.id}>
            {v.kind==="clock"&&<button type="button" className="secondary" disabled={locked||editing}
              onClick={()=>edit({kind:"time",studentId:student.id,visit:v})}>更正时间</button>}
            {v.status==="pending"&&<button type="button" className="secondary" disabled={locked||editing}
              onClick={()=>edit({kind:"charge",visit:v})}>核对课消</button>}
            {v.status==="confirmed"&&v.entry&&<button type="button" className="secondary" disabled={locked||editing}
              onClick={()=>edit({kind:"reverse",entry:v.entry!})}>撤销课消</button>}
          </div>)}</td></tr>;
      })}
    </tbody></table></div>
    {showHistory&&Boolean(data?.clockHistory?.length)&&<details><summary>到离校历史修订</summary><ul className="course-history">
      {data?.clockHistory?.map(row=><li key={row.id+"/"+row.revision}>{names.get(row.studentId)} · 第 {row.revision} 版 ·
        {" "+timeText(row.inAt)+" 至 "+(timeText(row.outAt)||"待补录")}{row.cancelled&&" · 已撤销"}{row.reason&&" · "+row.reason}</li>)}
    </ul></details>}
    {needsReview.map(entry=><div key={entry.id} className="course-actions"><span>{names.get(entry.studentId)} · 考勤或收费口径待核对 · 原确认课消 {hoursDisplay(entry.quantityMs)}</span>
      <button type="button" className="secondary" disabled={locked||editing} onClick={()=>edit({kind:"reverse",entry})}>核对并撤销原课消</button></div>)}
    {editor&&<fieldset className="course-form" disabled={locked}><legend>{editor.kind==="time"?"到离校时间":editor.kind==="charge"?"确认课包课消":"撤销原课消"}</legend>
      {editor.kind==="time"&&<><label>到校<input type="time" step="1" value={inAt} onChange={e=>setInAt(e.target.value)}/></label>
        <label>离校<input type="time" step="1" value={outAt} onChange={e=>setOutAt(e.target.value)}/></label></>}
      {editor.kind==="charge"&&<>
        <p className="course-wide">原在校 {hoursDisplay(editor.visit.onsiteMs)} · 实际学习 {hoursDisplay(editor.visit.studySeconds===null?null:editor.visit.studySeconds*1000)}</p>
         {editor.visit.backfill?.nonBillableMs!=null&&<label className="course-check course-wide">
           <input type="checkbox" checked={useSuggestedDeduction} onChange={e=>setUseSuggestedDeduction(e.target.checked)}/>
           采用补录的不计费时长 {hoursDisplay(editor.visit.backfill.nonBillableMs)}
         </label>}
         <label>不计费（小时）<input inputMode="decimal" disabled={useSuggestedDeduction} value={deduction} onChange={e=>setDeduction(e.target.value)}/></label>
        <label>人工课消（小时）<input inputMode="decimal" placeholder="留空采用在校减不计费" value={count} onChange={e=>setCount(e.target.value)}/></label>
      </>}
      {editor.kind==="reverse"&&reversalCutoff&&editor.entry.date<=reversalCutoff&&
        <p className="notice course-wide">本笔课消发生于最新余额截止日（{reversalCutoff}）或之前。撤销只保留更正历史，已计入期初余额的课时不会自动恢复。</p>}
      <label>原因<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <div className="course-actions course-wide"><button type="button" className="primary" onClick={save}>{editor.kind==="time"?"保存时间":editor.kind==="charge"?"确认入账":"确认撤销"}</button>
        {editor.kind==="time"&&editor.visit&&<button type="button" className="secondary" disabled={!reason.trim()} onClick={()=>{
          const {visit}=editor; if(visit)clock({kind:"cancel",requestId:id(),id:visit.id,studentId:visit.studentId,date,expectedRevision:visit.revision,reason});
        }}>撤销本次到离校</button>}
        <button className="secondary" type="button" onClick={()=>setEditor(undefined)}>取消</button></div>
    </fieldset>}
  </section>;
}

type ImportDraft={studentId:string;type:FeeType;expiresOn:string;column:""|"C"|"H"|"O";cutoff:string;effectiveOn:string};
function WorkbookImport({api,students,onSaved,onEditing}:{api:WorkspaceApi;students:Student[];onSaved:()=>void;onEditing:(active:boolean)=>void}){
  const operation=useOperation(),[preview,setPreview]=useState<FeeImportPreview>(),[selections,setSelections]=useState<Record<string,ImportDraft>>({});
  const total=Object.values(selections).filter(row=>row.studentId).length;
  const editing=operation.busy||operation.unknown||total>0;
  useEffect(()=>{onEditing(editing);return()=>onEditing(false);},[editing,onEditing]);
  function update(key:string,patch:Partial<ImportDraft>){
    setSelections(prev=>({...prev,[key]:{...prev[key],...patch}}));
  }
  function pick(){
    operation.run(()=>api.feeWorkbook(),result=>{
      if(!result)return;
      setPreview(result);setSelections(Object.fromEntries(result.rows.map(row=>[row.key,{studentId:"",type:row.suggestedType,
        expiresOn:row.expiresOn??"",column:"",cutoff:"",effectiveOn:now()}])));
    });
  }
  async function commit(){
    if(!preview)return;
    const selected=Object.entries(selections).filter(([,row])=>row.studentId);
    if(selected.some(([,row])=>!row.effectiveOn||(row.type==="package"&&(!row.column||!row.cutoff)))){
      operation.message("请确认生效日，以及每条课包记录的余额列和截止日。");return;
    }
    const requests=selected.map(([key,row])=>({key,row,requestId:id()}));
    let choices:FeeImportChoice[]|undefined;
    operation.run(async()=>{
      if(!choices){
        const loaded:FeeImportChoice[]=[];
        for(const {key,row,requestId} of requests){
          const r=await api.feeView(row.studentId);
          if(!r.ok)return r;
          const opening=row.type==="package"&&row.column?{column:row.column,date:row.cutoff}:undefined;
          loaded.push({key,requestId,studentId:row.studentId,type:row.type,expiresOn:row.type==="package"?null:row.expiresOn||null,
            expectedRevision:r.value.terms[0]?.revision??0,effectiveOn:row.effectiveOn,note:"本机收费表确认",...(opening?{opening}:{})});
        }
        choices=loaded;
      }
      return api.feeImport(preview.token,choices);
    },count=>{setPreview(undefined);setSelections({});operation.message("已确认 "+count+" 条匹配。");onSaved();});
  }
  const locked=operation.busy||operation.unknown;
  return <section className="course-section group-work" data-profile-switch-draft={editing?"":undefined}>
    <header className="course-head"><h2>收费表</h2><button type="button" className="secondary" disabled={locked||total>0} onClick={pick}>打开本机收费表</button></header>
    <Feedback operation={operation}/>
    {preview&&<>
      <p className="muted">逐条选择已有学生。未选择的行保留在原表。</p>
      <div className="course-table course-import"><table><thead><tr><th>原表学生</th><th>匹配档案</th><th>收费类型</th><th>生效日期</th><th>日期与课包余额</th></tr></thead>
        <tbody>{preview.rows.map(row=>{
          const form=selections[row.key];
          if(!form)return null;
          return <tr key={row.key}><th scope="row">{row.name}<small>{row.grade} · 第 {row.row} 行</small>
            {row.possibleStudents.length>1&&<small>存在重名，请核对。</small>}</th>
            <td><select aria-label={row.name+" 对应学生"} value={form.studentId} disabled={locked} onChange={e=>update(row.key,{studentId:e.target.value})}>
              <option value="">不导入</option>
              {row.possibleStudents.length>0&&<optgroup label="姓名匹配候选">{students.filter(s=>row.possibleStudents.includes(s.id))
                .map(s=><option key={s.id} value={s.id}>{s.alias} · {s.grade}</option>)}</optgroup>}
              <StudentOptions students={students.filter(s=>!row.possibleStudents.includes(s.id))}/>
            </select></td>
            <td><select aria-label={row.name+" 收费类型"} value={form.type} disabled={locked} onChange={e=>update(row.key,{type:e.target.value as FeeType,column:""})}><FeeOptions/></select></td>
            <td><input aria-label={row.name+" 生效日期"} type="date" value={form.effectiveOn} disabled={locked} onChange={e=>update(row.key,{effectiveOn:e.target.value})}/></td>
            <td>{form.type==="package"?<>
              <label>余额字段<select value={form.column} disabled={locked} onChange={e=>update(row.key,{column:e.target.value as ImportDraft["column"]})}>
                <option value="">请选择余额列</option>
                {row.balances.map(b=><option key={b.column} value={b.column} disabled={b.quantityMs===null}>{b.column} · {b.label} · {b.raw||"空"}</option>)}
              </select></label>
              <label>截止日（日终）<input type="date" value={form.cutoff} disabled={locked} onChange={e=>update(row.key,
                {cutoff:e.target.value,...(form.effectiveOn===now()?{effectiveOn:e.target.value}:{})})}/></label>
            </>:<label>到期{row.expiryText&&!row.expiresOn&&<small>原表 {row.expiryText}</small>}
              <input type="date" value={form.expiresOn} disabled={locked} onChange={e=>update(row.key,{expiresOn:e.target.value})}/></label>}</td>
          </tr>;
        })}</tbody></table></div>
      <div className="course-actions"><button type="button" className="primary" disabled={locked||!total} onClick={()=>void commit()}>确认导入 {total} 条</button>
        <button type="button" className="secondary" disabled={locked} onClick={()=>{setPreview(undefined);setSelections({});}}>取消预览</button></div>
    </>}
  </section>;
}

export function CourseHoursPanel({api,students,date,studentId,onEditing,onSaved}:{api:WorkspaceApi;students:Student[];date:string;studentId?:string;
  onEditing:(active:boolean)=>void;onSaved:()=>void}){
  const [periods,setPeriods]=useState<CoursePeriod[]>([{label:"按日",from:date,to:date}]),[idFilter,setIdFilter]=useState(studentId??"");
  const [summary,setSummary]=useState<HourSummary>(),[shown,setShown]=useState(false),[reload,setReload]=useState(0);
  const [readError,setReadError]=useState("");
  const operation=useOperation();
  const query=useMemo(()=>({periods,...(idFilter?{studentId:idFilter}:{})}),[periods,idFilter]);
  useEffect(()=>{
    let current=true;
    setSummary(undefined);setReadError("");
    if(!periods.some(p=>!p.from||!p.to||!p.label.trim()))void api.courseHours(query).then(r=>{
      if(current){if(r.ok)setSummary(r.value);else setReadError(r.message);}
    }).catch(()=>{if(current)setReadError("无法读取课包统计。");});
    return()=>{current=false;};
  },[api,query,periods,reload]);
  function change(index:number,patch:Partial<CoursePeriod>){
    setPeriods(prev=>prev.map((p,i)=>i===index?{...p,...patch}:p));
  }
  function setMonth(){
    const first=date.slice(0,7)+"-01",next=shiftDate(first,32).slice(0,7)+"-01";
    setPeriods([{label:"按月",from:first,to:shiftDate(next,-1)}]);
  }
  return <>
    <section className="course-section group-work" data-profile-switch-draft={operation.busy||operation.unknown?"":undefined}>
      <header className="course-head"><h2>课包课时统计</h2><div className="course-actions">
        <button type="button" className="secondary" onClick={()=>setPeriods([{label:"按日",from:date,to:date}])}>按日</button>
        <button type="button" className="secondary" onClick={setMonth}>按月</button>
        <button type="button" className="secondary" onClick={()=>setPeriods([{label:"机构周",from:"",to:""}])}>按机构周</button>
        <button type="button" className="secondary" disabled={periods.length>=6} onClick={()=>setPeriods(p=>[...p,{label:"",from:"",to:""}])}>增加机构周</button>
      </div></header>
      <label>学生<select value={idFilter} onChange={e=>setIdFilter(e.target.value)}><option value="">全部课包学生</option><StudentOptions students={students}/></select></label>
      <div className="course-periods">{periods.map((period,index)=><div className="course-actions" key={index}>
        <label>周期名称<input value={period.label} maxLength={30} onChange={e=>change(index,{label:e.target.value})}/></label>
        <label>开始日<input type="date" value={period.from} onChange={e=>change(index,{from:e.target.value})}/></label>
        <label>结束日<input type="date" value={period.to} onChange={e=>change(index,{to:e.target.value})}/></label>
        {periods.length>1&&<button type="button" className="secondary" onClick={()=>setPeriods(prev=>prev.filter((_,i)=>i!==index))}>移除</button>}
      </div>)}</div>
      {readError&&<p role="alert">{readError}</p>}
      <Feedback operation={operation}/>
      {summary&&<><div className="course-table"><table>
        <thead>
          <tr><th rowSpan={2}>学生</th><th rowSpan={2}>年级</th>{summary.periods.map((p,i)=><th key={i} colSpan={5}>{p.label}<small>{p.from} 至 {p.to}</small></th>)}<th rowSpan={2}>当前剩余</th></tr>
          <tr>{summary.periods.flatMap((_,i)=>["在校","实际学习","确认课消","待核对建议","待复核原课消"].map(label=><th key={i+label} className="course-num">{label}</th>))}</tr>
        </thead>
        <tbody>{summary.rows.map(row=><tr key={row.studentId}><th scope="row">{row.alias}</th><td>{row.grade}</td>
          {row.values.map((v,i)=><CourseCells key={i} totals={v}/>)}<td className="course-num">{hoursDisplay(row.remainingMs)}</td></tr>)}</tbody>
        <tfoot><tr><th colSpan={2}>合计</th>{summary.totals.map((v,i)=><CourseCells key={i} totals={v}/>)}<td>—</td></tr></tfoot>
      </table>{!summary.rows.length&&<p className="muted">该范围暂无课包学生。</p>}</div>
      <div className="course-actions">{(["copy","xlsx"] as const).map(mode=><button key={mode} type="button" className="secondary"
        disabled={operation.busy||operation.unknown} onClick={()=>operation.run(()=>api.courseHoursOutput(query,mode),path=>
          operation.message(mode==="copy"?"已复制课时统计。":path?"已输出到 "+path:""))}>{mode==="copy"?"复制统计":"输出 Excel"}</button>)}</div></>}
    </section>
    <button type="button" className="secondary" aria-expanded={shown} disabled={shown} onClick={()=>setShown(true)}>导入收费表</button>
    {shown&&<WorkbookImport api={api} students={students} onEditing={onEditing} onSaved={()=>{setReload(n=>n+1);onSaved();}}/>}
  </>;
}
function CourseCells({totals:v}:{totals:HourSummary["totals"][number]}){
  return <><td className="course-num">{hoursDisplay(v.onsiteMs)}</td><td className="course-num">{hoursDisplay(v.studySeconds===null?null:v.studySeconds*1000)}</td>
    <td className="course-num">{hoursDisplay(v.confirmedMs)}</td><td className="course-num">{hoursDisplay(v.pendingMs)}{v.incomplete>0&&<small>{v.incomplete} 项其他待处理</small>}</td>
    <td className="course-num">{v.reviewCount>0?<>{hoursDisplay(v.reviewMs)}<small>{v.reviewCount} 笔，已含在确认课消中</small></>:"—"}</td></>;
}
