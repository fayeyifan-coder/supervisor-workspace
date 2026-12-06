import {useEffect,useMemo,useRef,useState} from "react";
import type {Student,WorkspaceApi} from "./contracts";
import type {GroupCommand,GroupFacts,GroupRoster,GroupSlot,GroupStatus,GroupView,GroupVisit} from "./group-attendance";
import type {GroupPending} from "./group-attendance-journal";
import {attendanceHalfDays,isExpectedVisit,mondayOf,shanghaiMinute,shanghaiParts,shiftDate,studyHours,weekday} from "./schedule-calendar";
import {BillingToday,CourseHoursPanel} from "./CourseHoursPanel";
import {AttendanceBackfillPanel} from "./AttendanceBackfillPanel";
import {UnifiedPlanningPanel} from "./UnifiedPlanningPanel";
import {plannedCell,type PlanningWeek} from "./weekly-planning";
import {feeLabels,type FeeDay,type FeeType} from "./course-hours-model";
import "./group-attendance.css";

const groupNames={tue:"周二",wed:"周三",thu:"周四",fri:"周五","sat-am":"周六上午","sat-pm":"周六下午","sun-am":"周日上午","sun-pm":"周日下午"};
const groups=Object.keys(groupNames) as (keyof GroupRoster)[];
const statusNames:Record<GroupStatus,string>={pending:"待确认",attended:"已到课",leave:"请假",absent:"缺勤"};
const slots:Record<GroupSlot,string>={day:"全天",am:"上午",pm:"下午"};
const today=()=>shanghaiParts(Date.now()).date;
const weekend=(date:string)=>weekday(date)===0||weekday(date)===6;
const defaultSlot=(date:string):GroupSlot=>weekend(date)?"am":"day";
const requestId=()=>crypto.randomUUID();
function seconds(raw:string):number|null{
  if(!/^\d+(?:\.\d{1,2})?$/.test(raw.trim()))return null;
  const value=Number(raw);
  return value>=0&&value<=24?Math.round(value*3600):null;
}
function timeLabel(time:number|null){return time===null?"未登记":shanghaiParts(time).time;}

interface Props {api:WorkspaceApi;students:Student[];visible:boolean;studentFilter?:string;feeEnabled?:boolean;onPrecision:()=>void;onSaved:()=>void;
  onStudent?:(id:string,trigger:HTMLButtonElement)=>void}
