import {useEffect,useState} from "react";
import { SigninSheetPanel } from "./SigninSheetPanel";
import { SopPanel } from "./SopPanel";
import type {SopLink} from "./sop-model";
import type {Student,WorkspaceApi} from "./contracts";
import {mondayOf,shanghaiParts,shiftDate,studyHours} from "./schedule-calendar";
import {officeTitles} from "./teaching-office-model";
import type {OfficeKind,ManualMetric,Metric,OfficeEdit,OfficeGenerated,OfficeItem,OfficePreview,OfficeSource,OfficeArchiveView} from "./teaching-office-model";

const metrics:Record<Metric,string>={duration:"章节用时",before:"学前正答率",after:"学后正答率",health:"健康度",progress:"当日进度完成率",effective:"有效占比"};
const fallback=(item:OfficeItem):OfficeEdit=>({id:item.id,evaluation:item.evaluations,issues:item.issues,next:item.next,metrics:[],feedback:item.feedback});

export function TeachingOfficePanel({api,students,sopEnabled,visible,onSopNavigate}:{
 api:WorkspaceApi;students:Student[];sopEnabled:boolean;visible:boolean;onSopNavigate:(target:SopLink)=>void;
}){
 const monday=mondayOf(shanghaiParts(Date.now()).date);
 const [range,setRange]=useState({from:monday,to:shiftDate(monday,6)}),[period,setPeriod]=useState("natural");
 const [mode,setMode]=useState<"generate"|"signin"|"archive"|"sop">("generate");
 const [history,setHistory]=useState<OfficeArchiveView>();
 const [kind,setKind]=useState<OfficeKind>("progress"),[month,setMonth]=useState(shanghaiParts(Date.now()).date.slice(0,7));
 const [scope,setScope]=useState("active"),[ids,setIds]=useState<string[]>([]),[source,setSource]=useState<OfficeSource>("prefer-confirmed");
 const [preview,setPreview]=useState<OfficePreview>(),[edits,setEdits]=useState<Record<string,OfficeEdit>>({});
 const [planChoices,setPlanChoices]=useState<NonNullable<import("./teaching-office-model").OfficeInput["plans"]>>({});
 const [revisions,setRevisions]=useState<Record<string,number>>({});
 const [versions,setVersions]=useState<Record<string,string>>({});
 const [outcomes,setOutcomes]=useState<OfficeGenerated[]>(),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const [active,setActive]=useState<string>(),item=preview?.items.find(row=>row.id===active);
 const [metric,setMetric]=useState<ManualMetric>({factId:"",metric:"before",value:"",unit:"%",source:""});
 const draft=item&&(edits[item.id]??fallback(item));
 const unit=(id:string)=>preview?.kind==="weekly"?preview.items[0]?.id??id:id;
 const outcomeFor=(id:string)=>outcomes?.find(row=>row.id===unit(id));
 const isLocked=(id:string)=>Boolean(outcomeFor(id)?.archiveId&&!versions[unit(id)]);
 const confirmed=item&&outcomeFor(item.id),generated=Boolean(item&&isLocked(item.id));
 const dirty=Object.keys(edits).some(id=>!isLocked(id))||Object.keys(versions).length>0||metric.value!==""||metric.source!=="";
 useEffect(()=>{if(mode==="archive")void fetchHistory();},[mode]);
 async function fetchHistory(){
  setBusy(true);
  try{const r=await api.officeHistory();if(r.ok)setHistory(r.value);else setNotice(r.message);}
  catch{setNotice("无法读取文档归档。");}finally{setBusy(false);}
 }
 async function archiveAction(action:"backup"|"restore"|"final"|"relink"|"open",id?:string){
  if(action==="restore"&&!window.confirm("请确认所选文档备份属于当前档案的对应来源。恢复会逐份核对版本，已有不同文件将保留。"))return;
  setBusy(true);setNotice("");
  try{
   if(action==="backup"){
    const result=await api.officeBackup();if(!result.ok)setNotice(result.message);else if(result.value)setNotice("已验证 "+result.value.files+" 个文件"+(result.value.excludedPending?" · 排除 "+result.value.excludedPending+" 项未完成归档":"")+" · "+result.value.path);
   }else if(action==="restore"){
    const result=await api.officeRestore();if(!result.ok)setNotice(result.message);else if(result.value){await fetchHistory();setNotice("已核对 "+result.value.records+" 份文档与 "+result.value.templates+" 份模板。"+(result.value.excludedPending?"原备份排除了 "+result.value.excludedPending+" 项未完成归档。":""));}
   }else if(id&&action==="open"){
    const result=await api.officeOpenArchive(id);if(!result.ok){await fetchHistory();setNotice(result.message);}
   }else if(id&&(action==="final"||action==="relink")){
    const result=await api.officeAttach(id,action);if(!result.ok)setNotice(result.message);else if(result.value)await fetchHistory();
   }
  }catch{setNotice("文档操作未完成，请保留原件并检查本机目录。");}finally{setBusy(false);}
 }
 function choosePeriod(value:string){
  setPeriod(value);
  if(value!=="custom")setRange({from:shiftDate(monday,value==="work"?1:0),to:shiftDate(monday,6)});
 }
 function allowReset(){
  return !dirty||window.confirm("重新预览将清除这次未确认的人工调整。");
 }
 async function prepare(){
  if(!allowReset())return;
  setBusy(true);setNotice("");
  try{
   if(kind==="parent"&&!month){setNotice("请选择自然月。");return;}
   const selectedRange=kind==="parent"?{from:month+"-01",to:shiftDate(shiftDate(month+"-01",32).slice(0,7)+"-01",-1)}:range;
   const r=await api.prepareOffice({kind,range:selectedRange,source,studentIds:scope==="active"?null:ids,revisions,plans:planChoices});
   if(!r.ok){setNotice(r.message);return;}
   if(!r.value)return;
   setPreview(r.value);setEdits({});setVersions({});setOutcomes(undefined);setActive(r.value.items[0]?.id);setMetric(old=>({...old,factId:"",value:"",source:""}));
  }catch{setNotice("无法准备教学文档。");}
  finally{setBusy(false);}
 }
 async function generate(selectDestination=false){
  if(!preview)return;
  if(metric.value||metric.source){setNotice("请先添加或清除未确认的手填指标。");return;}
  setBusy(true);setNotice("");
  try{
   const r=await api.generateOffice({token:preview.token,edits:Object.values(edits),newVersions:versions,selectDestination});
   if(!r.ok){setNotice(r.message);return;}
   if(!r.value)return;
   setOutcomes(r.value);
   const failed=new Set(r.value.filter(row=>row.versionFailed).map(row=>row.id));
   setVersions(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>failed.has(id))));
  }catch{setNotice("生成中断，请重试本次预览。");}
  finally{setBusy(false);}
 }
 function patch(values:Partial<OfficeEdit>){
  if(!item||!draft||isLocked(item.id))return;
  setEdits(previous=>({...previous,[item.id]:{...draft,...values}}));
 }
 function changeMetric(kind:Metric){
  setMetric(m=>({...m,metric:kind,unit:kind==="duration"?"分钟":kind==="health"?"":"%"}));
 }
 async function show(id:string){
  if(!preview)return;
  try{const result=await api.openOffice(preview.token,id);if(!result.ok)setNotice(result.message);}
  catch{setNotice("无法打开文档。");}
 }
 function followSop(target:SopLink){
  if(target==="signin"||target==="archive"){setMode(target);return;}
  if(target==="office"){setMode("generate");return;}
  onSopNavigate(target);
 }
 return <section className="schedule-page teaching-office" aria-label="教学办公" data-profile-switch-draft={dirty||busy?"":undefined}>
  <header className="schedule-heading"><div><h1>教学办公中心</h1><p className="muted">校对、生成与本机归档</p></div></header>
  <div className="schedule-buttons office-nav" aria-label="教学办公功能">{([["generate","生成教学文档"],["signin","生成签到表"],["archive","文档归档与备份"],["sop","督学工作流 SOP"]] as const).filter(([key])=>key!=="sop"||sopEnabled).map(([key,title])=><button key={key} className="secondary" type="button" disabled={busy} aria-pressed={mode===key} onClick={()=>{setMode(key);setNotice("");}}>{title}</button>)}</div>
  {notice&&<p role="status">{notice}</p>}
  {sopEnabled&&<div hidden={mode!=="sop"}><SopPanel api={api} visible={visible&&mode==="sop"} onNavigate={followSop}/></div>}
  <div hidden={mode!=="signin"}><SigninSheetPanel api={api} students={students} studentId="" day={shanghaiParts(Date.now()).date}/></div>
  {mode==="archive"&&<section className="panel"><h2>文档归档</h2>
   <p>此目录单独保护生成件、最终签字件与模板。SWBACK2 完整备份仅覆盖五库。请另外备份文档目录，恢复五库后可导入这份文档备份。</p>
   <div className="schedule-buttons"><button type="button" disabled={busy} onClick={()=>void archiveAction("backup")}>独立备份文档</button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>void archiveAction("restore")}>恢复文档备份</button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>void fetchHistory()}>核对文件摘要</button></div>
   {history&&<><p className="muted">{history.location}</p>{history.unfinished>0&&<p role="alert">有 {history.unfinished} 项写入未完成。本次独立备份会排除这些暂存项，请保留原目录。</p>}
    {history.entries.length===0?<p>尚未生成或登记文档。</p>:<ul className="student-source-list">{history.entries.map(({record,path,integrity})=><li key={record.id}>
     <strong>{record.displayName}</strong><p>{record.range.from} 至 {record.range.to} · {record.sources.length} 名 · {record.status==="final"?"已登记最终件":"确认生成"} · {integrity==="ok"?"摘要一致":integrity==="missing"?"文件缺失":"摘要不符"}</p>
     {record.signinPrintSheets&&<p>打印工作表 · {record.signinPrintSheets.join("、")}</p>}<p className="muted">{path}</p><details><summary>版本与来源</summary><p>{record.templateVersion} · {record.templateSha256}</p><p>{record.createdAt} · SHA256 {record.sha256}</p>
      <p>{record.sources.map(row=>students.find(s=>s.id===row.studentId)?.alias??"未找到学生").join("、")}</p>
      <p>{record.manual.length} 份人工校对记录</p>{record.manual.map(row=><p key={row.id}>{[row.evaluation,row.issues,row.next,row.feedback].filter(Boolean).join(" · ")}</p>)}</details>
     {integrity==="ok"&&<button type="button" className="secondary" disabled={busy} onClick={()=>void archiveAction("open",record.id)}>打开归档文件</button>}
     {integrity==="mismatch"&&<p role="alert">摘要不符，已停止打开。请保留异常文件并核对原备份。</p>}
     {integrity==="missing"?<button type="button" className="secondary" disabled={busy} onClick={()=>void archiveAction("relink",record.id)}>重新定位原文件</button>:
      <button type="button" className="secondary" disabled={busy} onClick={()=>void archiveAction("final",record.id)}>登记人工编辑或签字件</button>}
    </li>)}</ul>}</>}
  </section>}
  <div hidden={mode!=="generate"}>
  <form className="panel" onSubmit={e=>{e.preventDefault();void prepare();}}>
   <fieldset className="schedule-fields" disabled={busy}>
    <label>文档<select value={kind} onChange={e=>setKind(e.target.value as OfficeKind)}>{Object.entries(officeTitles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>学生范围<select value={scope} onChange={e=>{setScope(e.target.value);setIds([]);}}><option value="active">全部正常跟进</option><option value="one">单个学生</option><option value="many">自选学生</option></select></label>
    {scope==="one"&&<label>学生<select required value={ids[0]??""} onChange={e=>setIds([e.target.value])}><option value="">请选择</option>{students.map(s=><option key={s.id} value={s.id}>{s.alias}</option>)}</select></label>}
    {scope==="many"&&<label>学生（可多选）<select required multiple value={ids} onChange={e=>setIds(Array.from(e.target.selectedOptions,o=>o.value))}>{students.map(s=><option key={s.id} value={s.id}>{s.alias}</option>)}</select></label>}
    {kind==="plan"?null:kind==="parent"?<label>自然月<input type="month" required value={month} onChange={e=>setMonth(e.target.value)}/></label>:<>
    <label>日期口径<select value={period} onChange={e=>choosePeriod(e.target.value)}><option value="natural">自然周</option><option value="work">机构工作周</option><option value="custom">自选范围</option></select></label>
    <label>起始日期<input type="date" required readOnly={period!=="custom"} value={range.from} onChange={e=>setRange({...range,from:e.target.value})}/></label>
    <label>结束日期<input type="date" required readOnly={period!=="custom"} value={range.to} onChange={e=>setRange({...range,to:e.target.value})}/></label>
    </>}
    {kind!=="plan"&&<label>学习事实来源<select value={source} onChange={e=>setSource(e.target.value as OfficeSource)}><option value="prefer-confirmed">优先已确认复盘</option><option value="confirmed">仅使用已确认复盘</option><option value="live">实时事实</option></select></label>}
   </fieldset>
   {kind==="parent"&&<p className="muted">XLS 原件通过本机 Microsoft Excel 原样填写和保存。需要本机可用的 Excel。</p>}
   {kind==="plan"&&<p role="status">仅使用所选计划已绑定的机构原件。新文档单独保存。</p>}
   <button className="primary" type="submit" disabled={busy}>{kind==="plan"?"查看并应用选定版本":"选择本机模板并预览"}</button>
  </form>
  {preview&&<section className="panel">
   <header className="schedule-form-heading"><h2>逐份核对</h2><span>{preview.items.length} 份可生成 · {preview.skipped.length} 份待补</span></header>
   {preview.skipped.length>0&&<ul>{preview.skipped.map(r=><li key={r.id}>{r.alias} · {r.message}</li>)}</ul>}
   {preview.items.length>0&&<div className="schedule-buttons">
    <label>查看学生<select data-office-review-student value={active} disabled={busy} onChange={e=>{setActive(e.target.value);setMetric(m=>({...m,factId:""}));}}>{preview.items.map(row=><option value={row.id} key={row.id}>{row.alias}</option>)}</select></label>
    {(!outcomes||outcomes.some(r=>!r.path)||Object.keys(versions).length>0)&&<button type="button" className="primary" disabled={busy} onClick={()=>void generate()}>{Object.keys(versions).length?"确认生成新版本":outcomes?"重试待输出文档":"确认批量生成"}</button>}
    {outcomes?.some(r=>r.archiveId&&!r.path)&&Object.keys(versions).length===0&&<button type="button" className="secondary" disabled={busy} onClick={()=>void generate(true)}>换目录重试输出</button>}
    <button type="button" className="secondary" disabled={busy} onClick={()=>{if(allowReset()){setPreview(undefined);setEdits({});setVersions({});setOutcomes(undefined);setMetric(m=>({...m,value:"",source:""}));}}}>关闭预览</button>
   </div>}
   {item&&draft&&<div>
    <p>{item.alias} · {item.grade} · {item.range.from} 至 {item.range.to} · {item.reviewRevision?"已确认复盘第 "+item.reviewRevision+" 版":"实时事实"}</p>
    {confirmed?.archiveId&&<div className="notice pending"><p>{generated?(confirmed.path?"已确认归档并输出。":"已确认归档，外部输出待重试。"):"正在编辑新版本，先前归档保留。"}</p>
     {generated&&preview.kind!=="plan"&&<button type="button" className="secondary" disabled={busy} onClick={()=>setVersions(v=>({...v,[unit(item.id)]:confirmed.archiveId!}))}>修改并创建新版本</button>}
    </div>}
    {preview.kind==="plan"&&<label>原件及执行版本<select value={planChoices[item.id]?planChoices[item.id].planId+"/"+planChoices[item.id].revision:""} onChange={e=>{
      const [planId,revision]=e.target.value.split("/");
      const next={...planChoices};
      if(planId)next[item.id]={planId,revision:Number(revision)};else delete next[item.id];
      setPlanChoices(next);
    }}><option value="">请选择</option>{item.planChoices?.map(row=><option key={row.planId+"/"+row.revision} value={row.planId+"/"+row.revision}>{row.title} · 第 {row.revision} 版</option>)}</select></label>}
    {preview.kind==="plan"&&<p>{item.selectedPlan?"当前预览已选第 "+item.selectedPlan.revision+" 版。":"选择后点击「查看并应用选定版本」。"}</p>}
    {item.outdated&&<p className="notice pending">这份已确认复盘与实时事实有差异。请核对后选择来源。</p>}
    {item.attendance?.days!==undefined&&<p>确认到课 {item.attendance.days} 天 / {item.attendance.count} 次 · 实际学习 {studyHours(item.attendance.studySeconds??null)}
      {Boolean(item.attendance.missing)&&" · "+item.attendance.missing+" 次待补录"}
      {Boolean(item.attendance.pendingConflicts)&&" · "+item.attendance.pendingConflicts+" 项待核对"}</p>}
    {item.confirmedRevisions.length>1&&<label>下次预览使用的确认版本<select disabled={busy} value={revisions[item.id]??item.reviewRevision??""} onChange={e=>{const next={...revisions};if(e.target.value)next[item.id]=Number(e.target.value);else delete next[item.id];setRevisions(next);}}>
     <option value="">最新确认版</option>{item.confirmedRevisions.map(r=><option key={r} value={r}>第 {r} 版</option>)}</select></label>}
    {item.facts.length===0?<p>当前范围尚未登记学习事实。</p>:<div className="office-table-scroll"><table className="office-facts"><thead><tr><th>日期</th><th>章节与知识点</th><th>章节用时</th><th>教学完成</th><th>观察与干预</th></tr></thead>
     <tbody>{item.facts.map(row=><tr key={row.id}><td>{row.date}</td><td>{[row.subject,row.content,row.topic].filter(Boolean).join(" · ")}</td><td>{row.minutes===null?"未登记":row.minutes+" 分钟"}</td><td>{row.completion}</td><td>{[row.tags.join("、"),row.issue,row.intervention].filter(Boolean).join(" · ")||"未登记"}</td></tr>)}</tbody></table></div>}
    {item.weeks&&<details open><summary>自然月周次映射</summary><ul>{item.weeks.map((week,index)=><li key={week.range.from}>第 {index+1} 周 · {week.range.from} 至 {week.range.to} · {week.learning.length} 条学习记录 · {week.contacts.length} 条已登记跟进</li>)}</ul></details>}
    {item.checks.length>0&&<p>检测与成绩 · {item.checks.join("；")}</p>}
    <fieldset className="schedule-fields" disabled={busy||generated}>
     <legend>人工校对</legend>
     <p className="muted">只将原模板已有栏目写入打印件，其余校对及来源保存在本机归档。</p>
     <label>评价<textarea data-office-evaluation rows={2} maxLength={4000} value={draft.evaluation} onChange={e=>patch({evaluation:e.target.value})}/></label>
     <label>问题与干预<textarea rows={2} maxLength={4000} value={draft.issues} onChange={e=>patch({issues:e.target.value})}/></label>
     <label>{item.weeks?"居家建议与下月计划":"下周学习目标与计划"}<textarea rows={2} maxLength={4000} value={draft.next} onChange={e=>patch({next:e.target.value})}/></label>
    </fieldset>
    {item.weeks&&<div><label>待发送家长反馈初稿<textarea disabled={busy||generated} maxLength={500} rows={3} value={draft.feedback??""} onChange={e=>patch({feedback:e.target.value})}/></label>
     <button type="button" className="secondary" disabled={!draft.feedback?.trim()} onClick={async()=>{try{const r=await api.copyOfficeFeedback(draft.feedback??"");setNotice(r.ok?"已复制初稿。正式沟通事项请在原记录中登记。":r.message);}catch{setNotice("无法复制。");}}}>复制反馈初稿</button></div>}
    {item.facts.length>0&&preview.kind==="progress"&&<details><summary>手填真实指标</summary>
     <fieldset className="schedule-fields" disabled={busy||generated}>
      <label>学习记录<select value={metric.factId} onChange={e=>setMetric({...metric,factId:e.target.value})}><option value="">请选择</option>{item.facts.map(row=><option key={row.id} value={row.id}>{row.date} {row.content}</option>)}</select></label>
      <label>指标<select value={metric.metric} onChange={e=>changeMetric(e.target.value as Metric)}>{Object.entries(metrics).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
      <label>数值<input value={metric.value} inputMode="decimal" onChange={e=>setMetric({...metric,value:e.target.value})}/></label>
      <label>单位<input value={metric.unit} onChange={e=>setMetric({...metric,unit:e.target.value})}/></label>
      <label>真实来源<input maxLength={200} value={metric.source} onChange={e=>setMetric({...metric,source:e.target.value})}/></label>
      <button type="button" disabled={!metric.factId||!metric.value||!metric.unit||!metric.source} onClick={()=>{
       patch({metrics:[...draft.metrics.filter(row=>row.factId!==metric.factId||row.metric!==metric.metric),metric]});
       setMetric({...metric,value:"",source:""});
      }}>加入手填指标</button>
      <button type="button" className="secondary" onClick={()=>setMetric({...metric,value:"",source:""})}>清除未确认指标</button>
     </fieldset>
     {draft.metrics.map(row=><p key={row.factId+"/"+row.metric}>{metrics[row.metric]} {row.value}{row.unit} · {row.source} <button type="button" disabled={busy||generated} onClick={()=>patch({metrics:draft.metrics.filter(m=>m!==row)})}>移除此项</button></p>)}
    </details>}
   </div>}
  </section>}
  {outcomes&&<section className="panel"><h2>生成结果</h2><p className="muted">可在 Excel 或 WPS 中使用 Ctrl+P 查看打印预览。</p><ul>
   {outcomes.map(row=><li key={row.id}>{row.alias} · {row.versionFailed?row.message:row.path?"已生成并归档":row.message}
    {row.path&&<><button type="button" className="secondary" onClick={()=>void show(row.id)}>打开文档</button><details><summary>查看位置</summary><p>{row.path}</p></details></>}</li>)}
  </ul></section>}
  </div>
 </section>;
}
