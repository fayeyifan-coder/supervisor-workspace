import {useState} from "react";
import type {Student,WorkspaceApi} from "./contracts";
import {genericReportTasks,newReportDraft,newReportSlot,reportCategories,reportSourceLabels,reportTypes,weekdayPresetTimes,
  reportLayoutVersion,reportItemCategory,reportSummaryDraft,reusableReportItems,type ReportCandidate,type ReportCombination,
  reportShiftSlots,reportTimeBounds,splitReportSlot,mergeReportSlots,
  type ReportDraft,type ReportFacts,type ReportIdentity,type ReportItem,type ReportSettings,type ReportSlot,type ReportStatistics,
  type ReportTemplateItem,type ReportType} from "./daily-report-model";
import {weekday} from "./schedule-calendar";
import {groupByGrade} from "./grade-groups";
import {personalShiftLabels,type PersonalShift} from "./personal-work-model";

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
export function ReportStudentOptions({students}:{students:Student[]}){
  return <>{groupByGrade(students).map(group=><optgroup key={group.key} label={group.label}>
    {group.students.map(row=><option key={row.id} value={row.id}>{row.alias}{row.lifecycleStatus==="paused"?" · 暂停":row.lifecycleStatus==="archived"?" · 已归档":""}</option>)}
  </optgroup>)}</>;
}
export function ReportSettingsFields({value,onChange,students,studentId,onStudent}:{value:ReportSettings;
  onChange:(value:ReportSettings)=>void;students:Student[];studentId:string;onStudent:(id:string)=>void}){
  const change=(rows:ReportTemplateItem[])=>onChange({...value,items:rows});
  const patch=(id:string,item:Partial<ReportTemplateItem>)=>change(value.items.map(x=>x.id===id?{...x,...item}:x));
  const visible=value.items.filter(row=>(row.studentId??"")===studentId);
  const groups=value.combinations??[];
  const changeGroups=(combinations:ReportCombination[])=>onChange({...value,combinations});
  const patchGroup=(id:string,changes:Partial<ReportCombination>)=>changeGroups(groups.map(item=>item.id===id?{...item,...changes}:item));
  return <>
    <ReportIdentityFields value={value.identity} onChange={identity=>onChange({...value,identity})}/>
    <h3>常用事项</h3>
    <label>快捷事项范围<select value={studentId} onChange={event=>onStudent(event.target.value)}>
      <option value="">通用事务</option><ReportStudentOptions students={students}/></select></label>
    {!visible.length&&<p className="muted">可将常用表达存为待核对事项，在编辑日报时选用。</p>}
    <ol className="report-library">{visible.map((row,index)=><li key={row.id}>
      <label>类别<select value={row.category} onChange={event=>patch(row.id,{category:event.target.value as ReportTemplateItem["category"]})}>
        {reportCategories.map(category=><option key={category}>{category}</option>)}</select></label>
      {studentId&&<label>用途<select value={row.usage??"phrase"} onChange={event=>patch(row.id,{usage:event.target.value as "clue"|"phrase"})}>
        <option value="phrase">快捷句式</option><option value="clue">待核对观察线索</option></select></label>}
      {row.source&&<p className="muted">来源：{reportSourceLabels[row.source.kind]}</p>}
      <label>工作内容<textarea rows={2} maxLength={800} value={row.text} onChange={event=>patch(row.id,{text:event.target.value})}/></label>
      <div className="report-actions">
        <label className="report-check"><input type="checkbox" checked={row.enabled}
          onChange={event=>patch(row.id,{enabled:event.target.checked})}/>启用</label>
        <OrderButtons label={"常用事项 "+(index+1)} index={index} length={visible.length} move={delta=>{
          const sorted=moveReportRow(visible,index,delta);
          let at=0;change(value.items.map(item=>(item.studentId??"")===studentId?sorted[at++]:item));
        }}/>
        <button type="button" className="secondary" onClick={()=>change(value.items.filter(item=>item.id!==row.id))}>删除常用事项</button>
      </div>
    </li>)}</ol>
    <div className="report-actions"><button type="button" className="secondary" disabled={value.items.length>=80}
      onClick={()=>change([...value.items,{id:crypto.randomUUID(),category:reportCategories[0],text:"",enabled:true,
        ...(studentId?{studentId,usage:"phrase"}:{})}])}>新增常用事项</button>
      {!studentId&&<button type="button" className="secondary" disabled={value.items.length>70} onClick={()=>{
        const existing=new Set(visible.map(item=>item.text));
        change([...value.items,...genericReportTasks.filter(row=>!existing.has(row.text)).map(row=>({...row,id:crypto.randomUUID(),enabled:true}))]);
      }}>加入通用事务示例</button>}</div>
    <h3>按时段保存的工作组合</h3>
    {!groups.length&&<p className="muted">可将当前时段的通用事项存为组合，或在这里创建。</p>}
    <ol className="report-library">{groups.map((group,index)=><li key={group.id}>
      <div className="report-fields"><label>组合名称<input maxLength={70} value={group.title} onChange={e=>patchGroup(group.id,{title:e.target.value})}/></label>
        <label>参考时间段<input maxLength={32} value={group.time} onChange={e=>patchGroup(group.id,{time:e.target.value})}/></label></div>
      {group.items.map((item,i)=><div key={i} className="report-fields">
        <label>类别<select value={item.category} onChange={e=>patchGroup(group.id,{items:group.items.map((row,n)=>n===i?
          {...row,category:e.target.value as ReportTemplateItem["category"]}:row)})}>{reportCategories.map(category=><option key={category}>{category}</option>)}</select></label>
        <label>组合事项 {i+1}<input maxLength={800} value={item.text}
          onChange={e=>patchGroup(group.id,{items:group.items.map((row,n)=>n===i?{...row,text:e.target.value}:row)})}/></label>
        <button type="button" className="secondary" onClick={()=>patchGroup(group.id,{items:group.items.filter((_,n)=>n!==i)})}>移除此项</button>
      </div>)}
      <div className="report-actions">
        <button type="button" className="secondary" disabled={group.items.length>=24}
          onClick={()=>patchGroup(group.id,{items:[...group.items,{category:reportCategories[0],text:""}]})}>添加组合事项</button>
        <OrderButtons label={"工作组合 "+(index+1)} index={index} length={groups.length} move={delta=>changeGroups(moveReportRow(groups,index,delta))}/>
        <button type="button" className="secondary" onClick={()=>changeGroups(groups.filter(row=>row.id!==group.id))}>删除组合</button>
      </div>
    </li>)}</ol>
    <button type="button" className="secondary" disabled={groups.length>=30}
      onClick={()=>changeGroups([...groups,{id:crypto.randomUUID(),title:"",time:"",items:[{category:reportCategories[0],text:""}]}])}>新增工作组合</button>
  </>;
}
export function ReportAttendanceFields({value,stats,onChange}:{value:ReportDraft;stats?:ReportStatistics;onChange:(patch:Partial<ReportDraft>)=>void}){
  const referenceOnly=value.type!=="weekend";
  return <details className="report-section">
    <summary>{referenceOnly?"出勤统计参考":"出勤统计与课消"}</summary>
    {stats&&<div className="report-stat-suggestion">
      {stats.notes.map(note=><p className={stats.needsReview?"notice pending":"muted"} key={note}>{note}</p>)}
      {stats.halfDayVisits!==null&&<p className="muted">已登记半日到课 {stats.halfDayVisits} 人次</p>}
      <dl className="report-stat-grid">{(Object.keys(statFields) as (keyof typeof statFields)[]).map(key=>{
        const n=stats.values[key];
        return <div key={key}><dt>{statFields[key]}</dt><dd>应到 {n.expected||"—"} · 实到 {n.actual||"—"} · {n.rate||"—"}</dd></div>;
      })}</dl>
      {referenceOnly?<p className="muted">按半日和全天统计。校区报告中的各时段人数由老师核对填写。</p>:
      <button type="button" className="secondary" disabled={stats.needsReview||!Object.values(stats.values).some(row=>row.expected||row.actual)}
        onClick={()=>{
          if(Object.values(value.attendance).some(row=>row.expected||row.actual||row.rate)&&
            !window.confirm("用当前出勤统计建议替换已填数据？"))return;
          onChange({attendance:stats.values,attendanceRefs:stats.refs});
        }}>采用出勤统计建议</button>}
    </div>}
    {!referenceOnly&&<>{(Object.keys(statFields) as (keyof typeof statFields)[]).map(key=><fieldset className="report-inline" key={key}>
      <legend>{statFields[key]}</legend>
      {(Object.keys(labels) as (keyof typeof labels)[]).map(field=><label key={field}>{labels[field]}
        <input maxLength={20} value={value.attendance[key][field]} onChange={event=>onChange({
          attendance:{...value.attendance,[key]:{...value.attendance[key],[field]:event.target.value}},
        })}/></label>)}
    </fieldset>)}
    <div className="report-fields"><label>今日课消<input maxLength={30} value={value.todayLessons} onChange={event=>onChange({todayLessons:event.target.value})}/></label>
      <label>当月总课消<input maxLength={30} value={value.monthLessons} onChange={event=>onChange({monthLessons:event.target.value})}/></label></div></>}
  </details>;
}
export function ReportFields({date,value,settings,facts,personalShift,onChange,onSaveCombination}:{date:string;value:ReportDraft;settings:ReportSettings;
  facts?:ReportFacts;personalShift?:PersonalShift;onChange:(patch:Partial<ReportDraft>)=>void;onSaveCombination:(slot:ReportSlot)=>void}){
  const [split,setSplit]=useState<{slotId:string;cut:string}>(),[segmentNotice,setSegmentNotice]=useState("");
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
    const hasUserData=slots.some(slot=>slot.items.length||slot.heads?.expected||slot.heads?.actual);
    const old= newReportDraft(date,settings,value.type,value.shiftPreset).slots;
    const stillDefault=old.length===slots.length&&slots.every((slot,i)=>slot.time===old[i].time&&slot.half===old[i].half);
    onChange({type,templateVersion:reportLayoutVersion(type),...(!hasUserData&&stillDefault?{slots:newReportDraft(date,settings,type,value.shiftPreset).slots}:{})});
  };
  const hasHeads=(slot:ReportSlot)=>Boolean(slot.heads?.expected||slot.heads?.actual);
  function applyPersonalShift(shift:PersonalShift){
    const proposed=reportShiftSlots(shift),baseline=newReportDraft(date,settings,value.type,value.shiftPreset).slots;
    const untouched=slots.every((slot,i)=>!slot.items.length&&!hasHeads(slot)&&(!slot.time||slot.time===baseline[i]?.time))&&
      slots.length<=Math.max(1,baseline.length);
    if(untouched){
      onChange({shiftPreset:shift,slots:proposed});setSegmentNotice("已应用班次时段预设。");return;
    }
    const additions=proposed.filter(slot=>{
      const next=reportTimeBounds(slot.time)!;
      return !slots.some(existing=>{
        const bounds=reportTimeBounds(existing.time);
        return bounds?bounds[0]<next[1]&&next[0]<bounds[1]:existing.time===slot.time;
      });
    });
    if(slots.length+additions.length>16){setSegmentNotice("时段过多，请保留需要的时段后重试。");return;}
    if(!window.confirm("保留现有时段和正文，补入不重叠的新预设时段？"))return;
    onChange({shiftPreset:shift,slots:[...slots,...additions.map(slot=>({...slot,id:crypto.randomUUID()}))]});
    setSegmentNotice(additions.length?"已保留原时段并补入新预设。":"已保留当前时段和正文。");
  }
  const summaryDraft=reportSummaryDraft(slots);
  const nextWeekAvailable=value.type==="branch"||weekday(date)===0;
  return <>
    <div className="report-fields report-basics">
      <label>日报模板<select value={value.type} onChange={event=>switchType(event.target.value as ReportType)}>
        {Object.entries(reportTypes).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>月份周次<input maxLength={50} value={value.monthWeek} onChange={event=>onChange({monthWeek:event.target.value})}/></label>
      <label>带生人数<input maxLength={20} inputMode="numeric" value={value.studentCount} onChange={event=>onChange({studentCount:event.target.value})}/></label>
    </div>
    {personalShift!==undefined&&<div className="report-fields report-shift-row">
      <p className="muted">当天个人班次：{personalShiftLabels[personalShift]}</p>
      <label>班次预设<select value={value.shiftPreset??""} onChange={event=>{
        if(event.target.value)applyPersonalShift(event.target.value as PersonalShift);
      }}>
        <option value="">自定时段</option>
        {Object.entries(personalShiftLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      {value.shiftPreset!==personalShift&&<button type="button" className="secondary" onClick={()=>applyPersonalShift(personalShift)}>采用当天班次</button>}
    </div>}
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
        {value.type==="weekday"&&personalShift===undefined&&<button type="button" className="secondary" onClick={usePreset} disabled={slots.length>13}>加入周内时段预设</button>}
        <button type="button" className="secondary" onClick={addSlot} disabled={slots.length>=16}>添加时间段</button></div></header>
      {segmentNotice&&<p role="status" className="muted">{segmentNotice}</p>}
      {slots.map((slot,index)=>{
        const setItems=(items:ReportItem[])=>updateSlot(slot.id,{items});
        const hasHalf=value.type!=="weekday"&&value.type!=="branch";
        const order=hasHalf?slots.filter(row=>row.half===slot.half):slots;
        const position=order.indexOf(slot);
        const moveSlot=(delta:number)=>{
          const adjacent=order[position+delta];
          if(!adjacent)return;
          const other=slots.indexOf(adjacent),next=[...slots];
          [next[index],next[other]]=[next[other],next[index]];
          onChange({slots:next});
        };
        const next=slots[index+1],merge=next&&(!hasHalf||slot.half===next.half)?mergeReportSlots(slot,next):null;
        return <div className="report-time-slot" key={slot.id}>
          <div className="report-slot-header">
            <label>时间段 {index+1}<input value={slot.time} maxLength={32} placeholder="如 9:00-12:00"
              onChange={event=>updateSlot(slot.id,{time:event.target.value})}/></label>
            {hasHalf&&<label>半日<select value={slot.half} onChange={event=>updateSlot(slot.id,{half:event.target.value as ReportSlot["half"]})}>
              <option value="am">上午</option><option value="pm">下午</option></select></label>}
            <div className="report-actions"><OrderButtons label={"时间段 "+(index+1)} index={position} length={order.length} move={moveSlot}/>
              <button type="button" className="secondary" aria-label={"删除时间段 "+(index+1)} onClick={()=>{
                if(slot.items.length&&!window.confirm("删除该时段及其中的事项？"))return;
                onChange({slots:slots.filter(row=>row.id!==slot.id)});
              }}>删除时间段</button></div>
          </div>
          <div className="report-actions report-segment-actions">
            <button type="button" className="secondary" disabled={!reportTimeBounds(slot.time)||slots.length>=16}
              onClick={()=>{setSplit({slotId:slot.id,cut:""});setSegmentNotice("");}}>拆分时段</button>
            {merge&&<button type="button" className="secondary" onClick={()=>{
              if((hasHeads(slot)||hasHeads(next))&&!window.confirm("合并需要重新核对人数。两段原人数将留空，请先抄录后继续。"))return;
              onChange({slots:[...slots.slice(0,index),merge,...slots.slice(index+2)]});
              setSplit(undefined);setSegmentNotice("已合并相邻时段，原有事项按顺序保留。");
            }}>与下一段合并</button>}
          </div>
          {split?.slotId===slot.id&&<div className="report-fields report-segment-actions">
            <label>拆分点<input type="time" value={split.cut} onChange={e=>setSplit({...split,cut:e.target.value})}/></label>
            <button type="button" className="secondary" onClick={()=>{
              const parts=splitReportSlot(slot,split.cut,crypto.randomUUID());
              if(!parts){setSegmentNotice("拆分点须在时段开始与结束之间。");return;}
              if(hasHeads(slot)&&!window.confirm("拆分需要重新核对人数。原人数将留空，请先抄录后继续。"))return;
              onChange({slots:[...slots.slice(0,index),...parts,...slots.slice(index+1)]});setSplit(undefined);
              setSegmentNotice("已拆分时段，原有事项保留在前一段。");
            }}>确认拆分</button>
            <button type="button" className="secondary" onClick={()=>setSplit(undefined)}>取消拆分</button>
          </div>}
          {value.type==="branch"&&<div className="report-fields report-slot-heads">
            {(["expected","actual"] as const).map(field=><label key={field}>{labels[field]}
              <input inputMode="numeric" maxLength={20} aria-label={"时段 "+(index+1)+" "+labels[field]} value={slot.heads?.[field]??""}
                onChange={event=>updateSlot(slot.id,{heads:{expected:"",actual:"",...slot.heads,[field]:event.target.value}})}/></label>)}</div>}
          <ol className="report-items">{slot.items.map((item,itemIndex)=><li key={item.id}>
            <textarea aria-label={"时段 "+(index+1)+" 事项 "+(itemIndex+1)} rows={2} maxLength={3000}
              value={item.text} onChange={event=>setItems(slot.items.map((row,i)=>i===itemIndex?{...row,text:event.target.value}:row))}/>
            <div className="report-actions">
              <label className="report-item-category">类别<select value={reportItemCategory(item)}
                onChange={event=>setItems(slot.items.map((row,i)=>i===itemIndex?{...row,category:event.target.value as ReportTemplateItem["category"]}:row))}>
                {reportCategories.map(category=><option key={category}>{category}</option>)}</select></label>
              {item.ref&&<span className="muted">{reportSourceLabels[item.ref.kind]}{item.state==="review"?" · 待核对":""}</span>}
              {item.state==="review"&&<button type="button" className="secondary" disabled={!item.text.trim()}
                onClick={()=>setItems(slot.items.map((row,i)=>i===itemIndex?{...row,state:"ready"}:row))}>核对并纳入正文</button>}
              <OrderButtons label={"事项 "+(itemIndex+1)} index={itemIndex} length={slot.items.length} move={delta=>setItems(moveReportRow(slot.items,itemIndex,delta))}/>
              <button type="button" className="secondary" aria-label={"删除事项 "+(itemIndex+1)}
                onClick={()=>setItems(slot.items.filter((_,i)=>i!==itemIndex))}>删除事项</button>
            </div>
          </li>)}</ol>
          <div className="report-actions"><button type="button" className="secondary" disabled={slot.items.length>=32}
            onClick={()=>setItems([...slot.items,{id:crypto.randomUUID(),state:"ready",text:""}])}>添加工作事项</button>
            <button type="button" className="secondary" disabled={!slot.time.trim()||!reusableReportItems(slot).length}
              onClick={()=>onSaveCombination(slot)}>保存通用事项为组合</button></div>
        </div>;
      })}
    </section>
    {(value.type==="weekend"||facts&&[0,6].includes(weekday(date)))&&<ReportAttendanceFields value={value} stats={facts?.statistics} onChange={onChange}/>}
    <div className="report-section report-reflection">
      <button type="button" className="secondary" disabled={!summaryDraft||summaryDraft.length>5000} onClick={()=>{
        if(!value.summary||window.confirm("用已核对事项生成分类总结草稿？现有总结正文会被替换。"))onChange({summary:summaryDraft});
      }}>按已核对事项生成总结草稿</button>
      <label>今日总结<textarea rows={3} maxLength={5000} value={value.summary} onChange={event=>onChange({summary:event.target.value})}/></label>
      <label>{nextWeekAvailable&&value.nextWeek?"下周计划":"明日计划"}<textarea rows={3} maxLength={5000} value={value.plan} onChange={event=>onChange({plan:event.target.value})}/></label>
      {!value.plan&&<button type="button" className="secondary" onClick={()=>onChange({plan:"休息",nextWeek:false})}>填入明日休息</button>}
      {nextWeekAvailable&&<label className="report-check"><input type="checkbox" checked={value.nextWeek}
        onChange={event=>onChange({nextWeek:event.target.checked})}/>用「下周计划」标题</label>}
    </div>
    {value.type==="branch"&&<section className="report-section" aria-label="课消与出勤率">
      <h3>课消与出勤率</h3>
      <p className="muted">四个时段人数分别登记，全天人数按学生去重，不累计时段人数。出勤率和课消按核定口径填写。</p>
      {facts&&<p className="muted">半日分组的去重人数参考：应到 {facts.statistics.values.day.expected||"—"}，实到 {facts.statistics.values.day.actual||"—"}。</p>}
      {facts?.statistics.needsReview&&<p className="notice pending">分组出勤有冲突或超出预计，须人工核对。</p>}
      <div className="report-fields">
        <label>今日课消<input maxLength={30} value={value.todayLessons} onChange={e=>onChange({todayLessons:e.target.value})}/></label>
        <label>出勤率（人工核对）<input maxLength={20} value={value.branchRate??""}
          onChange={e=>onChange({branchRate:e.target.value})}/></label>
        <label>截止目前课消总计<input maxLength={30} value={value.branchLessonTotal??""}
          onChange={e=>onChange({branchLessonTotal:e.target.value})}/></label>
      </div>
    </section>}
  </>;
}

export function ReportReferences({api,date,students,settings,facts,factsError,loading,onLoad,slots,onInsert,onManageStudent,onUseCombination}:{
  api:WorkspaceApi;date:string;students:Student[];settings:ReportSettings;facts?:ReportFacts;factsError:string;loading:boolean;onLoad:()=>void;
  slots:ReportSlot[];onInsert:(target:string,candidate:ReportCandidate,review:boolean)=>void;
  onManageStudent:(id:string)=>void;onUseCombination:(target:string,combo:ReportCombination)=>void;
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
        {(Object.keys(reportSourceLabels) as ReportCandidate["ref"]["kind"][]).filter(x=>facts.candidates.some(row=>row.ref.kind===x))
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
      <ul className="report-candidate-list">{settings.items.filter(row=>!row.studentId&&row.enabled&&(!category||category===row.category)).map(row=><li key={row.id}>
        <div><strong>{row.text}</strong><small>{row.category}</small></div>
        <button type="button" className="secondary" onClick={()=>insert({text:row.text,status:"待核对",
          ref:{kind:"library",id:row.id,revision:String(settings.revision),studentIds:[]},category:row.category},true)}>插入待核对事项</button></li>)}</ul>
      {!settings.items.some(row=>!row.studentId&&row.enabled&&(!category||category===row.category))&&<p className="muted">可在本机设置中启用常用事项。</p>}
      {Boolean(settings.combinations?.length)&&<ul className="report-candidate-list">{settings.combinations?.map(combo=><li key={combo.id}>
        <div><strong>{combo.title}</strong><small>{combo.time} · {combo.items.length} 项</small></div>
        <button type="button" className="secondary" onClick={()=>onUseCombination(slot,combo)}>插入工作组合</button></li>)}</ul>}
    </section>
    <section aria-label="学生句式及历史参考">
      <h3>学生句式及历史参考</h3>
      <label>选择学生（可多选）<select multiple size={Math.min(Math.max(students.length,2),5)} value={picked}
        onChange={event=>{setPicked(Array.from(event.target.selectedOptions,o=>o.value));setHistory(undefined);setHistoryError("");}}>
        <ReportStudentOptions students={students}/></select></label>
      <label>句式<select value={sentence} onChange={event=>setSentence(event.target.value)}>{sentences.map(item=><option key={item}>{item}</option>)}</select></label>
      {sentence.includes("［内容］")&&<label>学科或知识点<input maxLength={80} value={topic} onChange={event=>setTopic(event.target.value)}/></label>}
      {chosen.length>1&&<p className="muted">每位选中学生分别建立一条待核对事项。</p>}
      <div className="report-actions"><button type="button" className="secondary" disabled={!chosen.length} onClick={()=>{
        for(const student of chosen)insert({text:sentence.replace("［学生］",student.alias).replace("［内容］",topic.trim()||"［待填内容］"),
          status:"待核对",category:"学科辅导",ref:{kind:"library",id:"sentence-"+sentences.indexOf(sentence),revision:"1",studentIds:[student.id]}},true);
      }}>插入学生句式</button>
      <button type="button" className="secondary" disabled={chosen.length!==1||reading} onClick={()=>void findHistory()}>查看所选学生历史参考</button>
      <button type="button" className="secondary" disabled={chosen.length!==1} onClick={()=>onManageStudent(chosen[0].id)}>维护该学生快捷事项</button></div>
      <ul className="report-candidate-list">{settings.items.filter(row=>row.enabled&&row.studentId&&picked.includes(row.studentId)).map(row=><li key={row.id}>
        <div><strong>{row.text}</strong><small>{studentMap.get(row.studentId!)?.alias} · {row.usage==="clue"?"观察线索待核对":"快捷句式"}</small></div>
        <button type="button" className="secondary" onClick={()=>insert({text:row.text,status:"待核对",category:row.category,
          ref:{kind:"library",id:row.id,revision:String(settings.revision),studentIds:[row.studentId!]}},true)}>插入学生快捷事项</button></li>)}</ul>
      {historyError&&<p role="alert">{historyError}</p>}
      {history&&history.student===chosen[0]?.id&&(["history","learning"] as const).map(kind=><div key={kind}>
        <h3>{kind==="history"?"近期本人日报事项":"近期学习登记与教师干预"}</h3>
        {history.rows.some(row=>row.ref.kind===kind)?<ul className="report-candidate-list">{history.rows.filter(row=>row.ref.kind===kind).map(row=><li key={row.ref.id}>
          <div><strong>{row.text}</strong><small>{row.status}{row.detail&&" · "+row.detail}</small></div>
          <button type="button" className="secondary" onClick={()=>insert(row,true)}>参考此项</button></li>)}</ul>:
          <p className="muted">暂无可供选择的记录。</p>}</div>)}
    </section>
  </details>;
}
