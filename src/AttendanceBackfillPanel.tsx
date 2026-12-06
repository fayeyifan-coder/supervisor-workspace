import {Fragment,useEffect,useLayoutEffect,useRef,useState} from "react";
import {backfillClockLabel as clock,backfillPreview,blankFields,expectedBackfillStudents,normalizeName,overlaps,parseBackfillPaste,
  type BackfillRow,type PastedAttendance} from "./attendance-backfill";
import type {Result,Student,WorkspaceApi} from "./contracts";
import {feeLabels,hoursDisplay,type BillableVisit,type FeeDay} from "./course-hours-model";
import type {GroupSlot,GroupView} from "./group-attendance";
import {groupByGrade} from "./grade-groups";
import {attendanceHalfDays,shanghaiParts} from "./schedule-calendar";
import type {PlanningWeek} from "./weekly-planning";
import "./attendance-backfill.css";

type Draft=BackfillRow&{key:string;subject:string;supplement:boolean;touched:boolean;attendanceId?:string;learningDone?:boolean;feedback?:string;expected?:true};
type Work={key:string;kind:"clock"|"learning";run:()=>Promise<Result<{id:string}>>};
const hourInput=(seconds:number|null|undefined)=>seconds==null?"":String(Number((seconds/3600).toFixed(4)));
const statusLabel={new:"新增考勤",existing:"已有考勤",correct:"待更正考勤",missing:"缺少时间",conflict:"冲突待核对"};
const slotLabel={day:"全天",am:"上午",pm:"下午"};
const fresh=(studentId="",pasted?:PastedAttendance):Draft=>({
  ...blankFields,original:"",name:"",statedDate:"",unclear:false,...pasted,studentId,key:crypto.randomUUID(),
  verified:false,target:null,reason:"",subject:"",supplement:false,touched:Boolean(pasted),
});
function fromVisit(visit:BillableVisit) {
  return {start:clock(visit.inAt),end:clock(visit.outAt),onsite:"",study:hourInput(visit.backfill?.studySeconds),
    nonBillable:hourInput(visit.backfill?.nonBillableMs==null?null:visit.backfill.nonBillableMs/1000)};
}
function inSlot(visit:BillableVisit,slot:GroupSlot){
  return slot==="day"||(visit.kind==="group"?visit.slot===slot||visit.slot==="day":attendanceHalfDays(visit.date,visit.slot,visit.inAt,visit.outAt).includes(slot));
}
interface Props {api:WorkspaceApi;students:Student[];date:string;slot:GroupSlot;week?:GroupView;data?:FeeDay;
  planning?:PlanningWeek;
  disabled:boolean;onEditing:(editing:boolean)=>void;onSaved:()=>void}
