import {useEffect,useRef,useState} from "react";
import type {WorkspaceApi} from "./contracts";
import {personalHours,personalShiftLabels,personalWeekdays,punchLabels,
  type PersonalChange,type PersonalDay,type PersonalPunchSlot,type PersonalShift} from "./personal-work-model";
import {shanghaiParts} from "./schedule-calendar";
import "./personal-work.css";

const shifts=Object.entries(personalShiftLabels) as [PersonalShift,string][];
const time=(stamp:number)=>shanghaiParts(stamp).time;
const when=(stamp:number)=>{const value=shanghaiParts(stamp);return value.date+" "+value.time;};
type Edit={kind:"week";shifts:PersonalShift[];weekendPunches:boolean}
  | {kind:"override";shift:PersonalShift|null}
  | {kind:"backfill";slot:PersonalPunchSlot;actualTime:string};

export function PersonalWorkPanel({api,date,visible,onActivity}:{api:WorkspaceApi;date:string;visible:boolean;
  onActivity:(state:{dirty:boolean;busy:boolean})=>void}){
  const [day,setDay]=useState<PersonalDay>(),[reload,setReload]=useState(0);
  const [edit,setEdit]=useState<Edit>(),[pending,setPending]=useState<PersonalChange>();
  const [notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.now);
  const saving=useRef(false);
  const current=day?.date===date?day:undefined;
  const today=shanghaiParts(now).date;
  const dirty=Boolean(edit||pending);
  useEffect(()=>{onActivity({dirty,busy:busy||Boolean(pending)});},[onActivity,dirty,busy,pending]);
  useEffect(()=>{
    if(!dirty)return;
    const guard=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=false;};
    window.addEventListener("beforeunload",guard);
    return()=>window.removeEventListener("beforeunload",guard);
  },[dirty]);
  useEffect(()=>{
    if(!visible)return;
    setNow(Date.now());
    const timer=window.setInterval(()=>setNow(Date.now()),10_000);
    return()=>window.clearInterval(timer);
  },[visible]);
  useEffect(()=>{
    if(!visible)return;
    let active=true;
    void api.personalDay(date).then(result=>{
      if(active){if(result.ok)setDay(result.value);else setNotice(result.message);}
    }).catch(()=>{if(active)setNotice("无法读取当天个人班次。");});
    return()=>{active=false;};
  },[api,date,reload,visible]);
  function request(input:PersonalChange){
    if(saving.current)return;
    saving.current=true;setBusy(true);setNotice("");
    void api.personalChange(input).then(result=>{
      if(!result.ok){
        setPending(result.code==="unknown"?input:undefined);
        setNotice(result.message);
        if(result.code==="conflict")setReload(value=>value+1);
        return;
      }
      setPending(undefined);setEdit(undefined);setNow(Date.now());setReload(value=>value+1);
      setNotice(input.kind==="week"?"每周默认班次已保存，从明天起生效。":
        input.kind==="override"?"该日班次已更新。":input.mode==="revoke"?"已撤销确认，原登记保留在历史。":"个人打卡已登记。");
    }).catch(()=>{setPending(input);setNotice("保存结果待核对，请重试同一请求。");})
      .finally(()=>{saving.current=false;setBusy(false);});
  }
  const locked=busy||Boolean(pending);
  function punch(slot:PersonalPunchSlot,mode:"now"|"backfill"|"revoke",actualTime?:string){
    request({kind:"punch",requestId:crypto.randomUUID(),expectedRevision:slot.history[0]?.revision??0,date,
      key:slot.key,plannedAt:slot.plannedAt,mode,...(actualTime?{actualTime}:{})});
  }
  const count=current?.slots.filter(slot=>slot.history[0]?.actualAt!=null).length??0;
  return <section className="personal-work" aria-label="个人班次与打卡" data-profile-switch-draft={dirty||busy?"":undefined}>
    <header className="personal-work-heading"><div>
      <h2>个人打卡</h2><p className="muted">{date} · {current?personalShiftLabels[current.shift]:"读取中…"}
        {current&&current.override.shift!==null&&" · 临时调班"}
        {current&&personalHours[current.shift].length>0&&" · "+personalHours[current.shift][0]+"—"+personalHours[current.shift][1]+"、"+
          personalHours[current.shift][2]+"—"+personalHours[current.shift][3]}</p>
    </div>{current&&<div className="personal-work-count" aria-label="每日打卡进度"><strong>{count} / {current.slots.length}</strong> 已确认</div>}</header>
    {notice&&<p role="status" className="notice">{notice}</p>}
    {pending&&<button type="button" disabled={busy} onClick={()=>request(pending)}>核对原班次或打卡请求</button>}
    {!current&&!busy&&<button type="button" className="secondary" onClick={()=>setReload(value=>value+1)}>重新读取班次</button>}
    {current&&<>
      {!current.slots.length&&<p className="muted">{current.shift==="rest"?"休息日，无计划打卡。":"该日未启用周末打卡计划。"}</p>}
      {current.slots.length>0&&<ul className="personal-punches">{current.slots.map(slot=>{
        const latest=slot.history[0],confirmed=latest?.actualAt!=null;
        const due=!confirmed&&slot.active&&now>=slot.plannedAt;
        const status=confirmed?"已确认":!slot.active?"保留历史":due?"已到点 · 待确认":"待到点";
        return <li key={slot.key} data-due={due||undefined}>
          <div><strong>{punchLabels[slot.key]}</strong><span className="personal-punch-state">{status}</span></div>
          <div className="muted">计划 {time(slot.plannedAt)}
            {confirmed&&" · 实际 "+time(latest.actualAt!)+(latest.mode==="backfill"?"（补记）":"")}
            {latest&&" · 登记 "+when(latest.registeredAt)}</div>
          <div className="schedule-buttons">
            {confirmed?<button type="button" className="secondary" disabled={locked||Boolean(edit)} onClick={()=>{
              if(window.confirm("撤销本次打卡确认？原登记保留在历史。"))punch(slot,"revoke");
            }}>撤销确认</button>:date<=today&&(slot.active||latest)&&<>
              {date===today&&slot.active&&<button type="button" className="secondary" disabled={locked||Boolean(edit)}
                onClick={()=>punch(slot,"now")}>确认当前时间</button>}
              <button type="button" className="secondary" disabled={locked||Boolean(edit)}
                onClick={()=>setEdit({kind:"backfill",slot,actualTime:""})}>补记</button>
            </>}
          </div>
          {Boolean(slot.history.length)&&<details><summary>登记历史</summary><ol>
            {slot.history.map(row=><li key={row.revision}>
              {row.mode==="revoke"?"撤销":row.mode==="backfill"?"补记":"确认"} · 计划 {time(row.plannedAt)}
              {row.actualAt!==null&&" · 实际 "+time(row.actualAt)} · 登记 {when(row.registeredAt)}
            </li>)}</ol></details>}
        </li>;
      })}</ul>}
      <div className="schedule-buttons personal-shift-actions">
        <button type="button" className="secondary" disabled={locked||Boolean(edit)}
          onClick={()=>setEdit({kind:"week",shifts:[...current.weekly.shifts],weekendPunches:current.weekly.weekendPunches})}>设置每周班次</button>
        <button type="button" className="secondary" disabled={date<today||locked||Boolean(edit)}
          onClick={()=>setEdit({kind:"override",shift:current.override.shift})}>该日临时调班</button>
      </div>
      {edit&&<form className="personal-shift-editor" onSubmit={event=>{
        event.preventDefault();
        if(edit.kind==="backfill"){if(edit.actualTime)punch(edit.slot,"backfill",edit.actualTime);return;}
        if(edit.kind==="week")request({...edit,requestId:crypto.randomUUID(),expectedRevision:current.weekly.revision});
        else request({...edit,date,requestId:crypto.randomUUID(),expectedRevision:current.override.revision});
      }}>
        <fieldset disabled={locked}>
          {edit.kind==="week"&&<>
            <legend>每周默认班次</legend>
            <p className="muted">保存后从明天生效。可用临时调班更改今天，已登记事项保留原计划。</p>
            <div className="personal-shift-grid">{personalWeekdays.map((label,index)=><label key={label}>{label}
              <select value={edit.shifts[index]} onChange={e=>setEdit({...edit,shifts:edit.shifts.map((shift,i)=>i===index?
                e.target.value as PersonalShift:shift)})}>{shifts.map(([value,name])=><option key={value} value={value}>{name}</option>)}</select>
            </label>)}</div>
            <label className="personal-work-check"><input type="checkbox" checked={edit.weekendPunches}
              onChange={e=>setEdit({...edit,weekendPunches:e.target.checked})}/>为周末按所选班次启用四次个人打卡</label>
          </>}
          {edit.kind==="override"&&<>
            <legend>{date} 临时班次</legend><label>当天班次<select value={edit.shift??""} onChange={e=>
              setEdit({...edit,shift:(e.target.value||null) as PersonalShift|null})}>
              <option value="">沿用每周默认班次</option>{shifts.map(([value,name])=><option key={value} value={value}>{name}</option>)}
            </select></label><p className="muted">仅更改该日个人安排，已登记的打卡保留原计划。</p>
          </>}
          {edit.kind==="backfill"&&<>
            <legend>补记{punchLabels[edit.slot.key]}</legend><label>实际打卡时刻（上海时间）<input required type="time"
              value={edit.actualTime} onChange={e=>setEdit({...edit,actualTime:e.target.value})}/></label>
          </>}
          <div className="schedule-buttons"><button type="submit">{edit.kind==="backfill"?"保存补记":"保存班次"}</button>
            <button type="button" className="secondary" onClick={()=>setEdit(undefined)}>取消个人编辑</button></div>
        </fieldset>
      </form>}
    </>}
  </section>;
}
