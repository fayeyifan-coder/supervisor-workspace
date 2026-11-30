import {useEffect,useRef,useState} from "react";
import type {Student,WorkspaceApi} from "./contracts";
import {reportBodyLimit,reportReferenceKinds,type ReportReference,type ReportReferenceKind} from "./daily-report-model";
import {ReportStudentOptions} from "./DailyReportFields";

export type ReferenceEdit=Pick<ReportReference,"date"|"referenceKind"|"title"|"body">;
export function DailyReportReferencePanel({api,date,students,draft,locked,refresh,onDraft,onSave,onCopy,onShortcut}:{
  api:WorkspaceApi;date:string;students:Student[];draft?:ReferenceEdit;locked:boolean;refresh:number;
  onDraft:(draft?:ReferenceEdit)=>void;onSave:(draft:ReferenceEdit)=>void;onCopy:(text:string)=>void;
  onShortcut:(from:ReportReference,studentId:string,text:string,usage:"clue"|"phrase")=>void;
}){
  const [range,setRange]=useState(()=>({from:date.slice(0,8)+"01",to:date}));
  const [kind,setKind]=useState<ReportReferenceKind|"">("");
  const [rows,setRows]=useState<Omit<ReportReference,"body">[]>(),[selected,setSelected]=useState<ReportReference>();
  const [error,setError]=useState(""),[student,setStudent]=useState(""),[excerpt,setExcerpt]=useState("");
  const openSequence=useRef(0);
  useEffect(()=>{
    if(!range.from||!range.to)return;
    let active=true;setError("");setRows(undefined);
    api.reportReferenceList(range.from,range.to).then(result=>{
      if(active){if(result.ok)setRows(result.value);else setError(result.message);}
    }).catch(()=>{if(active)setError("无法读取本机参考日报。");});
    return()=>{active=false;};
  },[api,range.from,range.to,refresh]);
  const display=rows?.filter(row=>!kind||row.referenceKind===kind);
  async function open(id:string){
    const active=++openSequence.current;
    setSelected(undefined);setExcerpt("");setError("");
    try{
      const result=await api.reportReferenceRead(id);
      if(active!==openSequence.current)return;
      if(result.ok)setSelected(result.value);else setError(result.message);
    }catch{if(active===openSequence.current)setError("无法读取该份原文。");}
  }
  const patch=(part:Partial<ReferenceEdit>)=>{if(draft)onDraft({...draft,...part});};
  return <section className="report-reference-archive" aria-label="交接与公司参考">
    <header className="report-heading"><div><h2>交接与公司参考</h2><p className="muted">原文按来源单独保存，供查阅及提取学生线索。</p></div>
      <button type="button" className="secondary" disabled={locked||Boolean(draft)}
        onClick={()=>onDraft({date,referenceKind:"handover",title:"",body:""})}>粘贴新增参考</button></header>
    {draft&&<fieldset className="panel report-section" disabled={locked} aria-label="新增参考原文">
      <div className="report-fields"><label>资料日期<input type="date" value={draft.date} onChange={e=>patch({date:e.target.value})}/></label>
        <label>资料类别<select value={draft.referenceKind} onChange={e=>patch({referenceKind:e.target.value as ReportReferenceKind})}>
          {Object.entries(reportReferenceKinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label>资料名称<input maxLength={100} value={draft.title} onChange={e=>patch({title:e.target.value})}/></label></div>
      <label>参考原文<textarea rows={8} maxLength={reportBodyLimit} spellCheck={false} value={draft.body}
        onPaste={event=>{
          if(draft.body!=="")return;
          const body=event.clipboardData.getData("text/plain");
          if(!body)return;
          event.preventDefault();
          if(body.length>reportBodyLimit)setError("原文太长，请减少内容后再导入。");
          else {patch({body});setError("");}
        }} onChange={e=>patch({body:e.target.value})}/></label>
      <div className="report-actions"><button type="button" disabled={!draft.title.trim()||!draft.body.trim()||!draft.date}
        onClick={()=>onSave(draft)}>保存参考原文</button>
        <button type="button" className="secondary" onClick={()=>{if(!draft.body||window.confirm("放弃未保存的参考原文？"))onDraft(undefined);}}>放弃参考编辑</button></div>
    </fieldset>}
    <div className="report-fields panel">
      <label>参考起始日<input type="date" value={range.from} onChange={e=>setRange({...range,from:e.target.value})}/></label>
      <label>参考结束日<input type="date" value={range.to} onChange={e=>setRange({...range,to:e.target.value})}/></label>
      <label>显示来源<select value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setSelected(undefined);openSequence.current++;}}>
        <option value="">全部参考</option>{Object.entries(reportReferenceKinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    </div>
    {error&&<p role="alert">{error}</p>}
    {display?.length===0&&<p className="muted">当前范围尚未保存参考。</p>}
    <div className="report-history">
      {Boolean(display?.length)&&<ul className="report-candidate-list">{display?.map(row=><li key={row.id}>
        <div><strong>{row.title}</strong><small>{row.date} · {reportReferenceKinds[row.referenceKind]}</small></div>
        <button type="button" className="secondary" onClick={()=>void open(row.id)}>查看参考原文</button>
      </li>)}</ul>}
      {selected&&<section className="panel report-history-body">
        <div className="report-heading"><h3>{selected.title} · {reportReferenceKinds[selected.referenceKind]}</h3>
          <button type="button" className="secondary" onClick={()=>onCopy(selected.body)}>复制参考原文</button></div>
        <label>已保存原文<textarea readOnly rows={10} className="report-body-label" value={selected.body} onSelect={event=>{
          const {selectionStart,selectionEnd,value}=event.currentTarget;
          if(selectionEnd>selectionStart&&selectionEnd-selectionStart<=800)setExcerpt(value.slice(selectionStart,selectionEnd));
        }}/></label>
        <label>关联学生<select value={student} onChange={e=>setStudent(e.target.value)}>
          <option value="">选择学生</option><ReportStudentOptions students={students}/></select></label>
        <label>摘录供核对<textarea maxLength={800} rows={2} value={excerpt} onChange={e=>setExcerpt(e.target.value)}
          placeholder="选中原文中的一句，或手动填写摘录"/></label>
        <div className="report-actions">
          <button type="button" className="secondary" disabled={locked||!student||!excerpt.trim()}
            onClick={()=>onShortcut(selected,student,excerpt,"clue")}>作为学生观察线索</button>
          <button type="button" className="secondary" disabled={locked||!student||!excerpt.trim()}
            onClick={()=>onShortcut(selected,student,excerpt,"phrase")}>作为学生快捷句式</button>
        </div>
      </section>}
    </div>
  </section>;
}
