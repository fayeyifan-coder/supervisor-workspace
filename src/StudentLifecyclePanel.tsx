import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Result, WorkspaceApi } from "./contracts";
import { lifecycleLabels, type LifecycleChange, type LifecycleInput, type LifecycleStatus, type LifecycleView } from "./student-lifecycle";
import type { StudentWriteResolution } from "./StudentWriteRecoveryPanel";
import type { HandoverPreview } from "./weekly-planning";
import type { GroupCommand } from "./group-attendance";
import { hoursDisplay } from "./course-hours-model";
import { shanghaiParts } from "./schedule-calendar";

const timestamp = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short" });

export function StudentLifecyclePanel({ api, studentId, onSaved, onActivity, refreshRecovery, resolution, handoverEnabled, alias, onDeleted }: {
  api: WorkspaceApi; studentId: string;
  onSaved: (change: LifecycleChange) => void;
  onActivity: (dirty: boolean, busy: boolean) => void;
  refreshRecovery: () => void; resolution?: StudentWriteResolution;
  handoverEnabled?:boolean; alias?:string; onDeleted?:()=>void;
}) {
  const [loaded, setLoaded] = useState<Result<LifecycleView>>();
  const [refresh, setRefresh] = useState(0);
  const [target, setTarget] = useState<LifecycleStatus | "">("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<LifecycleInput>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const running = useRef(false);
  const [preview,setPreview]=useState<HandoverPreview>(),[operation,setOperation]=useState(""),[chosen,setChosen]=useState<string[]>([]);
  const [deleteName,setDeleteName]=useState("");
  const [resume,setResume]=useState<()=>void>();
  const editPending=Boolean(target||reason||operation||deleteName);

  useEffect(() => {
    let current = true;
    api.studentLifecycle(studentId).then(reply => {
      if (current) setLoaded(reply.ok && reply.value.studentId !== studentId
        ? { ok: false, code: "recovery", message: "跟进记录与当前学生不一致。" } : reply);
    }).catch(() => { if (current) setLoaded({ ok: false, code: "failed", message: "无法读取跟进状态。" }); });
    return () => { current = false; };
  }, [api, studentId, refresh, resolution]);

  useEffect(() => {
    onActivity(editPending, busy || Boolean(pending||resume));
    return () => onActivity(false, false);
  }, [onActivity, editPending, busy, pending, resume]);

  useEffect(() => {
    if (pending && resolution && (resolution.action === "archive" || resolution.requestId === pending.requestId)) {
      setPending(undefined); setTarget(""); setReason("");setOperation("");setPreview(undefined);setChosen([]); setMessage("");
    }
  }, [pending, resolution]);

  async function save(input: LifecycleInput) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      const reply = await api.saveStudentLifecycle(input);
      if (reply.ok && reply.value.studentId === studentId && reply.value.requestId === input.requestId
          && reply.value.revision === input.expectedRevision + 1 && reply.value.status === input.status) {
        onSaved(reply.value);
        const confirmation = await api.resolveStudentWrite("confirm", input.requestId);
        if (!confirmation.ok) { setPending(input); setMessage(confirmation.message); }
        else { setPending(undefined); setTarget(""); setReason("");setOperation("");setPreview(undefined);setChosen([]); setMessage("跟进状态已更新。"); }
        setRefresh(value => value + 1);
      } else if (reply.ok || reply.code === "unknown") {
        setPending(input); setMessage("保存结果待核对，请在上方查看原请求。");
      } else {
        setMessage(reply.message);
        if (reply.code === "conflict") setRefresh(value => value + 1);
      }
    } catch {
      setPending(input);
      setMessage("保存回执未确认，请在上方核对原请求。");
    } finally {
      running.current = false;
      setBusy(false);
      refreshRecovery();
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!target || !loaded?.ok || !reason.trim() || pending) return;
    const text=operation==="transfer"?"转交其他老师 · "+reason:operation==="closed"?"结课或退课 · "+reason:reason;
    const input={studentId,status:target,reason:text,expectedRevision:loaded.value.revision,requestId:crypto.randomUUID()};
    if(!handoverEnabled||target==="active"){void save(input);return;}
    if(!preview||resume)return;
    const jobs:(()=>Promise<Result<unknown>>)[]=[];
    const group=(command:GroupCommand)=>async()=>{const reply=await api.changeGroupedAttendance([command]);return reply.ok?reply.value[0]:reply;};
    for(const plan of preview.plans.filter(row=>chosen.includes(row.id))){
      const change={kind:"cancel" as const,id:plan.id,studentId,expectedRevision:plan.revision,requestId:crypto.randomUUID(),reason:text};
      jobs.push(()=>api.planningChange(change));
    }
    for(const row of preview.groups.filter(row=>chosen.includes(row.id)))
      jobs.push(group({kind:"plan",studentId,date:row.date,slot:row.slot,expectedRevision:row.revision,include:false,requestId:crypto.randomUUID(),note:text}));
    jobs.push(group({kind:"detach",studentId,expectedRevision:preview.templateRevision,requestId:crypto.randomUUID()}));
    if(!window.confirm("确认移出跟进名单，并取消勾选的 "+chosen.length+" 项未来安排？"))return;
    let index=0;
    async function next(){
      if(running.current)return;
      running.current=true;setBusy(true);
      try{
        for(;index<jobs.length;index++){
          const r=await jobs[index]().catch(()=>({ok:false as const,code:"unknown" as const,message:"保存回执待核对。"}));
          if(!r.ok){
            setMessage("已保存 "+index+" 项排课变更。"+r.message);
            if(r.code==="unknown")setResume(()=>next);
            else{setResume(undefined);setPreview(undefined);setChosen([]);}
            return;
          }
        }
      }finally{running.current=false;setBusy(false);}
      setResume(undefined);void save(input);
    }
    void next();
  }
  async function loadPreview(){
    if(running.current)return;
    running.current=true;setBusy(true);setMessage("");
    try{const r=await api.handoverPreview(studentId);if(r.ok){setPreview(r.value);setChosen([]);}else setMessage(r.message);}
    catch{setMessage("无法读取交接预览。");}
    finally{running.current=false;setBusy(false);}
  }
  async function removeBlank(){
    if(running.current||!preview?.blank||!alias||deleteName!==alias)return;
    if(!window.confirm("确认永久删除此误建空白档案？"))return;
    running.current=true;setBusy(true);
    try{const reply=await api.deleteBlankStudent(studentId,deleteName);if(reply.ok)onDeleted?.();else setMessage(reply.message);}
    catch{setMessage("删除结果待核对。请重新读取学生档案。");}
    finally{running.current=false;setBusy(false);}
  }

  if (!loaded) return <p role="status">正在读取跟进状态…</p>;
  if (!loaded.ok) return <div role="alert">{loaded.message} <button type="button" onClick={() => setRefresh(value => value + 1)}>重试</button></div>;
  const { status, history } = loaded.value;
  return <section className="panel student-records" aria-label="跟进状态">
    <h2>{handoverEnabled?"移出我的跟进名单":"跟进状态"}</h2>
    <p>当前为 <strong>{lifecycleLabels[status]}</strong>。{handoverEnabled?"历史考勤、成绩、课消及待办保留，未来排课按勾选处理。":"暂停和归档后，既有排课、到校安排、学习任务及跟进提醒继续保留。"}</p>
    {handoverEnabled&&<button type="button" className="secondary" disabled={busy||Boolean(resume||pending)} onClick={()=>void loadPreview()}>预览交接影响</button>}
    {preview&&<div className="planning-handover-list">
      <p>未来精确安排 {preview.plans.length} · 未来已启用分组安排 {preview.groups.length} · 固定名单生效周 {preview.fixed.length} · 周期规则 {preview.rules.length}</p>
      <p>待办 {preview.tasks.length} · 待补离校 {preview.missingDepartures.length} · 课包余额 {hoursDisplay(preview.remainingMs)}</p>
      {(preview.tasks.length>0||preview.missingDepartures.length>0)&&<details><summary>查看待办和待补离校</summary>
        {preview.tasks.map(row=><p key={row.id}>{row.date} · 待办 · {row.description}</p>)}
        {preview.missingDepartures.map(row=><p key={row.id}>{row.date} · 待补离校 · {row.description}</p>)}
      </details>}
      {preview.fixed.map(row=><p key={row.week}>{row.week} 固定名单 · {row.groups.join("、")}</p>)}
      {preview.rules.map(row=><p key={row.id}>{row.description} · 停止跟进后暂停生成，恢复时可继续</p>)}
      {[...preview.plans.map(row=>({id:row.id,label:shanghaiParts(row.startAt).date+" "+shanghaiParts(row.startAt).time+"–"+shanghaiParts(row.endAt).time})),
        ...preview.groups.map(row=>({id:row.id,label:row.date+" "+({day:"时段待定",am:"上午",pm:"下午"})[row.slot]}))].map(row=>
        <label key={row.id}><input type="checkbox" disabled={busy||Boolean(pending||resume)} checked={chosen.includes(row.id)}
          onChange={e=>setChosen(old=>e.target.checked?[...old,row.id]:old.filter(id=>id!==row.id))}/>取消 {row.label}</label>)}
    </div>}
    <form className="parent-follow-up-form" data-profile-switch-draft={editPending||busy||resume ? true : undefined} onSubmit={submit}>
      <fieldset disabled={busy || Boolean(pending||resume)}>
        <legend>变更跟进状态</legend>
        {handoverEnabled?<label>操作<select required value={operation} onChange={e=>{
          setOperation(e.target.value);
          setTarget(e.target.value==="restore"?"active":e.target.value==="pause"?"paused":e.target.value?"archived":"");
        }}><option value="">选择操作</option>{status!=="archived"&&<><option value="transfer">转交其他老师</option><option value="closed">结课或退课</option></>}
          {status!=="paused"&&<option value="pause">暂停学习</option>}
          {status!=="active"&&<option value="restore">恢复跟进</option>}</select></label>:
        <label>目标状态<select required value={target} onChange={event => setTarget(event.target.value as LifecycleStatus | "")}>
          <option value="">选择状态</option>
          {(Object.keys(lifecycleLabels) as LifecycleStatus[]).filter(item => item !== status).map(item =>
            <option key={item} value={item}>{item === "active" ? "恢复正常跟进" : lifecycleLabels[item]}</option>)}
        </select></label>}
        <label>{operation==="transfer"?"交接老师及说明":"变更原因"}<textarea required value={reason} maxLength={handoverEnabled?480:500} onChange={event => setReason(event.target.value)} /></label>
        <button type="submit" className="primary" disabled={Boolean(handoverEnabled&&target&&target!=="active"&&!preview)}>保存跟进状态</button>
      </fieldset>
    </form>
    {pending && <button type="button" disabled={busy} onClick={() => void save(pending)}>用原编号重试</button>}
    {resume&&<button type="button" disabled={busy} onClick={resume}>重试原交接请求</button>}
    {handoverEnabled&&preview?.blank&&<details><summary>永久删除误建空白档案</summary><label>输入学生姓名确认
      <input value={deleteName} onChange={e=>setDeleteName(e.target.value)}/></label>
      <button type="button" disabled={busy||Boolean(pending||resume)||deleteName!==alias} onClick={()=>void removeBlank()}>永久删除空白档案</button></details>}
    {message && <p role="status">{message}</p>}
    <h3>状态历史</h3>
    {history.length ? <ol className="student-source-list">{history.map(row => <li key={row.requestId}>
      <time dateTime={new Date(row.changedAt).toISOString()}>{timestamp.format(row.changedAt)}</time>
      <strong>{lifecycleLabels[row.previousStatus]} → {lifecycleLabels[row.status]}</strong>
      <p>{row.reason}</p>
    </li>)}</ol> : <p className="muted">尚未发生状态变更。</p>}
  </section>;
}
