import {useEffect,useRef,useState} from "react";
import type {Student,WorkspaceApi} from "./contracts";
import {newReportDraft,newReportSlot,renderReportBody,reportBodyLimit,reportShiftSlots,reportTypes,useReportStructure,validReportDate,
  confirmedReportItems,reportItemCategory,reusableReportItems,type ReportCombination,type ReportReference,type ReportSlot,
  type ReportCandidate,type ReportDay,type ReportDraft,type ReportFacts,type ReportItem,type ReportListing,
  type ReportRevision,type ReportSave,type ReportSettings} from "./daily-report-model";
import {ReportFields,ReportReferences,ReportSettingsFields} from "./DailyReportFields";
import {DailyReportReferencePanel,type ReferenceEdit} from "./DailyReportReferencePanel";
import {shanghaiParts} from "./schedule-calendar";
import type {PersonalShift} from "./personal-work-model";
import {hoursDisplay} from "./course-hours-model";
import "./daily-report.css";

type Editor={draft:ReportDraft;manualBody:string|null;origin:ReportRevision["origin"]};
const today=()=>shanghaiParts(Date.now()).date;
const dateTime=(time:number)=>{const value=shanghaiParts(time);return value.date+" "+value.time;};
const stateLabel={draft:"草稿",confirmed:"已确认"};
const sameRef=(a:ReportItem,b:ReportCandidate)=>a.ref?.kind===b.ref.kind&&a.ref.id===b.ref.id;
function fromSaved(saved:ReportRevision):Editor{
  return {draft:saved.draft,manualBody:saved.origin==="pasted"||saved.body!==renderReportBody(saved.date,saved.draft)?saved.body:null,origin:saved.origin};
}