export function GroupAttendancePanel({api,students,visible,studentFilter,feeEnabled,onPrecision,onSaved,onStudent}:Props){
  const [date,setDate]=useState(today),[slot,setSlot]=useState<GroupSlot>(()=>defaultSlot(today()));
  const [mode,setMode]=useState<"register"|"backfill"|"planning"|"roster"|"stats"|"course">("register"),[state,setState]=useState<GroupView>();
  const [planned,setPlanned]=useState<PlanningWeek>();
  const [currentDate,setCurrentDate]=useState(today);
  const [feeDay,setFeeDay]=useState<{date:string;data:FeeDay}>(),[feeEditing,setFeeEditing]=useState(false);
  const [feeFilter,setFeeFilter]=useState<FeeType|"">("");
  const [reload,setReload]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [selected,setSelected]=useState<string[]>([]),[batchHours,setBatchHours]=useState("");
  const [retry,setRetry]=useState<GroupCommand[]>([]);
  const submitting=useRef(false);
  const [journal,setJournal]=useState<GroupPending>({kind:"empty"});
  const [target,setTarget]=useState("");
  const [transferDate,setTransferDate]=useState(""),[transferSlot,setTransferSlot]=useState<GroupSlot>("day");
  const [group,setGroup]=useState<keyof GroupRoster>("tue"),[editRoster,setEditRoster]=useState<GroupRoster>();
  const [effective,setEffective]=useState("");
  const [range,setRange]=useState<"day"|"week"|"month"|"custom">("week");
  const [from,setFrom]=useState(""),[to,setTo]=useState(""),[filter,setFilter]=useState("");
  const [facts,setFacts]=useState<GroupFacts>();
  const navigationLocked=busy||feeEditing||retry.length>0;
  const monday=mondayOf(date);
  const active=students.filter(s=>(s.lifecycleStatus??"active")==="active");
  const names=useMemo(()=>new Map(students.map(s=>[s.id,s.alias])),[students]);
  function chooseDate(value:string){
    if(!value||navigationLocked)return;
    setDate(value);setSlot(defaultSlot(value));setSelected([]);setTarget("");setNotice("");
  }
  useEffect(()=>{
    if(!visible)return;
    const tick=()=>{const next=today();if(next!==currentDate&&!busy&&!feeEditing&&!retry.length){
      if(date===currentDate)chooseDate(next);setCurrentDate(next);
    }};
    tick();const timer=window.setInterval(tick,10_000);return()=>window.clearInterval(timer);
  },[visible,currentDate,date,busy,feeEditing,retry.length]);
  useEffect(()=>{
    if(studentFilter&&!navigationLocked){setFilter(studentFilter);setMode("stats");}
  },[studentFilter]);
  useEffect(()=>{
    if(!visible)return;
    let current=true;
    void api.groupedAttendance(monday).then(r=>{
      if(current){if(r.ok)setState(r.value);else setNotice(r.message);}
    }).catch(()=>{if(current)setNotice("无法读取当周到课安排。");});
    return()=>{current=false;};
  },[api,monday,visible,reload,students]);
  useEffect(()=>{
    if(!visible||!feeEnabled||mode!=="register"&&mode!=="backfill")return;
    let live=true;
    void api.planningWeek(monday).then(result=>{if(live&&result.ok)setPlanned(result.value);}).catch(()=>{});
    return()=>{live=false;};
  },[api,visible,feeEnabled,mode,monday,reload,students]);
  useEffect(()=>{
    if(!visible)return;
    let current=true;
    void api.groupedAttendancePending().then(r=>{
      if(!current||!r.ok)return;
      setJournal(r.value);
      if(r.value.kind==="pending")setRetry(r.value.commands);
    }).catch(()=>{});
    return()=>{current=false;};
  },[api,visible,reload]);
  useEffect(()=>{
    if(!visible||!feeEnabled||mode!=="register"&&mode!=="backfill")return;
    let current=true;
    setFeeDay(undefined);
    void api.feeDay(date).then(r=>{
      if(current){if(r.ok)setFeeDay({date,data:r.value});else setNotice(r.message);}
    }).catch(()=>{if(current)setNotice("无法读取课包考勤。");});
    return()=>{current=false;};
  },[api,visible,mode,feeEnabled,date,slot,reload]);
  const monthStart=date.slice(0,7)+"-01";
  const monthEnd=shiftDate(shiftDate(monthStart,32).slice(0,7)+"-01",-1);
  const first=range==="day"?date:range==="month"?monthStart:range==="custom"?from:monday;
  const last=range==="day"?date:range==="month"?monthEnd:range==="custom"?to:shiftDate(monday,6);
  useEffect(()=>{
    if(!visible||mode!=="stats"||!first||!last)return;
    let current=true;
    setFacts(undefined);
    void api.groupedAttendanceStats(first,last,filter||undefined).then(r=>{
      if(current){if(r.ok)setFacts(r.value);else setNotice(r.message);}
    }).catch(()=>{if(current)setNotice("无法读取到课统计。");});
    return()=>{current=false;};
  },[api,visible,mode,first,last,filter,reload]);
  const weekData=state?.week===monday?state:undefined;
  const fees=feeDay?.date===date?feeDay.data:undefined;
  const rows=weekData?.visits.filter(v=>v.date===date&&v.slot===slot&&v.planState!=="withdrawn"&&
      (!feeEnabled||!feeFilter||(fees?.types[v.studentId]??"unknown")===feeFilter))
    .sort((a,b)=>(names.get(a.studentId)??"").localeCompare(names.get(b.studentId)??"","zh-CN",{numeric:true}))??[];
  const chosen=rows.filter(v=>selected.includes(v.id));
  const visitForEdit=rows.find(v=>v.id===target);
  const conflicts=weekData?.conflicts.filter(v=>v.date===date&&v.slot===slot)??[];
  const withdrawn=weekData?.visits.filter(v=>v.date===date&&v.slot===slot&&v.id in weekData.restoreTargets)??[];
  function select(key:string,value:boolean){setSelected(old=>value?[...new Set([...old,key])]:old.filter(x=>x!==key));}
  async function submit(commands:GroupCommand[],after?:()=>void){
    if(busy||submitting.current||!commands.length)return;
    submitting.current=true;setBusy(true);
    setRetry([]);
    let offset=0;
    try{
      let done=0,issues:string[]=[];
      const unresolved:GroupCommand[]=[];
      for(;offset<commands.length;offset+=100){
        const chunk=commands.slice(offset,offset+100),r=await api.changeGroupedAttendance(chunk);
        if(!r.ok){issues.push(r.message);unresolved.push(...commands.slice(offset));break;}
        for(const [i,item] of r.value.entries()){
          if(item.ok)done++;
          else{
            issues.push(item.message);
            if(item.code==="unknown"||item.code==="busy"||item.code==="recovery")unresolved.push(chunk[i]);
          }
        }
        if(r.value.length<chunk.length){unresolved.push(...commands.slice(offset+r.value.length));break;}
      }
      setRetry(unresolved);
      setNotice(issues.length?"已保存 "+done+" 项，"+(commands.length-done)+" 项待处理。"+[...new Set(issues)].join(" "):"已保存 "+done+" 项。");
      if(done===commands.length)after?.();
    }catch{setRetry(commands.slice(offset));setNotice("保存结果待核对。可用原请求重试。");}
    finally{submitting.current=false;setBusy(false);setFeeDay(undefined);setReload(n=>n+1);onSaved();}
  }
  function command(v:GroupVisit,fields:Partial<Pick<Extract<GroupCommand,{kind:"visit"}>,"status"|"studySeconds"|"note"|"checkInAt"|"checkOutAt">>):GroupCommand{
    return {kind:"visit",requestId:requestId(),studentId:v.studentId,date:v.date,slot:v.slot,expectedRevision:v.revision,...fields};
  }
  function changeStatus(v:GroupVisit,status:GroupStatus){
    if(v.status==="attended"&&status!=="attended"&&!window.confirm("更正后，该次时长将退出实际统计。原记录仍可核对。确定更正？"))return;
    void submit([command(v,{status})]);
  }
  function batch(action:"attend"|"hours"|"both", raw=batchHours){
    if(!chosen.length)return;
    const value=action==="attend"?undefined:seconds(raw);
    if(value===null){setNotice("请输入 0 至 24 小时的小数（最多两位）。");return;}
    if(action==="hours"&&chosen.some(v=>v.status!=="attended")){
      setNotice("选中的名单含未确认到课。请先确认到课，或选择「确认并填时长」。");return;
    }
    if((value!==undefined&&chosen.some(v=>v.studySeconds!==null)||
        action!=="hours"&&chosen.some(v=>v.status==="leave"||v.status==="absent"))&&
      !window.confirm("所选学生已有时长或请假、缺勤状态。确定批量更新？"))return;
    void submit(chosen.map(v=>command(v,{...(action!=="hours"?{status:"attended" as const}:{}),...(value===undefined?{}:{studySeconds:value})})),
      ()=>setSelected([]));
  }
  function openRoster(){
    if(!weekData)return;
    setEditRoster(weekData.roster);
    setEffective(weekData.templateWeek>monday?weekData.templateWeek:weekData.enabled?shiftDate(monday,7):monday);
    setMode("roster");
  }
  function patchRoster(ids:string[],include:boolean){
    setEditRoster(old=>old?{...old,[group]:include?[...new Set([...old[group],...ids])]:old[group].filter(x=>!ids.includes(x))}:old);
  }
  function openStats(id?:string){
    setFilter(id??"");setMode("stats");setNotice("");
  }
  async function recoverJournal(action:"archive-unpublished"|"verify-original"){
    setBusy(true);
    try{
      const r=await api.recoverGroupedAttendance(action);
      setNotice(r.ok?"已完成本机核验，请查看请求状态。":r.message);
    }catch{setNotice("恢复操作尚未完成，原证据保留。");}
    finally{setBusy(false);setReload(n=>n+1);}
  }
  return <section className="schedule-page group-attendance" aria-label="日期到课"
      data-profile-switch-draft={busy||feeEditing||retry.length||mode==="roster"&&JSON.stringify(editRoster)!==JSON.stringify(weekData?.roster)?"":undefined}>
    <header className="group-attendance-head">
      <div><h1>今日到课</h1><p className="muted">{date} · {weekend(date)?slots[slot]:"按日登记"}</p></div>
      <div className="schedule-buttons">
        <button type="button" className="secondary" aria-pressed={mode==="register"} disabled={navigationLocked} onClick={()=>{
          if(!weekend(date)||slot==="day")setSlot(defaultSlot(date));
          setMode("register");
        }}>到课登记</button>
        {feeEnabled&&<button type="button" className="secondary" aria-pressed={mode==="backfill"} disabled={navigationLocked}
          onClick={()=>setMode("backfill")}>集中补录</button>}
        {feeEnabled&&<button type="button" className="secondary" aria-pressed={mode==="planning"} disabled={navigationLocked}
          onClick={()=>setMode("planning")}>统一排课</button>}
        <button type="button" className="secondary" aria-pressed={mode==="roster"} disabled={navigationLocked||!weekData} onClick={openRoster}>固定名单</button>
        <button type="button" className="secondary" aria-pressed={mode==="stats"} disabled={navigationLocked} onClick={()=>openStats()}>时长统计</button>
        {feeEnabled&&<button type="button" className="secondary" aria-pressed={mode==="course"} disabled={navigationLocked} onClick={()=>setMode("course")}>课包课时</button>}
        <button type="button" className="secondary" disabled={navigationLocked} onClick={onPrecision}>精确签到</button>
      </div>
    </header>
    <div className="group-filter">
      <button type="button" className="secondary" disabled={navigationLocked||mode==="roster"} onClick={()=>chooseDate(shiftDate(date,-7))}>上一周</button>
      <label>机构日期<input type="date" value={date} disabled={navigationLocked||mode==="roster"} onChange={e=>chooseDate(e.target.value)}/></label>
      <button type="button" className="secondary" disabled={navigationLocked||mode==="roster"} onClick={()=>chooseDate(today())}>今天</button>
      <button type="button" className="secondary" disabled={navigationLocked||mode==="roster"} onClick={()=>chooseDate(shiftDate(date,7))}>下一周</button>
      {feeEnabled&&mode==="register"&&<label>收费类型<select value={feeFilter} disabled={navigationLocked}
        onChange={e=>{setFeeFilter(e.target.value as FeeType|"");setSelected([]);}}>
        <option value="">全部收费类型</option>{Object.entries(feeLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>}
      {(weekend(date)&&mode==="register"||mode==="backfill")&&<div className="schedule-buttons" aria-label="半日分组">
        {(mode==="backfill"?["am","pm","day"] as const:["am","pm"] as const).map(value=><button key={value} type="button" className="secondary" aria-pressed={slot===value} disabled={navigationLocked}
          onClick={()=>{if(navigationLocked||value===slot)return;setSlot(value);setSelected([]);setTarget("");}}>{slots[value]}</button>)}
      </div>}
    </div>
    {notice&&<p className="notice" role="status">{notice}</p>}
    {(mode==="register"||mode==="backfill")&&planned?.week===monday&&<details className="group-work">
      <summary>预计名单与精确排课</summary>
      {active.flatMap(student=>{
        const cell=plannedCell(planned,student.id,date);
        const relevant=slot==="day"||cell.groups.some(row=>row.slot===slot||row.slot==="day")||
          cell.timed.some(row=>attendanceHalfDays(date,"day",row.startAt,row.endAt).includes(slot));
        return cell.label&&relevant?[<p key={student.id}>{student.alias} · {cell.label}</p>]:[];
      })}
    </details>}
    {feeEditing&&mode==="register"&&<p className="muted">请先保存或取消当前编辑，或核对未决请求，再切换日期或场次。</p>}
    {feeEnabled&&mode==="register"&&<BillingToday key={date+"/"+slot} api={api} students={students} date={date} slot={slot} data={fees}
      groups={(planned?.week===monday?planned.groups:weekData?.visits??[])
        .filter(v=>v.date===date&&v.slot===slot&&v.planState!=="withdrawn")}
      preciseExpected={new Set((planned?.week===monday?[...planned.plans.filter(isExpectedVisit),...planned.projected]:[])
        .filter(row=>shanghaiParts(row.startAt).date===date&&(slot==="day"||attendanceHalfDays(date,"day",row.startAt,row.endAt).includes(slot)))
        .map(row=>row.studentId))} onPrecision={onPrecision} feeFilter={feeFilter}
      disabled={busy||!weekData||!fees} onSaved={()=>{setFeeDay(undefined);setReload(n=>n+1);onSaved();}} onEditing={setFeeEditing}
      onPresent={(entries,studySeconds)=>void submit(entries.map(({id,visit})=>visit&&visit.revision>0?command(visit,{status:"attended",studySeconds}):
        {kind:"visit",requestId:requestId(),studentId:id,date,slot,expectedRevision:0,status:"attended",studySeconds,add:true,
          ...(visit?{expectedTemplateRevision:planned?.templateRevision}:{})}))}/> }
    {feeEnabled&&mode==="backfill"&&<AttendanceBackfillPanel key={date+"/"+slot} api={api} students={students}
      date={date} slot={slot} week={weekData} planning={planned?.week===monday?planned:undefined} data={fees} disabled={busy||retry.length>0||journal.kind!=="empty"}
      onEditing={setFeeEditing} onSaved={()=>{setReload(n=>n+1);onSaved();}}/>}
    {mode==="planning"&&<UnifiedPlanningPanel key={monday} api={api} week={monday} students={students}
      onEditing={setFeeEditing} onSaved={()=>{setReload(n=>n+1);onSaved();}}/>}
    {feeEnabled&&mode==="course"&&<CourseHoursPanel key={date} api={api} students={students} date={date} studentId={studentFilter} onEditing={setFeeEditing} onSaved={onSaved}/>}
    {journal.kind==="pending"&&journal.receipts&&<p className="notice pending" role="status">
      已提交 {journal.receipts.filter(s=>s==="committed").length} 项 · 未提交 {journal.receipts.filter(s=>s==="uncommitted").length} 项 · 无法确认 {journal.receipts.filter(s=>s==="unknown").length} 项
    </p>}
    {journal.kind==="unpublished"&&<p className="notice pending">发现未发布的请求草稿。
      <button type="button" className="secondary" disabled={busy} onClick={()=>void recoverJournal("archive-unpublished")}>保全未发布草稿</button></p>}
    {journal.kind==="damaged"&&<p className="notice pending">原请求不完整，保存结果无法确认。现有档案保留。
      {journal.canVerifyOriginal&&<button type="button" className="secondary" disabled={busy} onClick={()=>void recoverJournal("verify-original")}>核验原请求文件</button>}</p>}
    {retry.length>0&&<div className="schedule-buttons"><button type="button" className="secondary" disabled={busy} onClick={()=>void submit(retry)}>重试待核对请求</button></div>}
    {mode==="roster"&&editRoster&&weekData&&<section className="group-work" aria-label="固定名单">
      <div className="schedule-buttons">{groups.map(key=><button key={key} type="button" className="secondary" disabled={busy} aria-pressed={group===key} onClick={()=>setGroup(key)}>{groupNames[key]} · {editRoster[key].length}</button>)}</div>
      <div className="group-actions">
        <label>生效周一<input type="date" value={effective} onChange={e=>setEffective(e.target.value)} disabled={busy}/></label>
        <button type="button" className="secondary" disabled={busy||!active.length} onClick={()=>patchRoster(active.map(s=>s.id),true)}>添加全部正常跟进学生</button>
        <button type="button" className="secondary" disabled={busy||!editRoster[group].length} onClick={()=>patchRoster(editRoster[group],false)}>清空该组</button>
        <button type="button" className="primary" disabled={busy||!effective} onClick={()=>void submit([{
          kind:"template",requestId:requestId(),effectiveWeek:effective,expectedRevision:weekData.templateRevision,roster:editRoster
        }],()=>setMode("register"))}>保存固定名单</button>
      </div>
      <div className="group-roster-grid">{students.filter(s=>active.includes(s)||editRoster[group].includes(s.id)).map(student=><label key={student.id}>
        <input type="checkbox" checked={editRoster[group].includes(student.id)} disabled={busy} onChange={e=>patchRoster([student.id],e.target.checked)}/>
        {student.alias}{!active.includes(student)&&"（暂停或归档）"}</label>)}</div>
    </section>}
    {mode==="register"&&weekData&&<details className="group-work" open={!feeEnabled}><summary>分组安排与学习时长</summary>
      {!weekData.enabled&&<p><button type="button" className="primary" disabled={busy}
        onClick={()=>void submit([{kind:"enable",week:monday,requestId:requestId()}])}>启用本周安排</button> <span className="muted">按适用的固定名单建立本周安排。</span></p>}
      <div className="group-actions">
        <label>补入学生<select id="group-add-student" defaultValue="" disabled={busy} onChange={e=>{
          const key=e.target.value;
          if(key)void submit([{kind:"visit",studentId:key,date,slot,expectedRevision:0,add:true,requestId:requestId()}],()=>{});
          e.target.value="";
        }}><option value="">选择临时到课学生</option>{active.filter(s=>!rows.some(v=>v.studentId===s.id)).map(s=><option key={s.id} value={s.id}>{s.alias}</option>)}</select></label>
        <button type="button" className="secondary" disabled={!rows.length||busy} onClick={()=>setSelected(chosen.length===rows.length?[]:rows.map(v=>v.id))}>{chosen.length===rows.length&&rows.length>0?"取消全选":"全选当前名单"}</button>
        <span>{chosen.length} 人选中</span>
        <button type="button" className="primary" disabled={busy||!chosen.length} onClick={()=>batch("attend")}>批量确认到课</button>
      </div>
      <div className="group-actions">
        <span>统一时长</span>
        <div className="schedule-buttons">{[1,2,3,4].map(h=><button key={h} type="button" className="secondary"
          aria-pressed={batchHours===String(h)} disabled={busy} onClick={()=>setBatchHours(String(h))}>{h} 小时</button>)}</div>
        <label>自定义小时<input className="group-hours" type="number" min="0" max="24" step="0.01" disabled={busy} value={batchHours} onChange={e=>setBatchHours(e.target.value)}/></label>
        <button type="button" className="secondary" disabled={busy||!chosen.length||seconds(batchHours)===null} onClick={()=>batch("hours")}>填写选中时长</button>
        <button type="button" className="secondary" disabled={busy||!chosen.length||seconds(batchHours)===null} onClick={()=>batch("both")}>确认并填时长</button>
      </div>
      <div className="group-table"><table>
        <thead><tr><th scope="col">选择</th><th scope="col">学生</th><th scope="col">到课状态</th><th scope="col">实际学习时长</th><th scope="col">操作</th></tr></thead>
        <tbody>{rows.length?rows.map(v=><tr key={v.id}>
          <td><input type="checkbox" aria-label={"选择 "+names.get(v.studentId)} checked={selected.includes(v.id)} disabled={busy} onChange={e=>select(v.id,e.target.checked)}/></td>
          <td><button type="button" className="secondary group-name" disabled={busy||!onStudent} onClick={e=>onStudent?.(v.studentId,e.currentTarget)}>{names.get(v.studentId)??"学生待核对"}</button></td>
          <td><select aria-label={"到课状态 "+names.get(v.studentId)} value={v.status} disabled={busy} onChange={e=>changeStatus(v,e.target.value as GroupStatus)}>
            {Object.entries(statusNames).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></td>
          <td>{v.status==="attended"&&v.studySeconds===null?<span className="group-missing">待补录</span>:studyHours(v.studySeconds)}
            {v.status==="attended"&&<div className="schedule-buttons group-row-quick">{[1,2,3,4].map(h=><button key={h} type="button" className="secondary" disabled={busy}
              aria-label={names.get(v.studentId)+" "+h+" 小时"} onClick={()=>void submit([command(v,{studySeconds:h*3600})])}>{h} 小时</button>)}</div>}</td>
          <td><button type="button" className="secondary" disabled={busy} aria-expanded={target===v.id} onClick={()=>{
            setTarget(target===v.id?"":v.id);setTransferDate(shiftDate(v.date,1));setTransferSlot(defaultSlot(shiftDate(v.date,1)));
          }}>详情与调课</button></td>
        </tr>):<tr><td colSpan={5}>{weekday(date)===1?"周一默认休息。":"本组暂无安排。"}</td></tr>}</tbody>
      </table></div>
      {withdrawn.length>0&&<details className="group-details"><summary>已撤回安排（{withdrawn.length}）</summary>
        {withdrawn.map(v=>{
          const moved=weekData.restoreTargets[v.id];
          return <div key={v.id} className="group-actions"><strong>{names.get(v.studentId)??"学生待核对"}</strong>
            <button type="button" className="secondary" disabled={busy} onClick={()=>{
              if(window.confirm("重新启用原安排，保留其他安排。确定保存？"))
                void submit([{kind:"reopen",requestId:requestId(),visitId:v.id,expectedRevision:v.revision}]);
            }}>重新启用原安排</button>
            {moved&&<button type="button" className="secondary" disabled={busy} onClick={()=>{
              if(window.confirm("恢复原安排，并撤回 "+moved.date+" "+slots[moved.slot]+" 的调课安排。确定保存？"))
                void submit([{kind:"reopen",requestId:requestId(),visitId:v.id,expectedRevision:v.revision,undoTarget:{id:moved.id,revision:moved.revision}}]);
            }}>撤销本次调课</button>}
          </div>;
        })}
      </details>}
      {visitForEdit&&<div className="group-details">
        <GroupVisitEditor key={visitForEdit.id+"/"+visitForEdit.revision} visit={visitForEdit} busy={busy}
          save={fields=>void submit([command(visitForEdit,fields)])}/>
        <div className="group-actions">
          <label>目标日期<input type="date" value={transferDate} disabled={busy} onChange={e=>{setTransferDate(e.target.value);if(e.target.value)setTransferSlot(defaultSlot(e.target.value));}}/></label>
          {weekend(transferDate)&&<label>新分组<select value={transferSlot} disabled={busy} onChange={e=>setTransferSlot(e.target.value as GroupSlot)}>
            <option value="am">上午</option><option value="pm">下午</option></select></label>}
          <button type="button" className="secondary" disabled={busy||!transferDate} onClick={()=>{
            const actual=visitForEdit.status==="attended";
            if(actual&&!window.confirm("更正后的统计使用新归属，原时刻和历史保留。确定更正？"))return;
            void submit([{kind:"transfer",requestId:requestId(),visitId:visitForEdit.id,expectedRevision:visitForEdit.revision,
              date:transferDate,slot:transferSlot,correctActual:actual}],()=>setTarget(""));
          }}>{visitForEdit.status==="attended"?"更正实际归属":visitForEdit.status==="leave"?"安排补课":"调课"}</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>openStats(visitForEdit.studentId)}>查看个人时长</button>
        </div>
      </div>}
      {conflicts.length>0&&<section aria-label="到课冲突核对" className="group-review">
        <h2>重叠核对</h2>
        {conflicts.map(item=><div className="group-actions" key={item.phase+item.preciseId+item.visitId}>
          <span><b>{item.phase==="actual"?"实际到课":"预计安排"}</b> · {names.get(item.studentId)} · 精确记录 {timeLabel(item.startAt)} 至 {timeLabel(item.endAt)} · {slots[item.slot]}</span>
          <span>{item.choice==="same"?"同一次":item.choice==="different"?"不同次":"待核对"}</span>
          {(["same","different"] as const).map(choice=><button key={choice} type="button" className="secondary" disabled={busy} aria-pressed={item.choice===choice}
            onClick={()=>void submit([{kind:"reconcile",requestId:requestId(),studentId:item.studentId,date:item.date,phase:item.phase,
              preciseId:item.preciseId,visitId:item.visitId,expectedPreciseRevision:item.preciseRevision,expectedVisitRevision:item.visitRevision,choice}])}>{choice==="same"?"确认同一次":"确认不同次"}</button>)}
        </div>)}
      </section>}
    </details>}
    {mode==="stats"&&<section className="group-work" aria-label="学习时长统计">
      <div className="group-actions">
        <label>统计周期<select value={range} onChange={e=>setRange(e.target.value as typeof range)}>
          <option value="day">当日</option><option value="week">机构周</option><option value="month">自然月</option><option value="custom">自定义</option></select></label>
        <label>学生<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">全体学生</option>
          {students.map(s=><option key={s.id} value={s.id}>{s.alias}</option>)}</select></label>
        {range==="custom"&&<><label>开始日期<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
          <label>结束日期<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></>}
      </div>
      {facts?<><p className="muted">{first} 至 {last}</p><dl className="group-totals">
        <div><dt>已确认到课</dt><dd>{facts.count} 次</dd></div><div><dt>到课学生</dt><dd>{facts.students} 人</dd></div>
        <div><dt>{filter?"到课天数":"到课人天"}</dt><dd>{facts.days}</dd></div>
        <div><dt>确认学习时长</dt><dd>{studyHours(facts.studySeconds)}</dd></div><div><dt>时长待补录</dt><dd>{facts.missing} 次</dd></div>
        <div><dt>请假 / 缺勤</dt><dd>{facts.leave} / {facts.absent}</dd></div>
        <div><dt>带实际时间的到课</dt><dd>{facts.timedVisits??0} 次</dd></div>
        <div><dt>上午与下午到课人次</dt><dd>{facts.halfDayVisits??0} 次</dd></div>
        <div><dt>已知在校时长</dt><dd>{studyHours(facts.onsiteMs===null||facts.onsiteMs===undefined?null:facts.onsiteMs/1000)}</dd></div>
      </dl>
      {Boolean(facts.timedConflicts?.length||facts.statusConflicts?.length)&&<section className="group-review"><h2>考勤状态待核对</h2><ul>
        {facts.timedConflicts?.map(v=><li key={v.clockId+v.preciseId}>{v.date} · {names.get(v.studentId)} · 到离校与精确签到实际时段重叠
          <button type="button" className="secondary" onClick={()=>{chooseDate(v.date);setMode("register");}}>去核对</button></li>)}
        {facts.statusConflicts?.map(v=><li key={v.groupId}>{v.date} · {names.get(v.studentId)} · {slots[v.slot]} · 实际到课与{statusNames[v.status]}状态并存
          <button type="button" className="secondary" onClick={()=>{chooseDate(v.date);setSlot(v.slot);setMode("register");}}>去核对</button></li>)}
      </ul></section>}
      {facts.conflicts.length>0&&<section className="group-review"><h2>未核对的实际到课</h2><ul>
        {facts.conflicts.map(v=><li key={v.preciseId+v.visitId}>{v.date} · {names.get(v.studentId)} · {slots[v.slot]} · 分组时长 {studyHours(v.studySeconds)}
          {" "}<button type="button" className="secondary" onClick={()=>{chooseDate(v.date);setSlot(v.slot);setMode("register");}}>去核对</button></li>)}</ul></section>}
      <div className="group-table"><table><thead><tr><th>日期</th><th>学生</th><th>分组</th><th>实际学习时长</th></tr></thead>
        <tbody>{facts.visits.length?facts.visits.map(v=><tr key={v.id}><td>{v.date}</td><td>{names.get(v.studentId)}</td><td>{v.source==="precise"?"精确签到":slots[v.slot]}</td><td>{v.studySeconds===null?"待补录":studyHours(v.studySeconds)}</td></tr>)
          :<tr><td colSpan={4}>所选范围暂无已确认到课。</td></tr>}</tbody></table></div></>:<p className="muted">选择日期范围后查看统计。</p>}
    </section>}
  </section>;
}
function GroupVisitEditor({visit,busy,save}:{visit:GroupVisit;busy:boolean;save:(fields:{studySeconds?:number|null;note:string;checkInAt?:number|null;checkOutAt?:number|null})=>void}){
  const [hours,setHours]=useState(visit.studySeconds===null?"":String(visit.studySeconds/3600));
  const [inTime,setInTime]=useState(visit.checkInAt===null?"":shanghaiParts(visit.checkInAt).time);
  const [outTime,setOutTime]=useState(visit.checkOutAt===null?"":shanghaiParts(visit.checkOutAt).time);
  const [note,setNote]=useState(visit.note);
  const mutable=visit.status==="attended", parsed=hours?seconds(hours):null;
  return <div className="group-actions" data-profile-switch-draft={note!==visit.note||parsed!==visit.studySeconds||
      inTime!==(visit.checkInAt===null?"":shanghaiParts(visit.checkInAt).time)||outTime!==(visit.checkOutAt===null?"":shanghaiParts(visit.checkOutAt).time)?"":undefined}>
    {mutable&&<><label>实际学习小时<input className="group-hours" type="number" min="0" max="24" step="0.01" value={hours} onChange={e=>setHours(e.target.value)}/></label>
      <label>实际到达（选填）<input type="time" value={inTime} onChange={e=>setInTime(e.target.value)}/></label>
      <label>实际离开（选填）<input type="time" value={outTime} onChange={e=>setOutTime(e.target.value)}/></label></>}
    <label>备注（选填）<input value={note} maxLength={1000} onChange={e=>setNote(e.target.value)}/></label>
    <button type="button" className="primary" disabled={busy||Boolean(hours&&parsed===null)} onClick={()=>save({note,...(mutable?{
      studySeconds:parsed,checkInAt:inTime?shanghaiMinute(visit.date,inTime):null,checkOutAt:outTime?shanghaiMinute(visit.date,outTime):null}: {})})}>保存详情</button>
  </div>;
}