export function AttendanceBackfillPanel({api,students,date,slot,week,data,planning,disabled,onEditing,onSaved}:Props){
  const [drafts,setDrafts]=useState<Draft[]>([]),[raw,setRaw]=useState(""),[search,setSearch]=useState(""),[add,setAdd]=useState("");
  const [grade,setGrade]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[pending,setPending]=useState<Work>();
  const inFlight=useRef(false),seeded=useRef(false);
  const dirty=Boolean(raw.trim()||drafts.some(row=>row.touched)||busy||pending);
  const exactExpected=planning?[...planning.plans.filter(row=>row.status==="planned"||row.status==="confirmed"),...planning.projected]
    .filter(row=>shanghaiParts(row.startAt).date===date&&(slot==="day"||attendanceHalfDays(date,"day",row.startAt,row.endAt).includes(slot)))
    .map(row=>row.studentId):[];
  const groupedExpected=planning?.groups.filter(v=>v.date===date&&v.planState==="expected"&&v.status!=="leave"&&
    (slot==="day"||v.slot==="day"||v.slot===slot)).map(v=>v.studentId);
  useLayoutEffect(()=>{onEditing(dirty);return()=>onEditing(false);},[dirty,onEditing]);
  function initialRows(){
    if(!week||!data)return [];
    const actual=data.visits.filter(v=>inSlot(v,slot));
    const grouped=groupedExpected??expectedBackfillStudents(week,date,slot);
    const ids=[...new Set([...grouped,...exactExpected,...actual.map(v=>v.studentId)])];
    return ids.flatMap<Draft>(id=>{
      const existing=actual.filter(v=>v.studentId===id);
      return existing.length?existing.map(visit=>({...fresh(id),...fromVisit(visit),baseline:visit,attendanceId:visit.id})): [{...fresh(id),expected:true as const}];
    });
  }
  useEffect(()=>{
    if(!seeded.current&&week&&data){seeded.current=true;setDrafts(initialRows());}
    else if(seeded.current&&groupedExpected){
      const expected=new Set([...groupedExpected,...exactExpected]);
      setDrafts(previous=>{
        const retained=previous.filter(row=>!row.expected||row.touched||row.attendanceId||expected.has(row.studentId));
        return [...retained,...[...expected].filter(id=>!retained.some(row=>row.studentId===id))
          .map(id=>({...fresh(id),expected:true as const}))];
      });
    }
  },[week,data,planning]);
  const groups=week?.visits.filter(v=>v.date===date&&v.planState!=="withdrawn")??[];
  const previews=drafts.map(row=>data?backfillPreview(date,slot,row,data,groups,Date.now()):undefined);
  const duplicatePairs=new Set<string>();
  for(let i=0;i<drafts.length;i++)for(let j=0;j<i;j++){
    const left=previews[i],right=previews[j];
    if(drafts[i].studentId&&drafts[i].studentId===drafts[j].studentId&&left&&right&&
      (left.kind==="new"||left.kind==="correct")&&(right.kind==="new"||right.kind==="correct")&&
      overlaps(left.times.start,left.times.end,right.times.start,right.times.end)){
      duplicatePairs.add(drafts[i].key);duplicatePairs.add(drafts[j].key);
    }
  }
  const locked=disabled||busy||Boolean(pending)||!data||!week;
  const active=students.filter(s=>(s.lifecycleStatus??"active")==="active");
  const byGrade=groupByGrade(active);
  const gradedIds=groupByGrade(students).flatMap(g=>g.students.map(s=>s.id));
  const rank=(id:string)=>id?gradedIds.indexOf(id):gradedIds.length;
  const matchingGrade=new Set(byGrade.filter(g=>!grade||g.key===grade).flatMap(g=>g.students.map(s=>s.id)));
  const filtered=drafts.filter(row=>{
    const student=students.find(s=>s.id===row.studentId);
    return (!grade||!student||matchingGrade.has(student.id))&&normalizeName(student?.alias??row.name).includes(normalizeName(search));
  }).sort((a,b)=>rank(a.studentId)-rank(b.studentId));
  function update(key:string,fields:Partial<Draft>){
    setDrafts(rows=>rows.map(row=>row.key===key?{...row,...fields,touched:true,feedback:undefined}:row));
  }
  function paste(){
    if(!raw.trim()||raw.length>120000){setNotice("请输入合计不超过 120000 字的原文。");return;}
    const parsed=parseBackfillPaste(raw);
    if(!parsed.length||parsed.length>100){setNotice("每次粘贴 1 至 100 行有效内容。");return;}
    let added=0;
    const next=[...drafts];
    for(const item of parsed){
      if(next.some(row=>row.original&&row.original===item.original))continue;
      const names=students.filter(student=>normalizeName(student.alias)===normalizeName(item.name)&&item.name);
      const id=names.length===1?names[0].id:"";
      const empty=id?next.findIndex(row=>row.studentId===id&&!row.touched&&!row.attendanceId):-1;
      const draft=fresh(id,item);
      if(empty>=0)next[empty]=draft;else next.push(draft);
      added++;
    }
    setDrafts(next);setRaw("");
    setNotice(added?"已生成 "+added+" 行。请核对原文、学生、日期及推算结果。":"这些原文已在当前表格。");
  }
  function confirmNeeded(row:Draft,inferred:boolean) {return (Boolean(row.original)||inferred)&&!row.verified;}
  const actionable=drafts.filter((row,i)=>{
    const p=previews[i];
    return row.touched&&p&&(p.kind==="new"||p.kind==="correct"&&Boolean(row.reason.trim()))&&
      !duplicatePairs.has(row.key)&&!confirmNeeded(row,Boolean(p.times.inferred));
  });
  const learning=drafts.filter((row,i)=>{
    const p=previews[i];
    return row.touched&&!row.learningDone&&row.subject.trim()&&row.content.trim()&&(!!row.attendanceId||p?.kind==="existing")&&
      p?.kind==="existing"&&p.visit&&!confirmNeeded(row,Boolean(p.times.inferred));
  });
  function settle(item:Work,id:string){
    setDrafts(rows=>rows.map(row=>{
      if(row.key!==item.key)return row;
      if(item.kind==="learning")return {...row,learningDone:true,touched:false,feedback:"学习记录已登记或匹配，可在日报选用。"};
      return {...row,target:null,attendanceId:id,touched:Boolean(row.content.trim()),feedback:"考勤已保存。"};
    }));
  }
  async function execute(queue:Work[]){
    if(inFlight.current||!queue.length)return;
    inFlight.current=true;setBusy(true);
    let saved=0,failed=0,changed=false;
    try{
      for(const item of queue){
        let reply:Result<{id:string}>;
        try{reply=await item.run();}catch{reply={ok:false,code:"unknown",message:"保存结果待核对。"};}
        if(reply.ok){settle(item,reply.value.id);saved++;changed=true;setPending(undefined);continue;}
        if(reply.code==="unknown"){
          setPending(item);
          setNotice("一项请求的保存结果待核对。请先重试原请求，其余行保留。");
          return;
        }
        setPending(undefined);failed++;
        setDrafts(rows=>rows.map(row=>row.key===item.key?{...row,feedback:reply.message}:row));
      }
      setNotice("已确认 "+saved+" 项"+(failed?"，"+failed+" 项待处理。":"。"));
    }finally{
      inFlight.current=false;setBusy(false);
      if(changed)onSaved();
    }
  }
  function saveAttendance(){
    void execute(actionable.map(row=>{
      const preview=previews[drafts.indexOf(row)];
      if(!preview||preview.kind!=="new"&&preview.kind!=="correct")throw Error("Missing current preview");
      const payload={kind:"correction" as const,id:preview.visit?.id??crypto.randomUUID(),requestId:crypto.randomUUID(),studentId:row.studentId,
        date,expectedRevision:preview.visit?.revision??0,inAt:preview.times.start,outAt:preview.times.end,
        reason:row.reason.trim()||"集中补录已核对的到离校时间",backfill:preview.details};
      return {key:row.key,kind:"clock",run:()=>api.attendanceClock(payload)};
    }));
  }
  function saveLearning(){
    void execute(learning.map(row=>{
      const preview=previews[drafts.indexOf(row)];
      const visit=preview?.visit;
      if(!visit)throw Error("Missing attendance for quick learning");
      const input={studentId:row.studentId,date,attendanceId:visit.id,attendanceRevision:visit.revision,
        subject:row.subject.trim(),content:row.content.trim(),supplement:row.supplement};
      return {key:row.key,kind:"learning",run:()=>api.addBackfillLearning(input)};
    }));
  }

  return <section className="course-section attendance-backfill" aria-label="集中补录" data-profile-switch-draft={dirty?"":undefined}>
    <header className="course-head"><div><h2>集中补录</h2><p className="muted">{date} · {slotLabel[slot]}。每行对应一次到离校。</p></div>
      {dirty&&<button type="button" className="secondary" disabled={busy||Boolean(pending)} onClick={()=>{setDrafts(initialRows());setRaw("");setNotice("");}}>清空未保存草稿</button>}
    </header>
    <details className="backfill-paste"><summary>粘贴 Excel 或事后记录</summary>
      <label>粘贴原文<textarea aria-label="粘贴原文" rows={3} value={raw} disabled={locked} onChange={e=>setRaw(e.target.value)}
        placeholder="例：合成学生甲 16:30离校 在校2小时 整理分数应用题"/></label>
      <p className="muted">无表头时按姓名、到校、离校、在校、学习、不计费、事项的列顺序粘贴。时长可填 2.5 小时或 150 分钟。</p>
      <button type="button" className="secondary" disabled={locked||!raw.trim()} onClick={paste}>解析并预览</button>
    </details>
    <div className="group-actions backfill-filters">
      <label>搜索姓名<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <label>年级<select value={grade} onChange={e=>setGrade(e.target.value)}><option value="">全部年级</option>
        {byGrade.map(g=><option key={g.key} value={g.key}>{g.label}</option>)}</select></label>
      <label>临时到课学生<select value={add} disabled={locked} onChange={e=>setAdd(e.target.value)}><option value="">请选择</option>
        {byGrade.filter(g=>!grade||g.key===grade).map(g=><optgroup key={g.key} label={g.label}>{g.students
          .filter(s=>normalizeName(s.alias).includes(normalizeName(search))).map(s=><option key={s.id} value={s.id}>{s.alias}</option>)}</optgroup>)}</select></label>
      <button type="button" className="secondary" disabled={locked||!add} onClick={()=>{setDrafts(rows=>[...rows,fresh(add)]);setAdd("");}}>添加一行</button>
    </div>
    {!data||!week?<p role="status">正在读取预计名单和原考勤…</p>:null}
    {notice&&<p className="notice" role="status">{notice}</p>}
    {pending&&<button type="button" className="secondary" disabled={busy} onClick={()=>void execute([pending])}>重试原请求</button>}
    <div className="course-table backfill-scroll"><table>
      <thead><tr><th>学生与收费</th><th>实际到校</th><th>实际离校</th><th>连续在校</th><th>实际学习</th><th>不计费</th><th>学习内容及督学事项</th><th>原记录及核对</th></tr></thead>
      <tbody>{filtered.map((row,index)=>{
        const student=students.find(s=>s.id===row.studentId);
        const label=student?.alias??(row.name||"待匹配学生");
        const stageGrade=student?.grade||"待匹配学生";
        const previousGrade=index>0?(students.find(s=>s.id===filtered[index-1].studentId)?.grade||"待匹配学生"):null;
        const siblingRows=row.studentId?drafts.filter(item=>item.studentId===row.studentId):[];
        const preview=previews[drafts.indexOf(row)];
        const variants=data?.visits.filter(v=>v.studentId===row.studentId&&v.kind==="clock")??[];
        const needsChargeReview=data?.reviews.find(e=>e.studentId===row.studentId&&e.basis?.id===preview?.visit?.id);
        const charge=needsChargeReview??preview?.visit?.entry;
        const rawSource=row.original||preview?.visit?.backfill?.original||row.baseline?.backfill?.original;
        const needsConfirm=confirmNeeded(row,Boolean(preview?.times?.inferred));
        const hours=preview?.times?hoursDisplay(preview.times.end-preview.times.start):"";
        const state=duplicatePairs.has(row.key)||needsConfirm?"冲突待核对":preview?statusLabel[preview.kind]:"待加载";
        const canCorrect=Boolean(preview?.visit?.kind==="clock"&&(preview.kind!=="existing"||row.target));
        const setField=(field:"start"|"end"|"onsite"|"study"|"nonBillable",title:string)=><input type="text"
          aria-label={label+" "+title} inputMode={field==="start"||field==="end"?"text":"decimal"} value={row[field]} disabled={locked}
          onChange={e=>update(row.key,{[field]:e.target.value,verified:false})}/>;
        return <Fragment key={row.key}>{stageGrade!==previousGrade&&<tr className="backfill-grade"><th colSpan={8}>{stageGrade}</th></tr>}
        <tr data-backfill-row={row.key}>
          <th scope="row">{student?<>{label}<small>{student.grade} · {feeLabels[data?.types[student.id]??"unknown"]}{siblingRows.length>1?
            " · 第 "+(siblingRows.indexOf(row)+1)+" 次":""}</small></>:
            <label>{label}<select aria-label={"匹配 "+label} value={row.studentId} disabled={locked}
              onChange={e=>update(row.key,{studentId:e.target.value,target:null,baseline:undefined,attendanceId:undefined,verified:false})}><option value="">选择学生</option>
              {groupByGrade(students).map(g=><optgroup key={g.key} label={g.label}>{g.students.map(s=><option key={s.id} value={s.id}>{s.alias}</option>)}</optgroup>)}</select></label>}
            {student&&row.original&&<button type="button" className="backfill-link" disabled={locked} onClick={()=>update(row.key,{studentId:"",target:null,baseline:undefined,attendanceId:undefined,verified:false})}>重选学生</button>}
          </th>
          <td>{setField("start","到校")}<small>{preview?.times?.inferred==="start"?"推算 "+clock(preview.times.start):""}</small></td>
          <td>{setField("end","离校")}<small>{preview?.times?.inferred==="end"?"推算 "+clock(preview.times.end):""}</small></td>
          <td>{setField("onsite","在校时长")}<small>{hours}</small></td>
          <td>{setField("study","学习时长")}</td>
          <td>{setField("nonBillable","不计费时长")}</td>
          <td><input aria-label={label+" 学科"} placeholder="登记学习时填写学科" maxLength={40} disabled={locked} value={row.subject}
            onChange={e=>update(row.key,{subject:e.target.value,learningDone:false,supplement:false})}/>
            <textarea aria-label={label+" 学习内容及督学事项"} rows={2} value={row.content} maxLength={500} disabled={locked}
              onChange={e=>update(row.key,{content:e.target.value,learningDone:false,supplement:false})}/>
            {row.feedback?.startsWith("同日已有")&&<label className="backfill-check"><input type="checkbox" checked={row.supplement} disabled={locked}
              onChange={e=>setDrafts(rows=>rows.map(r=>r.key===row.key?{...r,supplement:e.target.checked}:r))}/>核对后补充</label>}
          </td>
          <td><strong data-review={state==="冲突待核对"||state==="待更正考勤"}>{state}</strong>
            {preview&&"message" in preview&&row.touched&&<small>{preview.message}</small>}
            {duplicatePairs.has(row.key)&&<small>草稿中还有同学生的重叠行。</small>}
            {preview?.visit&&<small>原记录 {clock(preview.visit.inAt)||"—"}–{clock(preview.visit.outAt)||"—"} · 第 {preview.visit.revision} 版</small>}
            {charge&&<small>{needsChargeReview?"原课消待复核":"已有关联课消"} {hoursDisplay(charge.quantityMs)}{needsChargeReview?"":"，更正后须复核原流水。"}</small>}
            {(row.original||preview?.times?.inferred)&&<label className="backfill-check"><input type="checkbox" aria-label={label+" 确认原文及时间"} checked={row.verified}
              disabled={locked} onChange={e=>update(row.key,{verified:e.target.checked})}/>{row.statedDate?"核对原日期 "+row.statedDate+" 与录入时间":
                row.original?"确认学生、日期和时间":"确认推算时间"}</label>}
            {row.unclear&&<small>原文有未识别内容，核对后再保存。</small>}
            {rawSource&&<details><summary>查看粘贴原文</summary><pre>{rawSource}</pre></details>}
            {variants.length>0&&row.touched&&<label>更正原到离校<select aria-label={label+" 更正原记录"} value={row.target?.id??""} disabled={locked}
              onChange={e=>update(row.key,{target:variants.find(v=>v.id===e.target.value)??null,verified:false})}>
              <option value="">自动匹配原记录</option>{variants.map(v=><option key={v.id} value={v.id}>{clock(v.inAt)}–{clock(v.outAt)||"待补离校"} · 第 {v.revision} 版</option>)}</select></label>}
            {(canCorrect||row.target)&&<label>更正原因<input aria-label={label+" 更正原因"} value={row.reason} maxLength={500} disabled={locked}
              onChange={e=>update(row.key,{reason:e.target.value})}/></label>}
            {row.feedback&&<small role="status">{row.feedback}</small>}
            {row.touched&&preview?.kind==="existing"&&!row.content.trim()&&!needsConfirm&&
              <button type="button" className="backfill-link" disabled={locked} onClick={()=>setDrafts(rows=>rows.map(item=>
                item.key===row.key?{...item,touched:false,feedback:"与已有考勤一致。"}:item))}>确认匹配</button>}
            <button type="button" className="backfill-link" disabled={locked} onClick={()=>setDrafts(rows=>rows.filter(item=>item.key!==row.key))}>移出表格</button>
          </td>
        </tr></Fragment>;
      })}</tbody>
    </table></div>
    {data&&week&&!filtered.length&&<p className="muted">当前范围没有补录行。可添加临时学生或粘贴记录。</p>}
    <footer className="backfill-actions">
      <span className="muted">共 {drafts.length} 行 · {actionable.length} 行考勤可保存 · {learning.length} 行学习内容待确认</span>
      <button type="button" className="secondary" disabled={locked||!learning.length} onClick={saveLearning}>确认登记学习内容</button>
      <button type="button" className="primary" disabled={locked||!actionable.length} onClick={saveAttendance}>保存有效考勤</button>
    </footer>
  </section>;
}