export function DailyReportPanel({api,students,visible,personalEnabled=false}:{api:WorkspaceApi;students:Student[];
  visible:boolean;personalEnabled?:boolean}){
  const [date,setDate]=useState(today),[tab,setTab]=useState<"write"|"history"|"settings"|"references">("write");
  const [day,setDay]=useState<{date:string;value:ReportDay}>(),[editor,setEditor]=useState<Editor>();
  const [activeShift,setActiveShift]=useState<{date:string;shift:PersonalShift}>();
  const [settingsEdit,setSettingsEdit]=useState<ReportSettings>(),[dirty,setDirty]=useState(false);
  const [libraryStudent,setLibraryStudent]=useState("");
  const [referenceEdit,setReferenceEdit]=useState<ReferenceEdit>(),[referenceRefresh,setReferenceRefresh]=useState(0);
  const [notice,setNotice]=useState(""),[error,setError]=useState(""),[dayError,setDayError]=useState(""),[reload,setReload]=useState(0);
  const [saving,setSaving]=useState(false),[pending,setPending]=useState<ReportSave>();
  const running=useRef(false);
  const [facts,setFacts]=useState<ReportFacts>(),[factsError,setFactsError]=useState(""),[loadingFacts,setLoadingFacts]=useState(false);
  const factsSequence=useRef(0);
  const [recent,setRecent]=useState<ReportRevision|null>(),[readingRecent,setReadingRecent]=useState(false);
  const recentSequence=useRef(0);
  const [range,setRange]=useState(()=>({from:today().slice(0,8)+"01",to:today()}));
  const [archive,setArchive]=useState<ReportListing[]>(),[historyError,setHistoryError]=useState(""),[archiveRefresh,setArchiveRefresh]=useState(0);
  const [viewing,setViewing]=useState<{date:string;revisions:ReportRevision[];revision:number}>();
  const viewingSequence=useRef(0);
  const value=day?.date===date?day.value:undefined;
  const shift=activeShift?.date===date?activeShift.shift:value?.shift;
  const latest=value?.history[0];
  const body=editor?(editor.manualBody??renderReportBody(date,editor.draft)):(latest?.body??"");
  const course=value?.courseHours;
  const courseLine=course?"课包已确认课消："+hoursDisplay(course.dayMs)+"（当日） · "+hoursDisplay(course.monthMs)+"（当月）"+
    (course.monthReviewCount?"，含待复核 "+(course.dayReviewCount??0)+" 笔（当日）／"+course.monthReviewCount+" 笔（当月）":""):"";
  const canEdit=Boolean(value&&editor);
  const locked=Boolean(pending||saving);
  const reviewItems=editor?.draft.slots.flatMap(slot=>slot.items).filter(item=>item.state==="review").length??0;

  useEffect(()=>{
    if(!dirty&&!settingsEdit&&!referenceEdit&&!pending)return;
    const prevent=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=false;};
    window.addEventListener("beforeunload",prevent);
    return()=>window.removeEventListener("beforeunload",prevent);
  },[dirty,settingsEdit,referenceEdit,pending]);

  useEffect(()=>{
    let alive=true;
    if(!value&&!visible)return;
    if(!value){
      api.reportDay(date).then(result=>{
        if(!alive)return;
        if(!result.ok){setDayError(result.message);return;}
        const next=result.value.history[0];
        setDay({date,value:result.value});setSettingsEdit(undefined);
        setEditor(next?(next.state==="draft"?fromSaved(next):undefined):
          {draft:newReportDraft(date,result.value.settings,undefined,result.value.shift),manualBody:null,origin:"composed"});
      }).catch(()=>{if(alive)setDayError("无法读取本机日报。");});
    }
    return()=>{alive=false;};
  },[api,date,visible,value,reload]);
  useEffect(()=>{
    if(!visible||!value?.courseHours)return;
    let current=true;
    void api.reportDay(date).then(result=>{
      if(current&&result.ok)setDay(previous=>previous?.date===date?
        {...previous,value:{...previous.value,courseHours:result.value.courseHours}}:previous);
    }).catch(()=>undefined);
    return()=>{current=false;};
  },[api,date,visible]);
  useEffect(()=>{
    if(!visible||!personalEnabled)return;
    let active=true;
    setFacts(undefined);setFactsError("");
    void api.personalDay(date).then(result=>{if(active&&result.ok)setActiveShift({date,shift:result.value.shift});})
      .catch(()=>undefined);
    return()=>{active=false;};
  },[api,date,visible,personalEnabled]);
  useEffect(()=>{
    if(activeShift?.date!==date||latest||dirty)return;
    const actual=activeShift.shift;
    setEditor(current=>current&&current.manualBody===null&&current.draft.shiftPreset!==actual?
      {...current,draft:{...current.draft,shiftPreset:actual,slots:reportShiftSlots(actual)}}:current);
  },[activeShift,date,latest,dirty]);

  useEffect(()=>{
    if(!visible||tab!=="history"||!range.from||!range.to)return;
    let alive=true;
    setArchive(undefined);setHistoryError("");
    api.reportList(range.from,range.to).then(result=>{
      if(alive){if(result.ok)setArchive(result.value);else setHistoryError(result.message);}
    }).catch(()=>{if(alive)setHistoryError("无法读取日报历史。");});
    return()=>{alive=false;};
  },[api,visible,tab,range.from,range.to,archiveRefresh]);

  useEffect(()=>{
    if(!visible||!value||tab!=="write"||facts||loadingFacts||factsError||!canEdit)return;
    void loadFacts();
  },[visible,value,tab,facts,loadingFacts,factsError,canEdit]);

  async function loadFacts(){
    const seq=++factsSequence.current;
    setLoadingFacts(true);setFactsError("");
    try{
      const result=await api.reportFacts(date);
      if(seq!==factsSequence.current)return;
      if(result.ok)setFacts(result.value);else setFactsError(result.message);
    }catch{
      if(seq===factsSequence.current)setFactsError("无法读取当天事实，可继续手工整理。");
    }finally{
      if(seq===factsSequence.current)setLoadingFacts(false);
    }
  }

  function clearAndLoad(target:string){
    factsSequence.current++;recentSequence.current++;
    setDate(target);setDay(undefined);setEditor(undefined);setSettingsEdit(undefined);setReferenceEdit(undefined);setDirty(false);
    setNotice("");setError("");setDayError("");setFacts(undefined);setFactsError("");setLoadingFacts(false);
    setRecent(undefined);setReadingRecent(false);setReload(r=>r+1);
  }
  function changeDate(target:string){
    if(locked||!validReportDate(target))return;
    if(target!==date){
      if((dirty||settingsEdit||referenceEdit)&&!window.confirm("切换日期会放弃未保存的日报、参考原文或设置。继续？"))return;
      clearAndLoad(target);
    }
    setTab("write");
  }
  function update(patch:Partial<ReportDraft>){
    setNotice("");
    setEditor(current=>current&&({...current,draft:{...current.draft,...patch}}));
    if(patch.type&&editor&&patch.type!==editor.draft.type){recentSequence.current++;setRecent(undefined);setReadingRecent(false);}
    setDirty(true);
  }
  function insert(target:string,candidate:ReportCandidate,review:boolean){
    if(locked||!editor)return;
    const slot=editor.draft.slots.find(row=>row.id===target)??editor.draft.slots[0];
    if(slot&&slot.items.length>=32){setError("当前时段最多保存 32 条事项，请选用其他时段。");return;}
    if(candidate.ref.kind!=="library"&&editor.draft.slots.some(slot=>slot.items.some(item=>sameRef(item,candidate)))){
      setNotice("这一来源已选入日报。");return;
    }
    const item:ReportItem={id:crypto.randomUUID(),text:candidate.text,state:review?"review":"ready",ref:candidate.ref,
      ...(candidate.category?{category:candidate.category}:{})};
    const fallback=newReportSlot(crypto.randomUUID());
    setEditor(current=>{
      if(!current)return current;
      const slots=current.draft.slots.length?current.draft.slots:[fallback];
      const slot=slots.find(row=>row.id===target)??slots[0];
      if(slot.items.length>=32||(candidate.ref.kind!=="library"&&slots.some(row=>row.items.some(item=>sameRef(item,candidate)))))return current;
      return {...current,draft:{...current.draft,slots:slots.map(row=>row.id===slot.id?{...row,items:[...row.items,item]}:row)}};
    });
    setDirty(true);setNotice(review?"已加入待核对事项。":"已加入所选时段。");
  }
  function storeCombination(slot:ReportSlot){
    const current=settingsEdit??value?.settings;
    if(!current)return;
    const groups=current.combinations??[];
    const items=reusableReportItems(slot)
      .map(item=>({category:reportItemCategory(item),text:item.text}));
    if(groups.length>=30||items.length>24||items.some(item=>item.text.length>800)){
      setError("组合最多保存 24 项，每项最多 800 字。请在本机设置精简组合。");return;
    }
    if(!items.length||!slot.time.trim())return;
    setSettingsEdit({...current,combinations:[...groups,{id:crypto.randomUUID(),title:slot.time+" 通用事项",time:slot.time,items}]});
    setLibraryStudent("");setTab("settings");setNotice("已建立时段组合草稿，请保存本机设置。");
  }
  function useCombination(target:string,combo:ReportCombination){
    if(!editor||locked||!value)return;
    const slots=editor.draft.slots.length?editor.draft.slots:[newReportSlot(crypto.randomUUID())];
    const slot=slots.find(row=>row.id===target)??slots[0];
    if(slot.items.length+combo.items.length>32){setError("当前时段剩余空间不足，请换一个时段。");return;}
    const items=combo.items.map((entry,i):ReportItem=>({...entry,id:crypto.randomUUID(),state:"review",
      ref:{kind:"library",id:combo.id+"/"+i,revision:String(value.settings.revision),studentIds:[]}}));
    update({slots:slots.map(row=>row.id===slot.id?{...row,time:row.time||combo.time,items:[...row.items,...items]}:row)});
    setNotice("已加入待核对工作组合。");
  }
  function addReferenceShortcut(source:ReportReference,studentId:string,text:string,usage:"clue"|"phrase"){
    const current=settingsEdit??value?.settings;
    if(!current)return;
    if(current.items.length>=80){setError("常用事项数量已满，请在本机设置整理后重试。");return;}
    setSettingsEdit({...current,items:[...current.items,{id:crypto.randomUUID(),category:"学科辅导",studentId,text,usage,enabled:true,
      source:{kind:source.referenceKind,id:source.id,revision:"1",studentIds:[studentId]}}]});
    setLibraryStudent(studentId);setTab("settings");setNotice("已加入本机设置草稿，请核对并保存。");
  }
  async function submit(input:ReportSave){
    if(running.current)return;
    running.current=true;setSaving(true);setNotice("");setError("");
    try{
      const response=await api.reportSave(input);
      if(!response.ok){
        setPending(response.code==="unknown"?input:undefined);setError(response.message);return;
      }
      setPending(undefined);
      const saved=response.value;
      if("referenceKind" in saved){
        setReferenceEdit(undefined);setReferenceRefresh(r=>r+1);setNotice("已单独保存参考原文。");
      }else if("body" in saved){
        setDay(previous=>previous&&({...previous,value:{...previous.value,history:
          [...previous.value.history.filter(row=>row.revision!==saved.revision),saved].sort((a,b)=>b.revision-a.revision)}}));
        setEditor(saved.state==="confirmed"?undefined:fromSaved(saved));setDirty(false);
        setArchiveRefresh(v=>v+1);setNotice(saved.state==="confirmed"?"已确认留档。":"草稿已保存。");
      }else{
        setDay(previous=>previous&&({...previous,value:{...previous.value,settings:saved}}));
        setSettingsEdit(undefined);
        if(!latest&&!dirty)setEditor(current=>current&&({...current,draft:{...current.draft,identity:{...saved.identity},settingsRevision:saved.revision}}));
        setNotice("本机日报设置已保存。");
      }
    }catch{
      setPending(input);setError("暂无法确认保存结果。请用原请求核对，当前输入仍保留。");
    }finally{setSaving(false);running.current=false;}
  }
  function save(state:ReportRevision["state"]){
    if(!editor||locked||!value)return;
    if(body.length>reportBodyLimit){setError("日报正文超过 "+reportBodyLimit+" 字，请精简后保存。");return;}
    if(state==="confirmed"&&reviewItems){setError("请先核对或移除所有待核对事项。");return;}
    if(state==="confirmed"&&editor.origin!=="pasted"&&Object.values(editor.draft.identity).some(field=>!field.trim())){
      setError("请补全本次汇报身份，再确认留档。");return;
    }
    void submit({kind:"report",date,state,requestId:crypto.randomUUID(),expectedRevision:latest?.revision??0,
      draft:editor.draft,body,origin:editor.origin});
  }
  async function copy(text:string){
    try{
      const result=await api.reportCopy(text);
      if(result.ok){setNotice("已复制全文。");setError("");}else setError(result.message);
    }catch{setError("无法复制全文，请重试。");}
  }
  async function findRecent(){
    if(!editor)return;
    const seq=++recentSequence.current;
    setReadingRecent(true);setError("");
    try{
      const result=await api.reportRecent(date,editor.draft.type);
      if(seq!==recentSequence.current)return;
      if(result.ok)setRecent(result.value);else setError(result.message);
    }catch{if(seq===recentSequence.current)setError("无法读取最近同类日报。");}
    finally{if(seq===recentSequence.current)setReadingRecent(false);}
  }
  async function viewDate(dayDate:string){
    const seq=++viewingSequence.current;
    setHistoryError("");setViewing(undefined);
    try{
      const result=await api.reportDay(dayDate);
      if(seq!==viewingSequence.current)return;
      if(!result.ok){setHistoryError(result.message);return;}
      const revisions=result.value.history;
      const revision=(revisions.find(row=>row.state==="confirmed")??revisions[0])?.revision;
      if(revision)setViewing({date:dayDate,revisions,revision});else setHistoryError("该日期尚未保存日报。");
    }catch{if(seq===viewingSequence.current)setHistoryError("无法读取该日日报。");}
  }

  function insertStructure(previous:ReportRevision){
    if(!editor||!value)return;
    if(editor.manualBody!==null){setError("当前使用人工正文。请先切回结构化正文再套用时段。");return;}
    if(editor.draft.slots.some(slot=>slot.items.length)&&!window.confirm("沿用历史时段会替换当前时段及已选事项。继续？"))return;
    update({slots:useReportStructure(date,value.settings,previous.draft).slots});
    setNotice("已沿用历史时段。");
  }
  const viewed=viewing?.revisions.find(row=>row.revision===viewing.revision);
  const configured=settingsEdit??value?.settings;
  return <section className="schedule-page daily-report" aria-labelledby="report-title"
    data-profile-switch-draft={dirty||settingsEdit||referenceEdit||locked?"":undefined}>
    <header className="schedule-heading"><div><h1 id="report-title">每日日报</h1><p className="muted">按上海日期整理工作汇报并在本机留档。</p></div>
      <label>日报日期<input type="date" value={date} disabled={locked} onChange={event=>changeDate(event.target.value)}/></label></header>
    <nav className="report-tabs" aria-label="日报功能">{([["write","编辑日报"],["history","日报历史"],["references","交接与公司参考"],["settings","本机设置"]] as const).map(([key,label])=>
      <button type="button" className="secondary" key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{label}</button>)}</nav>
    {error&&<p className="notice failure" role="alert">{error}</p>}
    {notice&&<p className="notice success" role="status">{notice}</p>}
    {pending&&<div className="report-inline-note"><button type="button" disabled={saving} onClick={()=>void submit(pending)}>核对原保存请求</button></div>}
    {!value&&tab!=="history"&&(dayError?<p role="alert">{dayError} <button type="button" className="secondary"
      onClick={()=>{setDayError("");setReload(v=>v+1);}}>重新读取</button></p>:<p role="status">正在读取日报…</p>)}
    {tab==="settings"&&configured&&<fieldset className="panel report-settings" disabled={locked}>
      <legend>本机身份与常用事项</legend>
      <ReportSettingsFields value={configured} onChange={setSettingsEdit} students={students} studentId={libraryStudent} onStudent={setLibraryStudent}/>
      <div className="report-actions">
        <button type="button" disabled={!settingsEdit} onClick={()=>void submit({kind:"settings",requestId:crypto.randomUUID(),
          expectedRevision:configured.revision,identity:configured.identity,items:configured.items,combinations:configured.combinations})}>保存本机设置</button>
        {settingsEdit&&<button type="button" className="secondary" onClick={()=>setSettingsEdit(undefined)}>放弃设置修改</button>}
      </div>
    </fieldset>}
    {tab==="references"&&<DailyReportReferencePanel api={api} date={date} students={students} locked={locked} refresh={referenceRefresh}
      draft={referenceEdit} onDraft={setReferenceEdit} onSave={draft=>void submit({...draft,kind:"reference",requestId:crypto.randomUUID(),expectedRevision:0})}
      onCopy={text=>void copy(text)} onShortcut={addReferenceShortcut}/>}
    {tab==="history"&&<>
      <div className="report-fields panel"><label>起始日<input type="date" value={range.from}
        onChange={event=>setRange({...range,from:event.target.value})}/></label>
      <label>结束日<input type="date" value={range.to} onChange={event=>setRange({...range,to:event.target.value})}/></label>
        <button type="button" className="secondary" onClick={()=>changeDate(date)}>返回当前日期</button></div>
      {historyError&&<p role="alert">{historyError}</p>}
      {!archive&&range.from&&range.to&&!historyError&&<p role="status">正在读取历史…</p>}
      {archive?.length===0&&<p className="muted">这段时间尚未留存日报。</p>}
      <div className="report-history">
        {archive&&archive.length>0&&<ul className="report-candidate-list">{archive.map(row=><li key={row.date}>
          <div><strong>{row.date}</strong><small>本人日报 · {reportTypes[row.type]} · {stateLabel[row.state]} · 第 {row.revision} 版</small></div>
          <button type="button" className="secondary" onClick={()=>void viewDate(row.date)}>查看全文</button></li>)}</ul>}
        {viewed&&viewing&&<section className="panel report-history-body">
          <div className="report-heading"><h3>{viewed.date} · {stateLabel[viewed.state]}</h3>
            <button type="button" onClick={()=>void copy(viewed.body)} disabled={!viewed.body.trim()}>复制历史全文</button></div>
          <label>留档版本<select value={viewing.revision} onChange={event=>setViewing({...viewing,revision:Number(event.target.value)})}>
            {viewing.revisions.map(row=><option key={row.revision} value={row.revision}>第 {row.revision} 版 · {stateLabel[row.state]} · {dateTime(row.confirmedAt??row.savedAt)}</option>)}</select></label>
          <pre className="report-paper">{viewed.body}</pre>
          <button type="button" className="secondary" disabled={locked} onClick={()=>changeDate(viewed.date)}>打开此日日报</button>
        </section>}
      </div>
    </>}
    {tab==="write"&&value&&<>
      <div className="report-status">
        <strong>{latest?stateLabel[latest.state]:"尚未保存"}</strong>
        {latest&&<span>第 {latest.revision} 版 · {dateTime(latest.confirmedAt??latest.savedAt)}</span>}
        {editor&&latest?.state==="confirmed"&&<span>正在准备修订</span>}
        {reviewItems>0&&<span>{reviewItems} 项待核对</span>}
        {!editor&&latest&&<button type="button" className="secondary" disabled={locked} onClick={()=>{setEditor(fromSaved(latest));setNotice("");}}>修订已确认日报</button>}
      </div>
      <div className="report-layout" data-editing={canEdit}>
        {editor&&<fieldset className="report-editor" disabled={locked} aria-label="结构化编辑">
          <ReportFields date={date} value={editor.draft} settings={value.settings} facts={facts} onChange={update}
            personalShift={shift} onSaveCombination={storeCombination}/>
          {course&&<section className="report-section" aria-label="课包课消参考">
            <p>{courseLine}</p><div className="report-actions">
              <button type="button" className="secondary" onClick={()=>void copy(courseLine)}>复制课包数据</button>
              {editor.origin!=="pasted"&&<button type="button" className="secondary" disabled={body.includes(courseLine)}
                onClick={()=>{setEditor({...editor,manualBody:body+"\n"+courseLine});setDirty(true);}}>作为课包补充说明加入全文</button>}
            </div>
          </section>}
          <ReportReferences key={date} api={api} date={date} students={students} settings={value.settings} facts={facts}
            factsError={factsError} loading={loadingFacts} onLoad={()=>void loadFacts()} slots={editor.draft.slots} onInsert={insert}
            onUseCombination={useCombination} onManageStudent={id=>{setLibraryStudent(id);setTab("settings");}}/>
          <details className="report-section"><summary>参考最近同类日报</summary>
            <button type="button" className="secondary" disabled={readingRecent} onClick={()=>void findRecent()}>查找最近同类日报</button>
            {recent===null&&<p className="muted">暂未找到较早的同类确认版。</p>}
            {recent&&<>
              <div className="report-actions"><span>{recent.date} · 第 {recent.revision} 版</span>
                <button type="button" className="secondary" onClick={()=>insertStructure(recent)}>只沿用时段结构</button></div>
              <details><summary>查看历史原文，可选择需要的句子</summary><pre className="report-paper report-historical">{recent.body}</pre></details>
              <ul className="report-candidate-list">{confirmedReportItems(recent).map(item=>
                <li key={item.id}><strong>{item.text}</strong><button type="button" className="secondary" onClick={()=>insert("",{
                  text:item.text,status:"历史参考",category:reportItemCategory(item),
                  ref:{kind:"history",id:recent.date+"/"+item.id,revision:String(recent.revision),studentIds:item.ref?.studentIds??[]},
                },true)}>引用待核对</button></li>)}</ul>
            </>}
          </details>
        </fieldset>}
        <section className="panel report-preview" aria-label="日报正文">
          <div className="report-heading"><h2>{editor?.manualBody!==null&&editor?"人工正文":"日报全文"}</h2>
            <button type="button" className="secondary" disabled={!body.trim()||body.length>reportBodyLimit||saving} onClick={()=>void copy(body)}>复制全文</button></div>
          {editor&&editor.manualBody!==null?<label className="report-body-label">最终正文<textarea aria-label="最终正文" spellCheck={false} rows={19}
            maxLength={reportBodyLimit} value={editor.manualBody} disabled={locked}
            onPaste={event=>{
              if(editor.origin!=="pasted"||editor.manualBody!=="")return;
              const original=event.clipboardData.getData("text/plain");
              if(!original)return;
              event.preventDefault();
              if(original.length>reportBodyLimit){setError("原稿超过 "+reportBodyLimit+" 字，请精简后再导入。");return;}
              setEditor({...editor,manualBody:original});setDirty(true);setError("");
            }}
            onChange={event=>{setEditor({...editor,manualBody:event.target.value});setDirty(true);}}/></label>:
            <pre aria-label="文本预览" className="report-paper">{body}</pre>}
          {editor&&<div className="report-actions report-preview-actions">
            {editor.manualBody===null?<button type="button" className="secondary" disabled={locked}
              onClick={()=>setEditor({...editor,manualBody:body})}>编辑最终全文</button>:
              <button type="button" className="secondary" disabled={locked} onClick={()=>{
                if(window.confirm("使用结构化字段重新生成正文？当前人工正文会被替换。")){
                  setEditor({...editor,origin:"composed",manualBody:null});setDirty(true);
                }
              }}>按结构重新生成</button>}
            <button type="button" className="secondary" disabled={locked} onClick={()=>{
              if(dirty&&!window.confirm("开始导入会替换当前尚未保存的编辑。继续？"))return;
              setEditor({draft:newReportDraft(date,value.settings,editor.draft.type,editor.draft.shiftPreset??shift),origin:"pasted",manualBody:""});setDirty(true);
              setNotice("请在最终正文框粘贴原稿。");
            }}>粘贴导入日报</button>
          </div>}
          {editor?.manualBody!==null&&editor&&<p className="muted">确认时保存此框正文。结构化修改需主动重新生成才会写入正文。</p>}
          {editor&&<div className="report-actions report-save-actions">
            <button type="button" className="secondary" disabled={locked} onClick={()=>save("draft")}>保存草稿</button>
            <button type="button" disabled={locked||!body.trim()||reviewItems>0} onClick={()=>save("confirmed")}>确认留档</button>
            {!locked&&(dirty||dayError||latest?.state==="confirmed")&&<button type="button" className="secondary" onClick={()=>{
              if(!(dirty||settingsEdit||referenceEdit)||window.confirm("放弃未保存的日报、参考原文或设置？"))clearAndLoad(date);
            }}>恢复已保存版本</button>}
          </div>}
        </section>
      </div>
    </>}
  </section>;
}
