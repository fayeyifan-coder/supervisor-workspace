import {useEffect,useRef,useState} from "react";
import type {Result,WorkspaceApi} from "./contracts";
import {mondayOf,shanghaiParts,shiftDate} from "./schedule-calendar";
import {
  emptySopDefinition,newSopTask,sopDays,sopInstitutionMoment,sopLinks,sopStates,sopSummaryLabels,sopWeekDates,
  type SopChange,type SopDefinition,type SopDraft,type SopLink,type SopMetric,type SopSummaryText,type SopTaskInput,
  type SopTemplateTask,type SopWeek,
} from "./sop-model";
import {PersonalWorkPanel} from "./PersonalWorkPanel";
import "./sop.css";

type Editor = {id:string; revision:number; input:SopTaskInput; fixedMetrics:boolean};
type TemplateEdit = {tasks:SopTemplateTask[]; effectiveWeek:string; revision:number; sourceSha256:string|null};
type SummaryEdit = SopDraft & {revision:number};

const today=()=>shanghaiParts(Date.now()).date;
const numeric=(value:string)=>value===""?null:Number(value);
const range=(start:string,end:string)=>start&&end?start+"—"+end:"";
const metricRange=(metric:SopMetric)=>metric.requiredMin===null?"未规定":
  (metric.requiredMax!==null&&metric.requiredMax!==metric.requiredMin?metric.requiredMin+"–"+metric.requiredMax:metric.requiredMin)+" "+metric.unit;

