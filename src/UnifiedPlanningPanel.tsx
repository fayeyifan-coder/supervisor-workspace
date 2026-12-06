import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import type {Result,Student,WorkspaceApi} from "./contracts";
import type {GroupCommand} from "./group-attendance";
import {feeLabels,type FeeType} from "./course-hours-model";
import {groupByGrade} from "./grade-groups";
import {shanghaiMinute,shanghaiParts,shiftDate,weekday} from "./schedule-calendar";
import {parsePlanningCell,plannedCell,planningDay,type PlanningChange,type PlanningWeek} from "./weekly-planning";
import "./weekly-planning.css";

const days=["周二","周三","周四","周五","周六","周日"];
const times=(week:string)=>days.map((_,i)=>shiftDate(week,i+1));
const key=(id:string,date:string)=>id+"/"+date;
const id=()=>crypto.randomUUID();
type Operation=()=>Promise<Result<unknown>>;
type Pending={jobs:Operation[];index:number;finish:()=>void};
export function UnifiedPlanningPanel({api,week,students,onEditing,onSaved}:{
  api:WorkspaceApi;week:string;students:Student[];onEditing:(active:boolean)=>void;onSaved:()=>void;
}){
  const [data,setData]=useState<PlanningWeek>(),[draft,setDraft]=useState<Record<string,string>>({});
  const [name,setName]=useState(""),[grade,setGrade]=useState(""),[fee,setFee]=useState<FeeType|"">(""),[student,setStudent]=useState("");
  const [date,setDate]=useState(""),[bulk,setBulk]=useState("上午"),[weeks,setWeeks]=useState(1),[message,setMessage]=useState("");
  const [reload,setReload]=useState(0),[busy,setBusy]=useState(false),[pending,setPending]=useState<Pending>();
  const inFlight=useRef(false);
  useLayoutEffect(()=>{onEditing(busy||!!pending||Object.keys(draft).length>0);return()=>onEditing(false);},[busy,pending,draft,onEditing]);
  useEffect(()=>{
    let live=true;
    void api.planningWeek(week).then(r=>{if(live){if(r.ok)setData(r.value);else setMessage(r.message);}})
      .catch(()=>{if(live)setMessage("无法读取预计排课。");});
    return()=>{live=false;};
  },[api,week,reload]);
  const active=useMemo(()=>groupByGrade(students.filter(row=>(row.lifecycleStatus??"active")==="active")),[students]);
  const shownGroups=active.filter(group=>!grade||group.key===grade).map(group=>({...group,
    students:group.students.filter(row=>(!student||row.id===student)&&row.alias.includes(name.trim())&&
      (!fee||(data?.types[row.id]??"unknown")===fee)),
  })).filter(group=>group.students.length);
  const shown=shownGroups.flatMap(group=>group.students);
  const dates=times(week),locked=busy||!!pending||!data;
  const today=shanghaiParts(Date.now()).date;
  const update=(student:string,date:string,value:string)=>setDraft(previous=>({...previous,[key(student,date)]:value}));
  function setCellJob(snapshot:PlanningWeek,where:string,studentId:string,value:string):Operation[]{
    if(where<=today)throw Error("只可调整未来日期。");
    const {groups,times}=parsePlanningCell(value,where,snapshot.hours);
    if(times.some(time=>!snapshot.hours[weekday(where)].some(period=>time.startAt>=shanghaiMinute(where,period.start)!&&
      time.endAt<=shanghaiMinute(where,period.end)!)))throw Error(where+" 的具体时段超出营业时段，请用原精确排课入口确认单次例外。");
    const current=plannedCell(snapshot,studentId,where);
    if(current.timed.some(row=>"source" in row&&row.source==="rule"))throw Error("该格含周期预计安排。请先生成周期单次安排后再调整。");
    const stored=snapshot.plans.filter(row=>row.studentId===studentId&&shanghaiParts(row.startAt).date===where&&
      row.status!=="cancelled"&&row.status!=="absent");
    const statusRows=snapshot.groups.filter(row=>row.studentId===studentId&&row.date===where);
    if(stored.some(row=>row.status==="attended")||statusRows.some(row=>row.status!=="pending"))throw Error("该日期已有实际状态，请从原考勤入口核对。");
    const result:Operation[]=[];
    const exact=times.filter(time=>!stored.some(p=>p.startAt===time.startAt&&p.endAt===time.endAt));
    const replaced=stored.filter(p=>!times.some(t=>t.startAt===p.startAt&&t.endAt===p.endAt));
    if(replaced.length===1&&exact.length===1){
      const prior=replaced.pop()!,time=exact.shift()!;
      const input:PlanningChange={kind:"save",input:{...time,id:prior.id,studentId,expectedRevision:prior.revision,
        kind:prior.kind,requestId:id(),changeReason:"调整每周预计排课"}};
      result.push(()=>api.planningChange(input));
    }
    for(const row of replaced){
      const input:PlanningChange={kind:"cancel",studentId,id:row.id,expectedRevision:row.revision,requestId:id(),reason:"调整每周预计排课"};
      result.push(()=>api.planningChange(input));
    }
    for(const slot of new Set([...groups,...current.groups.map(row=>row.slot)])){
      const prior=statusRows.find(row=>row.slot===slot),include=groups.includes(slot);
      if((prior?.planState==="expected")===include)continue;
      const input:GroupCommand={kind:"plan",studentId,date:where,slot,expectedRevision:prior?.revision??0,
        expectedTemplateRevision:snapshot.templateRevision,include,requestId:id(),note:"调整每周预计排课"};
      result.push(async()=>{const r=await api.changeGroupedAttendance([input]);return r.ok?r.value[0]:r;});
    }
    for(const row of exact){
      const input:PlanningChange={kind:"save",input:{...row,id:id(),studentId,expectedRevision:0,kind:"regular",requestId:id()}};
      result.push(()=>api.planningChange(input));
    }
    return result;
  }
  async function resume(work:Pending) {
    if(inFlight.current)return;
    inFlight.current=true;setBusy(true);
    try{
      for(;work.index<work.jobs.length;work.index++){
        let r:Result<unknown>;
        try{r=await work.jobs[work.index]();}catch{r={ok:false,code:"unknown",message:"回执待核对。"};}
        if(!r.ok){
          setMessage("已保存 "+work.index+" 项。"+r.message);
          if(r.code==="unknown"){setPending(work);return;}
          setPending(undefined);setReload(n=>n+1);onSaved();return;
        }
      }
      work.finish();setMessage("已保存 "+work.index+" 项预计安排。");
    }finally{inFlight.current=false;setBusy(false);}
  }
  async function save(){
    if(!data||inFlight.current||pending)return;
    inFlight.current=true;setBusy(true);setMessage("");
    const jobs:Operation[]=[];
    try{
      const inputs=Object.entries(draft);
      for(let offset=0;offset<weeks;offset++){
        const snapshot=offset===0?data:await api.planningWeek(shiftDate(week,offset*7)).then(r=>{if(!r.ok)throw Error(r.message);return r.value;});
        for(const [cell,value] of inputs){
          const [studentId,day]=cell.split("/"),where=shiftDate(day,offset*7);
          if(offset&&plannedCell(snapshot,studentId,where).label)throw Error(where+" 已有安排，多周复制仅填入空白日期。");
          jobs.push(...setCellJob(snapshot,where,studentId,value));
        }
      }
    }catch(error){setMessage(error instanceof Error?error.message:"无法预览批量安排。");return;}
    finally{inFlight.current=false;setBusy(false);}
    if(!jobs.length){setDraft({});setMessage("预计安排没有变动。");return;}
    if(!window.confirm("确认将更改 "+jobs.length+" 项未来预计安排？单元格中删去的原安排将取消。"))return;
    void resume({jobs,index:0,finish:()=>{setPending(undefined);setDraft({});setReload(n=>n+1);onSaved();}});
  }
  async function copyLast(){
    if(locked)return;
    try{
      const r=await api.planningWeek(shiftDate(week,-7));if(!r.ok){setMessage(r.message);return;}
      const next:Record<string,string>={};
      for(const row of shown)for(const date of dates)if(date>today&&!plannedCell(data!,row.id,date).label){
        const source=plannedCell(r.value,row.id,shiftDate(date,-7)).label;
        if(source)next[key(row.id,date)]=source;
      }
      setDraft(old=>({...next,...old}));
      setMessage("已预览上周 "+Object.keys(next).length+" 格，仅填入未来空白日期。");
    }catch{setMessage("无法读取上周安排。");}
  }
  async function output(mode:"copy"|"xlsx"){
    try{const r=await api.planningExport(week,shown.map(row=>row.id),mode);setMessage(r.ok?mode==="copy"?"已复制预计排课。":r.value?"已导出 Excel。":"已取消导出。":r.message);}
    catch{setMessage("无法输出预计排课。");}
  }
  const cells=data?dates.map(date=>shown.map(row=>({row,cell:plannedCell(data,row.id,date)}))):[];
  const summaries=data?dates.map(day=>planningDay(data,day,shown.map(row=>row.id))):[];
  return <section className="group-work unified-planning" aria-label="统一排课总表" data-profile-switch-draft={busy||pending||Object.keys(draft).length?"":undefined}>
    <header><h2>统一排课总表</h2><p className="muted">填写上午、下午、全天或 09:00–11:00。周内固定名单可填「待定」，多个时段用顿号或换行分隔。调课时清除原日期并填写目标日期，补课直接填入空白日期。</p></header>
    <div className="group-actions planning-toolbar">
      <label>姓名<input type="search" value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>年级<select value={grade} onChange={e=>setGrade(e.target.value)}><option value="">全部年级</option>
        {active.map(g=><option value={g.key} key={g.key}>{g.label}</option>)}</select></label>
      <label>收费类型<select value={fee} onChange={e=>setFee(e.target.value as FeeType|"")}><option value="">全部收费</option>
        {Object.entries(feeLabels).map(([key,value])=><option value={key} key={key}>{value}</option>)}</select></label>
      <label>个人周课表<select value={student} onChange={e=>setStudent(e.target.value)}><option value="">全部学生</option>
        {active.flatMap(g=>g.students).map(row=><option value={row.id} key={row.id}>{row.alias}</option>)}</select></label>
      <button type="button" className="secondary" disabled={locked} onClick={()=>void copyLast()}>复制上周到空白格</button>
      <button type="button" className="secondary" disabled={locked||!!Object.keys(draft).length||!data?.projected.length} onClick={()=>{
        if(!window.confirm("把本周周期时段生成可调整的单次预计安排？"))return;
        const jobs:Operation[]=[()=>api.changeCycleSchedule({action:"generate",from:dates[0],to:dates[5],studentId:student||undefined})];
        void resume({jobs,index:0,finish:()=>{setPending(undefined);setReload(n=>n+1);onSaved();}});
      }}>生成周期单次安排</button>
      <button type="button" className="secondary" disabled={locked||!shown.length} onClick={()=>void output("copy")}>复制已保存排课</button>
      <button type="button" className="secondary" disabled={locked||!shown.length} onClick={()=>void output("xlsx")}>导出 Excel</button>
    </div>
    <div className="group-actions planning-toolbar">
      <label>查看日期<select value={date} onChange={e=>setDate(e.target.value)}><option value="">请选择日期</option>
        {dates.map((d,i)=><option key={d} value={d}>{days[i]} {d}</option>)}</select></label>
      <label>批量安排<input value={bulk} onChange={e=>setBulk(e.target.value)}/></label>
      <button type="button" className="secondary" disabled={locked||!date||date<=today||!shown.length}
        onClick={()=>setDraft(old=>({...old,...Object.fromEntries(shown.map(row=>[key(row.id,date),bulk]))}))}>填入当日筛选名单</button>
      <label>沿用周数<select value={weeks} disabled={locked} onChange={e=>setWeeks(Number(e.target.value))}>
        {[1,2,3,4,6,8,12].map(n=><option value={n} key={n}>{n} 周</option>)}</select></label>
      <button type="button" className="primary" disabled={locked||!Object.keys(draft).length} onClick={()=>void save()}>保存预计排课</button>
      <button type="button" className="secondary" disabled={locked||!Object.keys(draft).length} onClick={()=>setDraft({})}>清空修改</button>
    </div>
    {message&&<p className="notice" role="status">{message}</p>}
    {pending&&<button type="button" disabled={busy} onClick={()=>void resume(pending)}>重试原排课请求</button>}
    {data&&<div className="course-table planning-table"><table><thead><tr><th>学生</th>
      {dates.map((date,i)=><th key={date}>{days[i]}<small>{date.slice(5)}</small></th>)}</tr></thead>
      <tbody>{shownGroups.map(group=><Fragment key={group.key}>
        <tr className="planning-grade"><th colSpan={7}>{group.label} · {group.students.length} 人</th></tr>
        {group.students.map(row=><tr key={row.id}><th scope="row">{row.alias}<small>{row.grade} · {feeLabels[data.types[row.id]??"unknown"]}</small></th>
        {dates.map((date,j)=>{
          const cell=plannedCell(data,row.id,date);
          return <td key={date}><textarea aria-label={row.alias+" "+days[j]} rows={2} placeholder="未排课" value={draft[key(row.id,date)]??cell.label}
            disabled={locked||date<=today} onChange={e=>update(row.id,date,e.target.value)}/>
            {cell.label&&<small>{cell.minutes!==null?"已知 "+cell.minutes+" 分钟":""}{cell.unknownDuration?
              (cell.minutes===null?"时长待定":" · 含时长待定"): ""}</small>}</td>;
        })}</tr>)}</Fragment>)}</tbody>
      <tfoot><tr><th>每日预计人数</th>{summaries.map((summary,i)=><td key={dates[i]}>
        {summary.total} 人<small>上午 {summary.am} · 下午 {summary.pm}</small>
        {summary.unknown>0&&<small>含 {summary.unknown} 人时长待定</small>}</td>)}</tr></tfoot></table></div>}
    {data&&dates.includes(date)&&<div className="planning-day"><h3>{date} 预计名单</h3>
      {cells[dates.indexOf(date)].filter(({cell})=>cell.label).map(({row,cell})=><p key={row.id}>{row.alias} · {cell.label}</p>)}
      <h4>具体时段人数（6 人及以上提示人数集中）</h4>
      {summaries[dates.indexOf(date)].intervals.map(({startAt,endAt,count})=><p key={startAt}>
        {shanghaiParts(startAt).time}–{shanghaiParts(endAt).time} · {count} 人{count>=6?" · 人数集中":""}</p>)}
    </div>}
    {data?.conflicts.length?<p role="status">本周有 {data.conflicts.length} 个周期时段与既有安排或营业时间冲突，请从周期排课核对。</p>:null}
  </section>;
}
