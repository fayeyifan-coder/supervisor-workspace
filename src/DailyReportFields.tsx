import {useState} from "react";
import type {Student,WorkspaceApi} from "./contracts";
import {newReportSlot,reportCategories,reportSourceLabels,reportTypes,weekdayPresetTimes,type ReportCandidate,
  type ReportDraft,type ReportFacts,type ReportIdentity,type ReportItem,type ReportSettings,type ReportSlot,type ReportStatistics,
  type ReportTemplateItem,type ReportType} from "./daily-report-model";
import {weekday} from "./schedule-calendar";

const identityFields={campus:"校区",role:"岗位",teacher:"负责老师"} as const;
const statFields={am:"上午",pm:"下午",day:"全天"} as const;
const labels={expected:"应出勤",actual:"实际出勤",rate:"出勤率"} as const;
const sentences=[
  "给［学生］讲解［内容］错题。","给［学生］打印［内容］专项练习。","给［学生］批改试卷并分析错题。",
  "跟进［学生］学习情况并进行家长反馈。","了解［学生］学习进度，调整学习规划。",
];
export function moveReportRow<T>(rows:readonly T[],index:number,delta:number):T[]{
  const next=[...rows],target=index+delta;
  if(target>=0&&target<rows.length)[next[index],next[target]]=[next[target],next[index]];
  return next;
}
function OrderButtons({label,index,length,move}:{label:string;index:number;length:number;move:(delta:number)=>void}){
  return <><button type="button" className="secondary" disabled={index===0} onClick={()=>move(-1)} aria-label={label+"上移"}>上移</button>
    <button type="button" className="secondary" disabled={index===length-1} onClick={()=>move(1)} aria-label={label+"下移"}>下移</button></>;
}
export function ReportIdentityFields({value,onChange}:{value:ReportIdentity;onChange:(value:ReportIdentity)=>void}){
  return <div className="report-fields">{(Object.keys(identityFields) as (keyof ReportIdentity)[]).map(key=>
    <label key={key}>{identityFields[key]}<input value={value[key]} maxLength={50}
      onChange={event=>onChange({...value,[key]:event.target.value})}/></label>)}</div>;
}
export function ReportSettingsFields({value,onChange}:{value:ReportSettings;onChange:(value:ReportSettings)=>void}){
  const change=(rows:ReportTemplateItem[])=>onChange({...value,items:rows});
  const patch=(index:number,item:Partial<ReportTemplateItem>)=>change(value.items.map((x,i)=>i===index?{...x,...item}:x));
  return <>
    <ReportIdentityFields value={value.identity} onChange={identity=>onChange({...value,identity})}/>
    <h3>常用事项</h3>
    {!value.items.length&&<p className="muted">可将常用表达存为待核对事项，在编辑日报时选用。</p>}
    <ol className="report-library">{value.items.map((row,index)=><li key={row.id}>
      <label>类别<select value={row.category} onChange={event=>patch(index,{category:event.target.value as ReportTemplateItem["category"]})}>
        {reportCategories.map(category=><option key={category}>{category}</option>)}</select></label>
      <label>工作内容<textarea rows={2} maxLength={800} value={row.text} onChange={event=>patch(index,{text:event.target.value})}/></label>
      <div className="report-actions">
        <label className="report-check"><input type="checkbox" checked={row.enabled}
          onChange={event=>patch(index,{enabled:event.target.checked})}/>启用</label>
        <OrderButtons label={"常用事项 "+(index+1)} index={index} length={value.items.length} move={delta=>change(moveReportRow(value.items,index,delta))}/>
      </div>
    </li>)}</ol>
    <button type="button" className="secondary" disabled={value.items.length>=80}
      onClick={()=>change([...value.items,{id:crypto.randomUUID(),category:reportCategories[0],text:"",enabled:true}])}>新增常用事项</button>
  </>;
}
export function ReportAttendanceFields({value,stats,onChange}:{value:ReportDraft;stats?:ReportStatistics;onChange:(patch:Partial<ReportDraft>)=>void}){
  return <details className="report-section">
    <summary>出勤统计与课消</summary>
    {stats&&<div className="report-stat-suggestion">
      {stats.notes.map(note=><p className={stats.needsReview?"notice pending":"muted"} key={note}>{note}</p>)}
      {stats.halfDayVisits!==null&&<p className="muted">已登记半日到课 {stats.halfDayVisits} 人次</p>}
      <dl className="report-stat-grid">{(Object.keys(statFields) as (keyof typeof statFields)[]).map(key=>{
        const n=stats.values[key];
        return <div key={key}><dt>{statFields[key]}</dt><dd>应到 {n.expected||"—"} · 实到 {n.actual||"—"} · {n.rate||"—"}</dd></div>;
      })}</dl>
      <button type="button" className="secondary" disabled={stats.needsReview||!Object.values(stats.values).some(row=>row.expected||row.actual)}
        onClick={()=>{
          if(Object.values(value.attendance).some(row=>row.expected||row.actual||row.rate)&&
            !window.confirm("用当前核对后的分组建议替换已填出勤数据？"))return;
          onChange({attendance:stats.values,attendanceRefs:stats.refs});
        }}>采用分组统计建议</button>
    </div>}
    {(Object.keys(statFields) as (keyof typeof statFields)[]).map(key=><fieldset className="report-inline" key={key}>
      <legend>{statFields[key]}</legend>
      {(Object.keys(labels) as (keyof typeof labels)[]).map(field=><label key={field}>{labels[field]}
        <input maxLength={20} value={value.attendance[key][field]} onChange={event=>onChange({
          attendance:{...value.attendance,[key]:{...value.attendance[key],[field]:event.target.value}},
        })}/></label>)}
    </fieldset>)}
    <div className="report-fields"><label>今日课消<input maxLength={30} value={value.todayLessons} onChange={event=>onChange({todayLessons:event.target.value})}/></label>
      <label>当月总课消<input maxLength={30} value={value.monthLessons} onChange={event=>onChange({monthLessons:event.target.value})}/></label></div>
  </details>;
}
export function ReportFields({date,value,settings,facts,onChange}:{date:string;value:ReportDraft;settings:ReportSettings;
  facts?:ReportFacts;onChange:(patch:Partial<ReportDraft>)=>void}){
  const needsIdentity=Object.values(value.identity).some(value=>!value.trim());
  const slots=value.slots;
  const updateSlot=(id:string,patch:Partial<ReportSlot>)=>onChange({slots:slots.map(row=>row.id===id?{...row,...patch}:row)});
  const addSlot=()=>onChange({slots:[...slots,newReportSlot(crypto.randomUUID(),"",value.type==="weekday"?"am":"pm")]});
  const usePreset=()=>{
    const existing=slots.filter(slot=>slot.time.trim()||slot.items.length);
    const additions=weekdayPresetTimes.filter(time=>!existing.some(slot=>slot.time===time));
    if(existing.length+additions.length<=16)onChange({slots:[...existing,...additions.map(time=>newReportSlot(crypto.randomUUID(),time))]});
  };
  const switchType=(type:ReportType)=>{
    const wasWeekend=value.type!=="weekday",willWeekend=type!=="weekday";
    const occupied=slots.some(slot=>slot.time.trim()||slot.items.length);
    if(wasWeekend!==willWeekend&&!occupied&&willWeekend){
      const times=["8:00-10:00","10:00-12:00","14:00-16:00","16:00-18:00"];
      onChange({type,slots:times.map((time,index)=>newReportSlot(crypto.randomUUID(),time,index<2?"am":"pm"))});
    }else onChange({type});
  };
  return <>
    <div className="report-fields report-basics">
      <label>日报模板<select value={value.type} onChange={event=>switchType(event.target.value as ReportType)}>
        {Object.entries(reportTypes).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>月份周次<input maxLength={50} value={value.monthWeek} onChange={event=>onChange({monthWeek:event.target.value})}/></label>
      <label>带生人数<input maxLength={20} inputMode="numeric" value={value.studentCount} onChange={event=>onChange({studentCount:event.target.value})}/></label>
    </div>
    {facts&&<p className="report-inline-note">正常跟进 {facts.activeStudents} 人
      <button type="button" className="secondary" onClick={()=>onChange({studentCount:String(facts.activeStudents)})}>采用人数建议</button></p>}
    <details className="report-section" open={needsIdentity||undefined}>
      <summary>本次汇报身份{needsIdentity?" · 待填写":""}</summary>
      <ReportIdentityFields value={value.identity} onChange={identity=>onChange({identity})}/>
      {settings.revision>0&&<button type="button" className="secondary"
        onClick={()=>onChange({identity:{...settings.identity},settingsRevision:settings.revision})}>使用已保存身份</button>}
    </details>
    <section className="report-section" aria-label="工作内容">
      <header className="report-heading"><h3>工作内容</h3><div className="report-actions">
        {value.type==="weekday"&&<button type="button" className="secondary" onClick={usePreset} disabled={slots.length>13}>加入周内时段预设</button>}
        <button type="button" className="secondary" onClick={addSlot} disabled={slots.length>=16}>添加时间段</button></div></header>
      {slots.map((slot,index)=>{
        const setItems=(items:ReportItem[])=>updateSlot(slot.id,{items});
        const order=value.type==="weekday"?slots:slots.filter(row=>row.half===slot.half);
        const position=order.indexOf(slot);
        const moveSlot=(delta:number)=>{
          const adjacent=order[position+delta];
          if(!adjacent)return;
          const other=slots.indexOf(adjacent),next=[...slots];
          [next[index],next[other]]=[next[other],next[index]];
          onChange({slots:next});
        };
        return <div className="report-time-slot" key={slot.id}>
          <div className="report-slot-header">
            <label>时间段 {index+1}<input value={slot.time} maxLength={32} placeholder="如 9:00-12:00"
              onChange={event=>updateSlot(slot.id,{time:event.target.value})}/></label>
            {value.type!=="weekday"&&<label>半日<select value={slot.half} onChange={event=>updateSlot(slot.id,{half:event.target.value as ReportSlot["half"]})}>
              <option value="am">上午</option><option value="pm">下午</option></select></label>}
            <div className="report-actions"><OrderButtons label={"时间段 "+(index+1)} index={position} length={order.length} move={moveSlot}/>
              <button type="button" className="secondary" aria-label={"删除时间段 "+(index+1)} onClick={()=>{
                if(slot.items.length&&!window.confirm("删除该时段及其中的事项？"))return;
                onChange({slots:slots.filter(row=>row.id!==slot.id)});
              }}>删除时间段</button></div>
          </div>
          <ol className="report-items">{slot.items.map((item,itemIndex)=><li key={item.id}>
            <textarea aria-label={"时段 "+(index+1)+" 事项 "+(itemIndex+1)} rows={2} maxLength={3000}
              value={item.text} onChange={event=>setItems(slot.items.map((row,i)=>i===itemIndex?{...row,text:event.target.value}:row))}/>
            <div className="report-actions">
              {item.ref&&<span className="muted">{reportSourceLabels[item.ref.kind]}{item.state==="review"?" · 待核对":""}</span>}
              {item.state==="review"&&<button type="button" className="secondary" disabled={!item.text.trim()}
                onClick={()=>setItems(slot.items.map((row,i)=>i===itemIndex?{...row,state:"ready"}:row))}>核对并纳入正文</button>}
              <OrderButtons label={"事项 "+(itemIndex+1)} index={itemIndex} length={slot.items.length} move={delta=>setItems(moveReportRow(slot.items,itemIndex,delta))}/>
              <button type="button" className="secondary" aria-label={"删除事项 "+(itemIndex+1)}
                onClick={()=>setItems(slot.items.filter((_,i)=>i!==itemIndex))}>删除事项</button>
            </div>
          </li>)}</ol>
          <button type="button" className="secondary" disabled={slot.items.length>=32}
            onClick={()=>setItems([...slot.items,{id:crypto.randomUUID(),state:"ready",text:""}])}>添加工作事项</button>
        </div>;
      })}
    </section>
    {value.type==="weekend"&&<ReportAttendanceFields value={value} stats={facts?.statistics} onChange={onChange}/>}
    <div className="report-section report-reflection">
      <label>今日总结<textarea rows={3} maxLength={5000} value={value.summary} onChange={event=>onChange({summary:event.target.value})}/></label>
      <label>{value.nextWeek?"下周计划":"明日计划"}<textarea rows={3} maxLength={5000} value={value.plan} onChange={event=>onChange({plan:event.target.value})}/></label>
      {weekday(date)===0&&<label className="report-check"><input type="checkbox" checked={value.nextWeek}
        onChange={event=>onChange({nextWeek:event.target.checked})}/>用「下周计划」标题</label>}
    </div>
  </>;
}

export function ReportReferences({api,date,students,settings,facts,factsError,loading,onLoad,slots,onInsert}:{
  api:WorkspaceApi;date:string;students:Student[];settings:ReportSettings;facts?:ReportFacts;factsError:string;loading:boolean;onLoad:()=>void;
  slots:ReportSlot[];onInsert:(target:string,candidate:ReportCandidate,review:boolean)=>void;
}){
  const [target,setTarget]=useState(""),[source,setSource]=useState<ReportCandidate["ref"]["kind"]|"">("");
  const [category,setCategory]=useState(""),[picked,setPicked]=useState<string[]>([]),[topic,setTopic]=useState(""),[sentence,setSentence]=useState(sentences[0]);
  const [history,setHistory]=useState<{student:string;rows:ReportCandidate[]}>(),[reading,setReading]=useState(false),[historyError,setHistoryError]=useState("");
  const studentMap=new Map(students.map(row=>[row.id,row]));
  const slot=slots.find(row=>row.id===target)?.id??slots[0]?.id??"";
  const insert=(row:ReportCandidate,review:boolean)=>onInsert(slot,row,review);
  const chosen=picked.map(id=>studentMap.get(id)).filter((row):row is Student=>Boolean(row));
  const findHistory=async()=>{
    const first=chosen[0];
    if(!first)return;
    setReading(true);setHistoryError("");setHistory(undefined);
    try{
      const result=await api.reportStudentReferences(date,first.id);
      if(result.ok)setHistory({student:first.id,rows:result.value});else setHistoryError(result.message);
    }catch{setHistoryError("无法读取学生历史日报参考。");}
    finally{setReading(false);}
  };
  return <details className="report-section report-references">
    <summary>插入事实、句式和常用事项</summary>
    <label>插入到<select value={slot} onChange={event=>setTarget(event.target.value)}>
      {!slots.length&&<option value="">新增时间段</option>}
      {slots.map((row,i)=><option key={row.id} value={row.id}>{row.time||"时间段 "+(i+1)}</option>)}</select></label>
    <section aria-label="当天事实">
      <header className="report-heading"><h3>当天业务记录</h3>
        <button type="button" className="secondary" disabled={loading} onClick={onLoad}>{loading?"读取中…":"刷新当天事实"}</button></header>
      {factsError&&<p role="alert">{factsError}</p>}{facts?.warnings.map(message=><p className="notice pending" key={message}>{message}</p>)}
      {facts&&<label>事实分类<select value={source} onChange={event=>setSource(event.target.value as typeof source)}>
        <option value="">全部来源</option>
        {(Object.keys(reportSourceLabels) as ReportCandidate["ref"]["kind"][]).filter(x=>x!=="history"&&x!=="library")
          .map(x=><option key={x} value={x}>{reportSourceLabels[x]}</option>)}</select></label>}
      {facts&&!facts.candidates.some(row=>!source||row.ref.kind===source)&&<p className="muted">当前筛选下暂无记录。</p>}
      {facts&&<ul className="report-candidate-list">{facts.candidates.filter(row=>!source||row.ref.kind===source).map(row=><li key={row.ref.kind+"/"+row.ref.id}>
        <div><strong>{row.text}</strong><small>{row.status}{row.detail&&" · "+row.detail}</small></div>
        <button type="button" className="secondary" onClick={()=>insert(row,false)}>选入</button></li>)}</ul>}
    </section>
    <section aria-label="可编辑常用事项">
      <h3>常用事项</h3>
      <label>类别<select value={category} onChange={event=>setCategory(event.target.value)}>
        <option value="">全部类别</option>{reportCategories.map(item=><option key={item}>{item}</option>)}</select></label>
      <ul className="report-candidate-list">{settings.items.filter(row=>row.enabled&&(!category||category===row.category)).map(row=><li key={row.id}>
        <div><strong>{row.text}</strong><small>{row.category}</small></div>
        <button type="button" className="secondary" onClick={()=>insert({text:row.text,status:"待核对",
          ref:{kind:"library",id:row.id,revision:String(settings.revision),studentIds:[]}},true)}>插入待核对事项</button></li>)}</ul>
      {!settings.items.some(row=>row.enabled&&(!category||category===row.category))&&<p className="muted">可在本机设置中启用常用事项。</p>}
    </section>
    <section aria-label="学生句式及历史参考">
      <h3>学生句式及历史参考</h3>
      <label>选择学生（可多选）<select multiple size={Math.min(Math.max(students.length,2),5)} value={picked}
        onChange={event=>{setPicked(Array.from(event.target.selectedOptions,o=>o.value));setHistory(undefined);setHistoryError("");}}>
        {students.map(row=><option key={row.id} value={row.id}>{row.alias}{row.lifecycleStatus==="paused"?" · 暂停":row.lifecycleStatus==="archived"?" · 已归档":""}</option>)}</select></label>
      <label>句式<select value={sentence} onChange={event=>setSentence(event.target.value)}>{sentences.map(item=><option key={item}>{item}</option>)}</select></label>
      {sentence.includes("［内容］")&&<label>学科或知识点<input maxLength={80} value={topic} onChange={event=>setTopic(event.target.value)}/></label>}
      {chosen.length>1&&<p className="muted">每位选中学生分别建立一条待核对事项。</p>}
      <div className="report-actions"><button type="button" className="secondary" disabled={!chosen.length} onClick={()=>{
        for(const student of chosen)insert({text:sentence.replace("［学生］",student.alias).replace("［内容］",topic.trim()||"［待填内容］"),
          status:"待核对",ref:{kind:"library",id:"sentence-"+sentences.indexOf(sentence),revision:"1",studentIds:[student.id]}},true);
      }}>插入学生句式</button>
      <button type="button" className="secondary" disabled={chosen.length!==1||reading} onClick={()=>void findHistory()}>查看所选学生历史参考</button></div>
      {historyError&&<p role="alert">{historyError}</p>}
      {history&&history.student===chosen[0]?.id&&(history.rows.length?<ul className="report-candidate-list">{history.rows.map(row=><li key={row.ref.id}>
        <div><strong>{row.text}</strong><small>{row.status}</small></div>
        <button type="button" className="secondary" onClick={()=>insert(row,true)}>参考此项</button></li>)}</ul>:
        <p className="muted">此前确认的日报中没有该学生的关联事项。纯文本导入可在日报历史查看全文。</p>)}
    </section>
  </details>;
}