function DefinitionFields({value,onChange,metrics}:{
  value:SopDefinition; onChange:(patch:Partial<SopDefinition>)=>void; metrics:boolean;
}){
  const patchMetric=(index:number,patch:Partial<SopMetric>)=>onChange({metrics:value.metrics.map((item,i)=>i===index?{...item,...patch}:item)});
  return <>
    <div className="sop-fields">
      <label>任务名称<input required maxLength={100} value={value.title} onChange={e=>onChange({title:e.target.value})}/></label>
      <label>计划开始<input type="time" value={value.start} onChange={e=>onChange({start:e.target.value})}/></label>
      <label>计划结束<input type="time" value={value.end} onChange={e=>onChange({end:e.target.value})}/></label>
      <label>时段文字<input maxLength={48} value={value.timeLabel} onChange={e=>onChange({timeLabel:e.target.value})}/></label>
      <label>关联业务<select value={value.link} onChange={e=>onChange({link:e.target.value as SopDefinition["link"]})}>
        <option value="">无</option>{Object.entries(sopLinks).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>
    <div className="sop-notes">
      <label>任务说明<textarea maxLength={2000} value={value.description} onChange={e=>onChange({description:e.target.value})}/></label>
      <label>成果要求<textarea maxLength={1200} value={value.deliverable} onChange={e=>onChange({deliverable:e.target.value})}/></label>
    </div>
    {metrics&&<fieldset className="sop-metrics">
      <legend>机构数量指标</legend>
      {value.metrics.map((item,i)=><div key={i} className="sop-fields">
        <label>指标 {i+1}<input required maxLength={48} value={item.label} onChange={e=>patchMetric(i,{label:e.target.value})}/></label>
        <label>单位<input required maxLength={16} value={item.unit} onChange={e=>patchMetric(i,{unit:e.target.value})}/></label>
        <label>规定量／下限<input type="number" min="0" max="100000" value={item.requiredMin??""} onChange={e=>patchMetric(i,{requiredMin:numeric(e.target.value)})}/></label>
        <label>上限（选填）<input type="number" min="0" max="100000" value={item.requiredMax??""} onChange={e=>patchMetric(i,{requiredMax:numeric(e.target.value)})}/></label>
        <button type="button" className="secondary" onClick={()=>onChange({metrics:value.metrics.filter((_,j)=>i!==j)})}>移除此指标</button>
      </div>)}
      <button type="button" className="secondary" disabled={value.metrics.length>=8}
        onClick={()=>onChange({metrics:[...value.metrics,{label:"",unit:"项",requiredMin:null,requiredMax:null}]})}>添加数量指标</button>
    </fieldset>}
  </>;
}

const summaryFields=Object.entries(sopSummaryLabels) as [keyof SopSummaryText,string][];

function SummaryComparison({current,latest,onApply,onCancel}:{
  current:SopSummaryText;latest:SopSummaryText;onApply:(text:SopSummaryText)=>void;onCancel:()=>void;
}){
  const [choices,setChoices]=useState<Partial<SopSummaryText>>({});
  const changed=summaryFields.filter(([key])=>current[key]!==latest[key]);
  return <section className="sop-summary-comparison sop-edit" aria-label="比较总结更新">
    <h4>比较现有正文与最新统计</h4>
    <p>勾选需采用的最新内容，也可合并人工编辑。未勾选的字段保留现有正文，可能仍含旧统计。确认后才更新事实快照。</p>
    {!changed.length&&<p>自动建议和现有正文一致，可确认更新事实引用。</p>}
    {changed.map(([key,label])=><fieldset key={key}>
      <legend>{label}</legend>
      <div className="sop-notes">
        <div><strong>现有正文</strong><p>{current[key]||"（空白）"}</p></div>
        <div><strong>最新建议</strong><p>{latest[key]||"（空白）"}</p></div>
      </div>
      <label className="sop-compare-choice"><input type="checkbox" aria-label={"采用最新"+label} checked={Object.hasOwn(choices,key)}
        onChange={e=>{
          const selected=e.target.checked;
          setChoices(previous=>{
            if(selected)return {...previous,[key]:latest[key]};
            const retained={...previous};delete retained[key];return retained;
          });
        }}/>采用最新{label}</label>
      {Object.hasOwn(choices,key)&&<label className="sop-merge-text">采用的正文
        <textarea aria-label={"合并"+label} value={choices[key]} maxLength={12000}
          onChange={e=>setChoices({...choices,[key]:e.target.value})}/></label>}
    </fieldset>)}
    <div className="schedule-buttons">
      <button type="button" onClick={()=>onApply({...current,...choices})}>确认所选更新</button>
      <button type="button" className="secondary" onClick={onCancel}>取消比较</button>
    </div>
  </section>;
}

export function SopPanel({api,visible,onNavigate,personalEnabled=false}:{api:WorkspaceApi;visible:boolean;onNavigate:(target:SopLink)=>void;personalEnabled?:boolean}){
  const [week,setWeek]=useState(()=>mondayOf(today())),[selectedDay,setDay]=useState(today);
  const [section,setSection]=useState<"daily"|"template"|"summary">("daily");
  const [view,setView]=useState<SopWeek>(),[refresh,setRefresh]=useState(0);
  const [task,setTask]=useState<Editor>(),[template,setTemplate]=useState<TemplateEdit>();
  const [templateID,setTemplateID]=useState(""),[summary,setSummary]=useState<SummaryEdit>();
  const [comparison,setComparison]=useState<SopDraft>();
  const [pending,setPending]=useState<SopChange>(),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
  const gate=useRef(false);
  const [personalActivity,setPersonalActivity]=useState({dirty:false,busy:false});
  const page=view?.week===week?view:undefined;
  const dates=sopWeekDates(week), dayIndex=dates.indexOf(selectedDay);
  const daily=page?.tasks.filter(row=>row.scheduledOn===selectedDay)??[];
  const draftDirty=Boolean(task||template||summary||pending);
  const templateTask=template?.tasks.find(item=>item.id===templateID);
  useEffect(()=>{
    if(!visible)return;
    let current=true;
    void api.sopWeek(week).then(reply=>{
      if(!current)return;
      if(reply.ok)setView(reply.value);
      else setNotice(reply.message);
    }).catch(()=>{if(current)setNotice("无法读取督学任务，请重试。");});
    return()=>{current=false;};
  },[api,visible,week,refresh]);
  function changeWeek(date:string){
    if(!date||pending||busy||personalActivity.busy)return;
    if((draftDirty||personalActivity.dirty)&&!window.confirm("切换机构周会放弃当前未保存的输入。确定切换？"))return;
    setTask(undefined);setTemplate(undefined);setTemplateID("");setSummary(undefined);setComparison(undefined);
    setWeek(mondayOf(date));setDay(date);setNotice("");
  }
  async function run<T>(action:()=>Promise<Result<T>>,accept:(value:T)=>void){
    if(gate.current)return;
    gate.current=true;setBusy(true);setNotice("");
    try{
      const response=await action();
      if(response.ok)accept(response.value);
      else setNotice(response.message);
    }catch{setNotice("本机操作未完成，请重试。");}
    finally{gate.current=false;setBusy(false);}
  }
  function submit(input:SopChange){
    void run(async()=>{
      try{
        const result=await api.sopSave(input);
        setPending(!result.ok&&result.code==="unknown"?input:undefined);
        return result;
      }catch(error){
        setPending(input);
        throw error;
      }
    },()=>{
      if(input.kind==="task")setTask(undefined);
      if(input.kind==="template"){setTemplate(undefined);setTemplateID("");}
      if(input.kind==="summary")setSummary(undefined);
      setRefresh(n=>n+1);
      setNotice(input.kind==="enable"?"本周任务已启用。":input.kind==="supplement"?"已补入固定模板任务。":"已保存。");
    });
  }
  function editTemplate(){
    if(!page)return;
    const current=mondayOf(today()), base=page.enabled?shiftDate(week,7):week;
    const effectiveWeek=[current,base,page.template.effectiveWeek].sort().at(-1)!;
    setTemplate({revision:page.template.revision,effectiveWeek,tasks:page.template.tasks,sourceSha256:page.template.sourceSha256});
  }
  function patchTemplate(patch:Partial<SopTemplateTask>){
    setTemplate(old=>old&&({...old,tasks:old.tasks.map(item=>item.id===templateID?{...item,...patch}:item)}));
  }
  function reorder(id:string,direction:-1|1){
    setTemplate(old=>{
      if(!old)return old;
      const tasks=[...old.tasks], index=tasks.findIndex(item=>item.id===id);
      const peers=tasks.map((item,i)=>item.day===dayIndex?i:-1).filter(i=>i!==-1);
      const next=peers[peers.indexOf(index)+direction];
      if(next===undefined)return old;
      [tasks[index],tasks[next]]=[tasks[next],tasks[index]];
      return {...old,tasks};
    });
  }
  function toggleTemplate(item:SopTemplateTask){
    setTemplate(old=>old&&({...old,tasks:old.tasks.map(row=>row.id===item.id?{...row,enabled:!row.enabled}:row)}));
  }
  function patchTask(patch:Partial<SopTaskInput>){
    setTask(old=>old&&({...old,input:{...old.input,...patch}}));
  }
  const lock=busy||Boolean(pending)||personalActivity.busy;
  const templateRows=(template?.tasks??page?.template.tasks??[]).filter(row=>row.day===dayIndex);
  const currentSummary=page?.summaries[0];
  const supplement=page?.enabled&&page.templateRevision===null&&week>=mondayOf(today())&&page.applicableTemplate.count>0
    ? page.applicableTemplate:undefined;
  const stateLabel=(state:keyof typeof sopStates)=>sopStates[state];
  const finished=page?.tasks.filter(row=>row.state==="done").length??0;
  const total=page?.tasks.filter(row=>row.state!=="cancelled").length??0;
  return <section className="sop" aria-label="督学工作流 SOP" data-profile-switch-draft={draftDirty||busy?"":undefined}>
    <div className="sop-heading">
      <div><h1>督学工作流 SOP</h1><p className="muted">{week} 至 {dates[6]} · 上海时间</p></div>
      <div className="sop-progress" aria-label="本周任务进度"><strong>{finished} / {total}</strong> 项完成
        {total>0&&<progress max={total} value={finished}/>}</div>
    </div>
    <div className="schedule-buttons sop-actions" aria-label="机构周切换">
      <button type="button" className="secondary" disabled={lock} onClick={()=>changeWeek(shiftDate(selectedDay,-7))}>上一周</button>
      <button type="button" className="secondary" disabled={lock} onClick={()=>changeWeek(today())}>回到今天</button>
      <button type="button" className="secondary" disabled={lock} onClick={()=>changeWeek(shiftDate(selectedDay,7))}>下一周</button>
      <label>定位日期<input aria-label="定位机构周" type="date" value={selectedDay} disabled={lock} onChange={e=>changeWeek(e.target.value)}/></label>
      {page&&!page.enabled&&<button type="button" disabled={lock} onClick={()=>{
        if(!page.applicableTemplate.count&&!window.confirm("这周没有可用的模板任务。可先导入或启用固定模板。确定先启用空白周？"))return;
        submit({kind:"enable",week,requestId:crypto.randomUUID()});
      }}>启用本周任务</button>}
    </div>
    <div className="schedule-buttons sop-actions" aria-label="督学工作流功能">
      {([["daily","每日任务"],["template","固定模板"],["summary","周工作总结"]] as const).map(([key,label])=>
        <button key={key} type="button" className="secondary" aria-pressed={section===key} disabled={lock} onClick={()=>setSection(key)}>{label}</button>)}
    </div>
    {section!=="summary"&&<div className="sop-weekdays" aria-label="星期导航">{dates.map((date,i)=>
      <button key={date} type="button" className="secondary" disabled={lock} aria-pressed={selectedDay===date}
        onClick={()=>{
          if(date!==selectedDay&&personalActivity.dirty&&!window.confirm("切换日期会放弃未保存的个人班次或补记输入。继续？"))return;
          setDay(date);setTemplateID("");
        }}>{sopDays[i]} <small>{date.slice(5)}</small></button>)}</div>}
    {personalEnabled&&<div hidden={section!=="daily"}>
      <PersonalWorkPanel key={selectedDay} api={api} date={selectedDay} visible={visible&&section==="daily"} onActivity={setPersonalActivity}/>
    </div>}
    {notice&&<p className="notice" role="status">{notice}</p>}
    {pending&&<div className="sop-actions"><p>保存结果待确认。可使用同一请求重试。</p>
      <button type="button" disabled={busy} onClick={()=>submit(pending)}>重试同一保存</button></div>}
    {!page&&<p className="muted">正在读取该周… <button type="button" className="secondary" onClick={()=>setRefresh(n=>n+1)}>重新读取</button></p>}

    {page&&section==="daily"&&<div className="sop-section">
      {!page.enabled?<p className="muted">{page.applicableTemplate.count?"启用后固定该周所用模板及任务。":"本周优先导入或启用固定模板。也可确认启用空白周后添加临时任务。"}</p>:<>
        {supplement&&<div className="sop-actions">
          <p>本周尚未关联固定模板。可补入版本 {supplement.revision} 的 {supplement.count} 项任务，现有临时任务与执行记录保留。</p>
          <button type="button" className="secondary" disabled={lock||Boolean(task)} onClick={()=>{
            if(window.confirm("补入当前固定模板的任务，并保留现有临时任务与执行记录？"))
              submit({kind:"supplement",week,templateRevision:supplement.revision,requestId:crypto.randomUUID()});
          }}>补入模板任务</button>
        </div>}
        <div className="sop-heading"><h3>{sopDays[dayIndex]}任务</h3>
          <button type="button" className="secondary" disabled={lock||Boolean(task)} onClick={()=>setTask({
            id:crypto.randomUUID(),revision:0,input:newSopTask(emptySopDefinition(),selectedDay),fixedMetrics:false,
          })}>添加临时任务</button></div>
        {!daily.length&&<p className="muted">{dayIndex===0?"周一默认休息，当前没有任务。":"当天没有任务。"}</p>}
        <ul className="sop-task-list">{daily.map(row=><li key={row.id}>
          <div className="sop-slot">{range(row.start,row.end)||row.timeLabel||"未指定时段"}</div>
          <div className="sop-task-content">
            <strong>{row.title}</strong> <span className="sop-state" data-state={row.state}>{stateLabel(row.state)}</span>
            {row.description&&<p>{row.description}</p>}
            {row.deliverable&&<p className="muted">成果要求 {row.deliverable}</p>}
            {row.metrics.map((entry,i)=><p key={entry.label} className="sop-quantity">
              {entry.label} · 规定 {metricRange(entry)} · 个人目标 {row.quantities[i].personal??"未设"} · 实际 {row.quantities[i].completed??"未登记"}</p>)}
            {row.actualOn&&<p className="muted">实际执行 {row.actualOn} {row.actualTime}</p>}
            {row.notes&&<p>备注 {row.notes}</p>}{row.outcome&&<p>成果 {row.outcome}</p>}
          </div>
          <div className="schedule-buttons sop-task-actions">
            {row.state!=="done"&&<button type="button" disabled={lock||Boolean(task)} className="secondary" onClick={()=>submit({
              kind:"task",week,id:row.id,expectedRevision:row.revision,requestId:crypto.randomUUID(),task:{...row,state:"done"},
            })}>标记完成</button>}
            <button type="button" disabled={lock||Boolean(task)} className="secondary"
              onClick={()=>setTask({id:row.id,revision:row.revision,input:row,fixedMetrics:row.origin==="template"})}>登记执行</button>
            {row.link&&<button type="button" disabled={lock} className="secondary" onClick={()=>onNavigate(row.link as SopLink)}>{sopLinks[row.link]}</button>}
          </div>
        </li>)}</ul>
        {task&&<form className="sop-edit" onSubmit={e=>{e.preventDefault();submit({kind:"task",week,id:task.id,
          expectedRevision:task.revision,task:task.input,requestId:crypto.randomUUID()});}}>
          <fieldset disabled={lock}>
            <legend>{task.input.title||"临时任务"}</legend>
            <details open={!task.input.title||undefined}><summary>任务要求与计划安排</summary>
              <DefinitionFields value={task.input} metrics={!task.fixedMetrics} onChange={patch=>{
                const metrics=patch.metrics;
                patchTask({...patch,...(metrics?{quantities:metrics.map(metric=>{
                  const prior=task.input.metrics.findIndex(item=>item.label===metric.label);
                  return task.input.quantities[prior]??{personal:null,completed:null};
                })}:{})});
              }}/>
              <label>计划日期<select value={task.input.scheduledOn} onChange={e=>patchTask({scheduledOn:e.target.value})}>{dates.map((date,i)=>
                <option key={date} value={date}>{sopDays[i]} {date}</option>)}</select></label>
            </details>
            <div className="sop-fields">
              <label>执行状态<select value={task.input.state} onChange={e=>patchTask({state:e.target.value as SopTaskInput["state"]})}>
                {Object.entries(sopStates).map(([key,label])=><option value={key} key={key}>{label}</option>)}
              </select></label>
              <label>实际执行日期<input type="date" max={today()} value={task.input.actualOn} onChange={e=>patchTask({actualOn:e.target.value})}/></label>
              <label>实际执行时刻<input type="time" value={task.input.actualTime} onChange={e=>patchTask({actualTime:e.target.value})}/></label>
            </div>
            {task.input.metrics.map((metric,i)=><div className="sop-fields" key={i}>
              <span>{metric.label} · 机构规定 {metricRange(metric)}</span>
              {(["personal","completed"] as const).map(key=><label key={key}>{key==="personal"?"个人目标":"实际完成量"} · {metric.unit}
                <input type="number" min="0" max="100000" value={task.input.quantities[i][key]??""} onChange={e=>patchTask({
                  quantities:task.input.quantities.map((q,j)=>i===j?{...q,[key]:numeric(e.target.value)}:q),
                })}/></label>)}
            </div>)}
            <div className="sop-notes">
              <label>执行备注<textarea maxLength={1600} value={task.input.notes} onChange={e=>patchTask({notes:e.target.value})}/></label>
              <label>实际成果<textarea maxLength={1600} value={task.input.outcome} onChange={e=>patchTask({outcome:e.target.value})}/></label>
            </div>
            <button type="submit">保存执行</button> <button type="button" className="secondary" onClick={()=>setTask(undefined)}>放弃编辑</button>
          </fieldset>
        </form>}
      </>}
    </div>}

    {page&&section==="template"&&<div className="sop-section">
      <h3>固定模板 {page.template.revision?"· 版本 "+page.template.revision:""}</h3>
      {page.template.revision>0&&<p className="muted">最新模板 {page.template.effectiveWeek} 生效{page.templateRevision!==null?" · 已启用周固定版本 "+page.templateRevision:""}</p>}
      <div className="schedule-buttons sop-actions">
        {!template&&<button type="button" className="secondary" disabled={lock} onClick={editTemplate}>编辑固定模板</button>}
        <button type="button" className="secondary" disabled={lock} onClick={()=>{
          if(template&&!window.confirm("导入会替换当前未保存的模板草稿。继续？"))return;
          void run(()=>api.sopImport(),value=>{
            if(!value)return;
            setTemplate({tasks:value.tasks,effectiveWeek:[mondayOf(today()),page.template.effectiveWeek].sort().at(-1)!,
              revision:page.template.revision,sourceSha256:value.sourceSha256});
            setTemplateID("");setNotice("已读取本机模板，请核对各星期任务后保存。");
          });
        }}>导入本机模板</button>
        <button type="button" className="secondary" disabled={lock||!page.template.revision} onClick={()=>void run(()=>api.sopExport(),
          value=>{if(value)setNotice("已另存到 "+value);})}>导出已保存模板</button>
      </div>
      {templateRows.length===0&&<p className="muted">{sopDays[dayIndex]}暂无固定任务。</p>}
      <ul className="sop-template-list">{templateRows.map((item,i)=><li key={item.id}>
        <div><strong>{item.title||"未命名任务"}</strong> <span className="muted">{range(item.start,item.end)||item.timeLabel} {item.enabled?"":"· 已停用"}</span>
          {item.description&&<p>{item.description}</p>}</div>
        {template&&<div className="schedule-buttons">
          <button type="button" className="secondary" disabled={lock} onClick={()=>setTemplateID(item.id)}>编辑</button>
          <button type="button" className="secondary" disabled={lock||i===0} aria-label={item.title+"上移"} onClick={()=>reorder(item.id,-1)}>上移</button>
          <button type="button" className="secondary" disabled={lock||i===templateRows.length-1} aria-label={item.title+"下移"} onClick={()=>reorder(item.id,1)}>下移</button>
          <button type="button" className="secondary" disabled={lock} onClick={()=>toggleTemplate(item)}>{item.enabled?"停用":"重新启用"}</button>
        </div>}
      </li>)}</ul>
      {template&&<form className="sop-edit" onSubmit={e=>{e.preventDefault();submit({kind:"template",requestId:crypto.randomUUID(),
        expectedRevision:template.revision,effectiveWeek:template.effectiveWeek,tasks:template.tasks,sourceSha256:template.sourceSha256});}}>
        <fieldset disabled={lock}>
          <legend>模板修订</legend>
          <div className="sop-fields">
            <label>生效周一<input type="date" required min={mondayOf(today())} value={template.effectiveWeek}
              onChange={e=>setTemplate({...template,effectiveWeek:e.target.value})}/></label>
            <button type="button" className="secondary" onClick={()=>{
              const id=crypto.randomUUID();
              setTemplate({...template,tasks:[...template.tasks,{...emptySopDefinition(),id,day:dayIndex,enabled:true}]});setTemplateID(id);
            }}>添加固定任务</button>
          </div>
          {templateTask&&<div className="sop-template-editor">
            <h4>编辑 {templateTask.title||"新任务"}</h4>
            <label>星期<select value={templateTask.day} onChange={e=>{
              const day=Number(e.target.value);patchTemplate({day});setDay(dates[day]);
            }}>{sopDays.map((name,i)=><option key={name} value={i}>{name}</option>)}</select></label>
            <DefinitionFields onChange={patchTemplate} value={templateTask} metrics/>
          </div>}
          <button type="submit">保存模板新版本</button> <button type="button" className="secondary"
            onClick={()=>{setTemplate(undefined);setTemplateID("");}}>放弃模板修改</button>
        </fieldset>
      </form>}
    </div>}

    {page&&section==="summary"&&<div className="sop-section">
      <div className="sop-heading"><h3>周工作总结</h3>
      <div className="schedule-buttons">
        <button type="button" className="secondary" disabled={lock||!page.enabled||Boolean(comparison)} onClick={()=>void run(()=>api.sopDraft(week),value=>{
          if(summary)setComparison(value);
          else setSummary({...value,revision:currentSummary?.revision??0});
        })}>{summary?"更新事实引用":"生成总结草稿"}</button>
        {currentSummary&&!summary&&<button type="button" className="secondary" disabled={lock}
          onClick={()=>setSummary(currentSummary)}>编辑最新总结</button>}
      </div></div>
      {!page.enabled&&<p className="muted">启用本周后可按本周保存的事实生成总结。</p>}
      {summary&&comparison&&<SummaryComparison current={summary.text} latest={comparison.text}
        onApply={text=>{setSummary({...comparison,revision:summary.revision,text});setComparison(undefined);}}
        onCancel={()=>setComparison(undefined)}/>}
      {summary&&<form className="sop-edit" onSubmit={e=>{e.preventDefault();if(!comparison)submit({kind:"summary",week,expectedRevision:summary.revision,
        sourceDigest:summary.sourceDigest,text:summary.text,requestId:crypto.randomUUID()});}}>
        <fieldset disabled={lock||Boolean(comparison)}><legend>可编辑总结</legend>
          <p className="muted">引用 {summary.facts.tasks.length} 项本周任务、{summary.facts.sources.length} 条已有业务记录。</p>
          <div className="sop-notes">
          {summaryFields.map(([key,label])=><label key={key}>{label}
            <textarea maxLength={12000} value={summary.text[key]} onChange={e=>setSummary({...summary,text:{...summary.text,[key]:e.target.value}})}/></label>)}
          </div>
          <button type="submit">保存总结新版本</button> <button type="button" className="secondary" onClick={()=>setSummary(undefined)}>放弃总结修改</button>
        </fieldset>
      </form>}
      {page.summaries.length>0&&<div className="sop-history"><h4>已保存版本</h4>{page.summaries.map(item=><details key={item.revision}>
        <summary>版本 {item.revision} · {sopInstitutionMoment(item.savedAt)}</summary>
        {Object.entries(item.text).filter(([,value])=>value).map(([key,value])=><p key={key}><strong>{sopSummaryLabels[key as keyof SopSummaryText]}</strong> {value}</p>)}
        <p className="muted">{item.facts.tasks.length} 项任务 · {item.facts.sources.length} 条业务来源</p>
      </details>)}</div>}
    </div>}
  </section>;
}
