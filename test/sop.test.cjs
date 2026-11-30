const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID,createHash}=require("node:crypto");
const {mkdtempSync,realpathSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {WorkspaceDatabase}=require("../build/database.js");
const {OperationsDatabase}=require("../build/operations.js");
const {WorkLogDatabase}=require("../build/worklog.js");
const {GrowthProfileDatabase}=require("../build/growth-profile.js");
const {IntakeStore}=require("../build/student-intake.js");
const {readSopWeek,readSopDraft,parseSopTemplate,sopTemplateBytes}=require("../build/sop.js");
const {newSopTask,emptySopDefinition}=require("../build/sop-model.js");
const {shanghaiMinute}=require("../build/schedule-calendar.js");
const {captureProtection,ProtectionFiles,validateProtection}=require("../build/offline-protection.js");
const {businessExportDocument,businessExportPayload}=require("../build/business-export.js");

const week="2026-12-28", tuesday="2026-12-29", following="2027-01-04";
const request=(kind,fields)=>({kind,requestId:randomUUID(),...fields});
const item=(patch={})=>({...emptySopDefinition(),title:"合成核对任务",id:randomUUID(),day:1,enabled:true,
  metrics:[{label:"合成表格",unit:"份",requiredMin:2,requiredMax:4}],...patch});
const template=(tasks,patch={})=>request("template",{expectedRevision:0,effectiveWeek:week,sourceSha256:null,tasks,...patch});
const enable=week=>request("enable",{week});
function localDir(){return mkdtempSync(join(realpathSync.native(tmpdir()),"sw-sop-synthetic-"));}
function openM1(dir,version=17){return WorkspaceDatabase.open(join(dir,"mvp.sqlite3"),join(dir,"mvp.initialized"),version);}
function fixture(t,dir=localDir()){
  const m1=openM1(dir);
  t.after(()=>m1.close());
  return {m1,db:m1.protectionConnection(),view:(start=week)=>readSopWeek(m1.protectionConnection(),start)};
}
function fixedClock(t,on=tuesday,at="20:00"){ t.mock.method(Date,"now",()=>shanghaiMinute(on,at)); }

test("SOP local template import and export reject malformed metrics and preserve original file digest",t=>{
  fixedClock(t,week);
  const f=fixture(t),tasks=[item({description:"合成文字\n多行",timeLabel:"上午",link:"plan"}),item({enabled:false})];
  const bytes=Buffer.from("\uFEFF"+JSON.stringify({kind:"supervisor-sop-template",schema:1,tasks}));
  const incoming=parseSopTemplate(bytes);
  assert.deepEqual(incoming.tasks,tasks);
  assert.equal(incoming.sourceSha256,createHash("sha256").update(bytes).digest("hex"));
  const command=template(incoming.tasks,{sourceSha256:incoming.sourceSha256});
  f.m1.saveSop(command);
  f.m1.saveSop(command);
  assert.equal(f.view().template.revision,1);
  assert.equal(f.view().template.sourceSha256,incoming.sourceSha256);
  assert.deepEqual(parseSopTemplate(Buffer.from(sopTemplateBytes(f.view().template))).tasks,tasks);
  assert.throws(()=>f.m1.saveSop({...command,effectiveWeek:following}),{code:"conflict"});
  assert.throws(()=>parseSopTemplate(Buffer.from([255])),{code:"invalid"});
  assert.throws(()=>parseSopTemplate(Buffer.alloc(128*1024+1)),{code:"invalid"});
  assert.throws(()=>f.m1.saveSop(template([tasks[0],tasks[0]],{expectedRevision:1})),{code:"invalid"});
  assert.throws(()=>f.m1.saveSop(template([item({metrics:[{label:"合成",unit:"个",requiredMin:8,requiredMax:2}]})],{expectedRevision:1})),{code:"invalid"});
});

test("SOP enables a week once and fixes template identity across year, reschedule and later disablement",t=>{
  fixedClock(t);
  const f=fixture(t),old=item({start:"08:00",end:"09:00"}),second=item({day:6,title:"合成周末计划"});
  f.m1.saveSop(template([old,second]));
  const creation=enable(week);
  f.m1.saveSop(creation);
  const before=f.view();
  assert.deepEqual(before.tasks.map(task=>task.scheduledOn),[tuesday,"2027-01-03"]);
  f.m1.saveSop(creation); f.m1.saveSop(enable(week));
  assert.deepEqual(f.view(),before);
  f.m1.saveSop(template([{...second,day:1},{...old,enabled:false}],{expectedRevision:1,effectiveWeek:following}));
  f.m1.saveSop(enable(following));
  assert.equal(f.view().templateRevision,1);
  assert.deepEqual(f.view().tasks,before.tasks);
  const after=f.view(following);
  assert.equal(after.templateRevision,2);
  assert.equal(after.tasks.length,1);
  assert.equal(after.tasks[0].scheduledOn,"2027-01-05");
  assert.notEqual(after.tasks[0].id,before.tasks[0].id);
  assert.throws(()=>f.m1.saveSop(enable("2026-12-30")),{code:"invalid"});
});

test("SOP execution retains unknown quantities, exact retries, optimistic revisions and manual tasks",t=>{
  fixedClock(t);
  const f=fixture(t),spec=item({start:"08:00",end:"09:00"});
  f.m1.saveSop(template([spec]));
  f.m1.saveSop(enable(week));
  const [initial]=f.view().tasks;
  const input={...initial,state:"active",actualOn:tuesday,actualTime:"15:20",quantities:[{personal:3,completed:0}],notes:"合成过程"};
  const edit=request("task",{week,id:initial.id,expectedRevision:0,task:input});
  f.m1.saveSop(edit); f.m1.saveSop(edit);
  let actual=f.view().tasks[0];
  assert.deepEqual(actual.quantities,[{personal:3,completed:0}]);
  assert.equal(actual.actualTime,"15:20");
  const shift=request("task",{week,id:initial.id,expectedRevision:1,task:{...actual,state:"deferred",scheduledOn:"2026-12-30",notes:"合成延期"}});
  f.m1.saveSop(shift); f.m1.saveSop(edit);
  actual=f.view().tasks[0];
  assert.deepEqual([actual.state,actual.scheduledOn,actual.revision],["deferred","2026-12-30",2]);
  assert.throws(()=>f.m1.saveSop({...edit,requestId:randomUUID()}),{code:"conflict"});
  assert.throws(()=>f.m1.saveSop({...shift,requestId:randomUUID(),expectedRevision:2,task:{...actual,actualOn:"2026-12-31"}}),{code:"invalid"});
  const manual=request("task",{week,id:randomUUID(),expectedRevision:0,task:newSopTask({...emptySopDefinition(),title:"合成临时任务"},"2026-12-30")});
  f.m1.saveSop(manual); f.m1.saveSop(manual);
  assert.deepEqual(f.view().tasks.map(task=>task.origin),["template","manual"]);
  const check=f.db.prepare("SELECT revision,actual_at FROM sop_task_events WHERE task_id=? ORDER BY revision").all(initial.id);
  assert.deepEqual(check.map(row=>[row.revision,row.actual_at]),[[1,shanghaiMinute(tuesday,"15:20")],[2,shanghaiMinute(tuesday,"15:20")]]);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM sop_task_events").get().n,3);
});

test("SOP summary uses only recorded facts, detects changes and preserves saved snapshots",t=>{
  fixedClock(t);
  const f=fixture(t);
  f.m1.saveSop(template([item(),item({title:"合成待办"})]));
  f.m1.saveSop(enable(week));
  const sources=[
    {kind:"work",id:randomUUID(),version:10,status:"done"},
    {kind:"attendance",id:randomUUID(),version:3},
    {kind:"parent",id:randomUUID(),version:1},
    {kind:"archive",id:randomUUID(),version:"a".repeat(64)},
  ];
  const [task]=f.view().tasks;
  const change=request("task",{week,id:task.id,expectedRevision:0,task:{...task,state:"done",
    quantities:[{personal:3,completed:2}],outcome:"合成成果已登记"}});
  f.m1.saveSop(change);
  const initial=readSopDraft(f.db,week,sources,1);
  assert.match(initial.text.completion,/未开始 1 项.*已完成 1 项/);
  assert.match(initial.text.workload,/已确认实际到课 1 次.*1 组到课记录待核对/);
  assert.match(initial.text.workload,/合成表格 2 份/);
  assert.match(initial.text.feedback,/尚无/);
  assert.match(initial.text.documents,/合成成果已登记/);
  const save=request("summary",{week,expectedRevision:0,sourceDigest:initial.sourceDigest,text:{...initial.text,next:"合成下周计划"}});
  f.m1.saveSop(save,{week,sources,attendanceUnresolved:1});
  const saved=f.view().summaries[0];
  const revised=[...sources,{kind:"parent",id:randomUUID(),version:2}];
  f.m1.saveSop(save,{week,sources:revised,attendanceUnresolved:1});
  assert.throws(()=>f.m1.saveSop({...save,requestId:randomUUID(),expectedRevision:1},{week,sources:revised,attendanceUnresolved:1}),{code:"conflict"});
  const reread=readSopDraft(f.db,week,revised,1);
  assert.equal(reread.text.next,"合成下周计划");
  assert.notEqual(initial.sourceDigest,reread.sourceDigest);
  f.m1.saveSop(request("summary",{week,expectedRevision:1,sourceDigest:reread.sourceDigest,text:reread.text}),
    {week,sources:revised,attendanceUnresolved:1});
  assert.deepEqual(f.view().summaries[1],saved);
});

test("SOP writes and fixed references survive five-store SWBACK2, business export, and an independent profile",async t=>{
  fixedClock(t);
  const f=fixture(t),dir=localDir(),m1=openM1(dir);
  t.after(()=>m1.close());
  const [work,growth,intake]=[[WorkLogDatabase,"worklog"],[GrowthProfileDatabase,"growth"],[IntakeStore,"student-intake"]]
    .map(([Store,key])=>Store.open(join(dir,key+".sqlite3"),join(dir,key+".initialized")));
  const ops=OperationsDatabase.open(dir,m1,true);
  t.after(()=>{for(const store of [ops,intake,growth,work])store.close();});
  const student=m1.createStudent({id:randomUUID(),alias:"合成学生",grade:"七年级",subjects:"数学",goal:"",notes:""});
  const visit=ops.groupedAttendance().apply(request("visit",{studentId:student.id,date:tuesday,slot:"day",add:true,
    expectedRevision:0,status:"attended",studySeconds:5400})).visit;
  const sources=[{kind:"attendance",id:visit.id,version:visit.revision}];
  m1.saveSop(template([item({link:"attendance"})]));
  m1.saveSop(enable(week));
  const db=m1.protectionConnection(), [old]=readSopWeek(db,week).tasks;
  m1.saveSop(request("task",{week,id:old.id,expectedRevision:0,task:{...old,state:"done",outcome:"合成核对完成"}}));
  const draft=readSopDraft(db,week,sources);
  m1.saveSop(request("summary",{week,expectedRevision:0,sourceDigest:draft.sourceDigest,text:draft.text}),
    {week,sources,attendanceUnresolved:0});
  const original=readSopWeek(db,week);
  assert.deepEqual(f.view().tasks,[]);
  const bytes=captureProtection([m1,work,growth,intake,ops],"0.7.0",2,17);
  assert.equal(validateProtection(bytes).summary.m1Version,17);
  const archive=new ProtectionFiles(join(__dirname,"../build/recovery-io.exe"));
  const restored=await archive.restore(dir,bytes);
  assert.deepEqual((await archive.inspect(dir,restored.profileName,2,17)).bytes,bytes);
  const document=businessExportDocument(bytes,false);
  assert.equal(document.tables.length,47);
  for(const table of ["sop_template_revisions","sop_weeks","sop_week_tasks","sop_task_events","sop_week_summaries","attendance_group_visits"])
    assert.equal(document.tables.find(row=>row.table===table).exportedRows,1,table);
  const exportFiles=await businessExportPayload(document);
  assert(exportFiles.files.every(file=>file.bytes.length>0));
  assert.deepEqual(readSopWeek(db,week),original);
  const oldVersion=openM1(localDir(),16);
  try{assert.throws(()=>oldVersion.saveSop(enable(week)),{code:"invalid"});}finally{oldVersion.close();}
});
