const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID}=require("node:crypto");
const {DatabaseSync}=require("node:sqlite");
const {join}=require("node:path");
const {exportFixture}=require("./export-fixture.cjs");
const {WorkspaceDatabase}=require("../build/database.js");
const {newReportDraft,newReportSlot,renderReportBody,useReportStructure,reportSummaryDraft}=require("../build/daily-report-model.js");
const {readReportDay,listReportDays,lastReportOfType,reportStudentReferences,verifyReportStructure,
 listReportReferences,readReportReference}=require("../build/daily-report.js");
const {readExpectedWeek,expectedAttendance,planningDay}=require("../build/weekly-planning.js");
const {readReportFacts,reportAttendance,recentReportLearning}=require("../build/daily-report-sources.js");
const {captureProtection,prepareProtectionRestore,ProtectionFiles,validateProtection}=require("../build/offline-protection.js");
const {businessExportDocument,businessExportPayload}=require("../build/business-export.js");
const {blankRoster}=require("../build/group-attendance.js");
const {shanghaiMinute,shiftDate}=require("../build/schedule-calendar.js");
const {readSopWeek}=require("../build/sop.js");
const {emptySopDefinition}=require("../build/sop-model.js");

const week="2027-01-04",fri="2027-01-08",sat="2027-01-09",sun="2027-01-10";
const identity={campus:"合成校区",role:"合成岗位",teacher:"合成老师"};
const defaults={revision:0,identity,items:[]};
const use=(text,state="ready",ref)=>({id:randomUUID(),text,state,...(ref?{ref}:{})});
const request=(kind,fields)=>({kind,requestId:randomUUID(),...fields});
const input=(date,draft,body,state="confirmed",expectedRevision=0,origin="composed")=>request("report",{date,draft,body,state,expectedRevision,origin});
const stores=f=>({m1:f.m1.protectionConnection(),ops:f.operations.protectionConnection(),work:f.work.protectionConnection()});

test("weekday, full weekend and brief report formatting keep headings, per-slot numbering and unknown values",()=>{
 const mid=newReportDraft(fri,defaults);
 mid.slots=[{...newReportSlot("a","9:00-12:00"),items:[use("合成记录一"),use("合成记录二"),use("待核对旧内容","review")]},
   {...newReportSlot("b","13:00-15:00"),items:[use("合成登记")]}];
 mid.monthWeek="人工确认周次";mid.studentCount="16";mid.summary="合成总结";mid.plan="合成计划";
 assert.equal(renderReportBody(fri,mid),[
  "合成校区 合成岗位  合成老师","日期：1月8号  周五","人工确认周次","带生人数：16人","工作内容：",
  "⏰9:00-12:00","1.合成记录一","2.合成记录二","⏰13:00-15:00","1.合成登记","今日总结：","1.合成总结","明日计划：","1.合成计划",
 ].join("\n"));
 const weekend=newReportDraft(sun,defaults,"weekend");
 weekend.nextWeek=true;
 assert.equal(renderReportBody(sun,weekend),[
  "合成校区 合成岗位  合成老师","日期：1月10日  星期日","1月第2周","带生人数：","工作内容：",
  "⏰8:00-10:00","1.","⏰10:00-12:00","1.","","","应出勤人数","实际出勤人数","出勤率：","","",
  "⏰14:00-16:00","1.","⏰16:00-18:00","1.","","","应出勤人数","实际出勤人数","出勤率：","","",
  "数据汇总","应出勤:","实际出勤:","出勤率:","","","今日课消：","当月总课消:","","",
  "今日总结：","1.","下周计划：","1.",
 ].join("\n"));
 const brief=renderReportBody(sun,{...weekend,type:"brief"});
 assert.equal(brief.split("\n")[1],"日期：1月10号  周日");
 assert.equal(brief.split("\n").filter(line=>line.startsWith("⏰")).length,4);
 assert.doesNotMatch(brief,/出勤|课消|数据汇总/);
 const inherited=useReportStructure(sat,defaults,{...mid,todayLessons:"9",summary:"旧总结",nextWeek:true});
 assert.deepEqual(inherited.slots.map(slot=>[slot.time,slot.items]),[["9:00-12:00",[]],["13:00-15:00",[]]]);
 assert.deepEqual([inherited.studentCount,inherited.todayLessons,inherited.summary,inherited.nextWeek],["","","",false]);
});

test("campus weekend default prints per-slot heads and keeps manual totals outside the company rate",()=>{
 const draft=newReportDraft(sat,defaults);
 assert.equal(draft.type,"branch");
 assert.equal(draft.templateVersion,2);
 draft.slots[0].heads={expected:"7",actual:""};
 draft.slots[0].items=[{...use("合成重复工作"),category:"督学管理"},use("尚待核对","review")];
 draft.slots[1].items=[{...use("合成重复工作"),category:"督学管理"},{...use("合成课堂整理"),category:"督学管理"}];
 draft.attendance.day.rate="99%";
 draft.monthLessons="合成月累计";
 draft.plan="休息";
 assert.equal(reportSummaryDraft(draft.slots),"督学管理：合成重复工作；合成课堂整理");
 const expected=[
  "合成校区 合成岗位  合成老师","日期：1月9号  周六","1月第2周","带生人数：","工作内容：",
  "⏰08:00—10:00","应出勤：7","实际出勤：","1.合成重复工作",
  "⏰10:00—12:00","应出勤：","实际出勤：","1.合成重复工作","2.合成课堂整理",
  "⏰14:00—16:00","应出勤：","实际出勤：","1.",
  "⏰16:00—18:00","应出勤：","实际出勤：","1.",
  "今日总结：","1.","明日计划：","1.休息","今日课消：","出勤率：","截止目前课消总计：",
 ].join("\n");
 assert.equal(renderReportBody(sat,draft),expected);
 const campusDate="2026-11-29";
 for(const [input,printed] of [["20","20人"],["20人","20人"],["２０","２０人"],["",""],["待核对","待核对"]]){
  assert.deepEqual(renderReportBody(campusDate,{...draft,studentCount:input,monthWeek:"11月第4周（人工确认）"}).split("\n").slice(0,4),
   ["合成校区 合成岗位  合成老师","日期：11月29号  周日","11月第4周（人工确认）","带生人数："+printed]);
 }
 assert.equal(renderReportBody(campusDate,{...draft,type:"weekend",templateVersion:1,studentCount:"20"}).split("\n")[3],"带生人数：20");
 draft.nextWeek=true;draft.branchRate="已核对的人工值";draft.branchLessonTotal="合成校区累计";
 assert.match(renderReportBody(sat,draft),/下周计划：\n1.休息\n今日课消：\n出勤率：已核对的人工值/);
 assert.match(renderReportBody(sat,draft),/截止目前课消总计：合成校区累计$/);
 assert.doesNotMatch(renderReportBody(sat,{...draft,type:"weekend",templateVersion:1}),/合成校区累计/);
 assert.equal(useReportStructure(sun,defaults,draft).slots[0].heads,undefined);
});

test("saved text is immutable across confirmation and repair, with idempotency, history and student-specific references",t=>{
 const f=exportFixture(t,1,18),db=stores(f).m1;
 const common={id:randomUUID(),category:"学习规划",text:"合成已核对事项",enabled:true};
 const settings=f.m1.saveDailyReport(request("settings",{expectedRevision:0,identity,items:[common]}));
 const draft=newReportDraft(fri,settings);
 const missing={kind:"learning",id:randomUUID(),revision:"1",studentIds:[randomUUID()]};
 draft.slots[0].items=[use("错误学生","ready",missing)];
 assert.throws(()=>f.m1.saveDailyReport(input(fri,draft,"合成正文")),{code:"invalid"});
 draft.slots[0].items=[use("需核对的旧问题","review",{kind:"library",id:common.id,revision:"1",studentIds:[f.studentId]})];
 assert.throws(()=>f.m1.saveDailyReport(input(fri,draft,"合成正文")),{code:"invalid"});
 const saved=f.m1.saveDailyReport(input(fri,draft,"合成草稿","draft"));
 draft.slots[0].items[0].state="ready";
 const raw="  合成手工正文：\r\n1.保留标点和尾空格  \r\n";
 const confirm=input(fri,draft,raw,"confirmed",saved.revision,"pasted");
 const first=f.m1.saveDailyReport(confirm);
 assert.deepEqual(f.m1.saveDailyReport(confirm),first);
 assert.throws(()=>f.m1.saveDailyReport({...confirm,body:"更改后"}),{code:"conflict"});
 assert.throws(()=>f.m1.saveDailyReport(input(fri,draft,"合成陈旧请求","draft",1)),{code:"conflict"});
 assert.deepEqual(reportStudentReferences(db,sat,f.studentId),[],"structured content removed from confirmed text is not history");
 const revised=f.m1.saveDailyReport(input(fri,draft,"合成确认版第二次修订\n1.需核对的旧问题","confirmed",2));
 assert.deepEqual(readReportDay(db,fri).history.map(item=>item.body),[revised.body,raw,saved.body]);
 assert.equal(first.confirmedAt,first.savedAt);
 assert.equal(lastReportOfType(db,sat,"weekday").revision,3);
 assert.equal(listReportDays(db,fri,sat)[0].confirmedRevision,3);
 assert.deepEqual(reportStudentReferences(db,sat,f.studentId).map(row=>[row.status,row.text]),[[fri+" · 历史参考","需核对的旧问题"]]);
 assert.equal(readReportDay(db,sun).history.length,0);
 verifyReportStructure(db);
 db.prepare("UPDATE daily_report_revisions SET body=? WHERE report_on=? AND revision=2").run("合成被改内容",fri);
 assert.throws(()=>verifyReportStructure(db),{code:"recovery"});
});

test("sources are selected by institution date and attendance estimates flag temporary arrivals",t=>{
 let now=shanghaiMinute(week,"09:00");t.mock.method(Date,"now",()=>now);
 const f=exportFixture(t,0,18), db=stores(f);
 const student=alias=>f.m1.createStudent({id:randomUUID(),alias,grade:"七年级",subjects:"数学",goal:"",notes:""});
 const a=student("合成到课甲"),b=student("合成临时乙");
 const group=f.operations.groupedAttendance(),roster=blankRoster();
 assert.equal(reportAttendance(sat,group.view(week),group.stats(sat,sat),readExpectedWeek(f.operations,week)).values.am.expected,"");
 roster["sat-am"]=[a.id];roster["sat-pm"]=[a.id];
 group.apply(request("template",{expectedRevision:0,effectiveWeek:week,roster}));group.apply(request("enable",{week}));
 const def={...emptySopDefinition(),id:randomUUID(),day:5,enabled:true,title:"合成已完成 SOP"};
 f.m1.saveSop(request("template",{expectedRevision:0,effectiveWeek:week,sourceSha256:null,tasks:[def]}));
 f.m1.saveSop(request("enable",{week}));
 now=shanghaiMinute(sat,"19:00");
 const modify=(v,changes)=>group.apply(request("visit",{studentId:v.studentId,date:sat,slot:v.slot,expectedRevision:v.revision,...changes}));
 const dayRows=group.view(week).visits.filter(v=>v.date===sat);
 assert.equal(reportAttendance(sat,group.view(week),group.stats(sat,sat),readExpectedWeek(f.operations,week)).values.am.actual,"");
 for(const v of dayRows)modify(v,{status:"attended"});
 modify({studentId:b.id,slot:"am",revision:0},{status:"attended",add:true});
 const [task]=readSopWeek(db.m1,week).tasks;
 f.m1.saveSop(request("task",{week,id:task.id,expectedRevision:0,task:{...task,state:"done",actualOn:sat,actualTime:"18:00"}}));
 const work=f.work.save({id:randomUUID(),studentId:null,title:"合成待处理工作",workDate:sat,startedAt:"",notes:"",nextStep:""},()=>true);
 const concern=f.m1.createParentConcern({requestId:randomUUID(),studentId:a.id,reportedOn:fri,role:"guardian",category:"homework",concern:"合成过去诉求",nextOn:""});
 f.m1.appendParentFollowUp({requestId:randomUUID(),studentId:a.id,concernId:concern.requestId,expectedRevision:0,
  followedOn:sat,status:"in_progress",note:"合成已登记跟进",nextOn:""});
 f.m1.addQuickLesson(db.ops,{id:randomUUID(),studentId:a.id,date:sat,subject:"数学",content:"合成练习",completion:"partial",mastery:"unassessed",
  tags:[],problem:"",intervention:"合成步骤提醒",next:"",source:"other",attendanceId:null,taskId:null,priorTaskId:null,planning:null});
 const office={entries:[{integrity:"ok",record:{status:"generated",kind:"weekly",id:randomUUID(),sha256:"a".repeat(64),
  createdAt:new Date(now).toISOString(),sources:[{studentId:a.id}]}}]};
 const result=readReportFacts(db,sat,f.m1.students(),group.view(week),group.stats(sat,sat),office,readExpectedWeek(f.operations,week));
 assert.deepEqual(result.statistics.values,{
  am:{expected:"1",actual:"2",rate:""},pm:{expected:"1",actual:"1",rate:"100%"},day:{expected:"1",actual:"2",rate:""},
 });
 assert.equal(result.statistics.halfDayVisits,3);
 assert.equal(result.statistics.needsReview,true);
 assert.equal(result.activeStudents,2);
 assert.deepEqual([...new Set(result.candidates.map(row=>row.ref.kind))].sort(),["attendance","learning","office","parent","sop","work"]);
 assert.equal(result.candidates.find(row=>row.ref.id===work.id).text,"待处理：合成待处理工作");
 assert(!result.candidates.some(row=>row.text.includes("合成过去诉求")));
 assert(!result.candidates.some(row=>row.text.includes("电话")));
 assert.equal(result.candidates.filter(row=>row.ref.kind==="attendance").length,3);
 assert.match(recentReportLearning(db.m1,sat,a.id).find(row=>row.text.includes("合成练习")).detail,/教师干预：合成步骤提醒/);
 assert.deepEqual(recentReportLearning(db.m1,fri,a.id),[]);
});

function dumpImages(bytes){
 return validateProtection(bytes).images.map(data=>{
  const db=new DatabaseSync(":memory:");
  try{
   db.deserialize(data);
   return new Map(db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
    .map(({name,sql})=>{
      const columns=db.prepare("PRAGMA table_info("+name+")").all().map(row=>row.name);
      const query=db.prepare("SELECT * FROM "+name+" ORDER BY "+columns.join(","));
      query.setReadBigInts(true);
      return [name,{sql,columns,rows:query.all()}];
    }));
  }finally{db.close();}
 });
}
test("v17 independent recovery preserves all 47 tables, while SWBACK2 and full exports retain v18 report history",async t=>{
 const old=exportFixture(t,1,17),active=exportFixture(t,1,18);
 const backup=(f,version)=>captureProtection(f.stores,"0.7.1",2,version);
 const v17=backup(old,17),before=dumpImages(v17),migrated=prepareProtectionRestore(v17,2,18),after=dumpImages(migrated);
 assert.equal(before.reduce((total,db)=>total+db.size,0),47);
 for(const [i,tables] of before.entries())for(const [name,row] of tables)assert.deepEqual(after[i].get(name),row,name);
 for(const name of ["daily_report_settings","daily_report_revisions"])assert.deepEqual(after[0].get(name).rows,[]);
 assert.deepEqual(prepareProtectionRestore(migrated,2,18),migrated);
 assert.deepEqual(dumpImages(v17),before);
 assert.throws(()=>prepareProtectionRestore(migrated,2,17),/不能降级恢复/);
 const files=new ProtectionFiles(join(__dirname,"../build/recovery-io.exe"));
 const restored=await files.restore(old.dir,migrated,true);
 await assert.rejects(files.inspect(old.dir,restored.profileName,2,17,"activation"));
 assert.deepEqual((await files.inspect(old.dir,restored.profileName,2,18,"activation")).bytes,migrated);
 const path=join(restored.location,"data");
 assert.throws(()=>WorkspaceDatabase.open(join(path,"mvp.sqlite3"),join(path,"mvp.initialized"),17),{code:"recovery"});
 const settings=active.m1.saveDailyReport(request("settings",{expectedRevision:0,identity,items:[]}));
 const draft=newReportDraft(fri,settings),body="合成带 emoji ⏰\n\n  最后一行有空格  ";
 const revision=active.m1.saveDailyReport(input(fri,draft,body,"confirmed",0,"pasted"));
 const bytes=backup(active,18),copy=await files.restore(active.dir,bytes,true);
 assert.deepEqual((await files.inspect(active.dir,copy.profileName,2,18,"activation")).bytes,bytes);
 const restoredPath=join(copy.location,"data");
 const store=WorkspaceDatabase.open(join(restoredPath,"mvp.sqlite3"),join(restoredPath,"mvp.initialized"),18);
 try{assert.deepEqual(readReportDay(store.protectionConnection(),fri),{history:[revision],settings});}finally{store.close();}
 const document=businessExportDocument(bytes,false);
 assert.equal(document.tables.length,49);
 assert.equal(document.tables.find(row=>row.table==="daily_report_revisions").rows[0].body,body);
 const payload=await businessExportPayload(document);
 const json=JSON.parse(payload.files.find(file=>file.name==="business-data.json").bytes.toString());
 assert.equal(json.tables.find(row=>row.table==="daily_report_revisions").rows[0].body,body);
 assert(payload.files.find(file=>file.name==="business-data.xlsx").bytes.length>0);
});

test("handover and company originals never become personal reports or student records, and are protected in v19",async t=>{
 const old=exportFixture(t,1,18),next=exportFixture(t,1,19);
 const oldConfig=old.m1.saveDailyReport(request("settings",{expectedRevision:0,identity,items:[]}));
 const originalDraft=newReportDraft(fri,oldConfig);
 old.m1.saveDailyReport(input(fri,originalDraft,"合成早期本人日报"));
 const backup=(f,v)=>captureProtection(f.stores,"0.7.1",2,v);
 const former=backup(old,18),before=dumpImages(former),upgraded=prepareProtectionRestore(former,2,19),after=dumpImages(upgraded);
 for(const [i,tables] of before.entries())for(const [name,row] of tables)assert.deepEqual(after[i].get(name),row,name);
 assert.deepEqual(after[0].get("daily_report_references").rows,[]);
 const from17=exportFixture(t,1,17),old17=backup(from17,17),before17=dumpImages(old17),after17=dumpImages(prepareProtectionRestore(old17,2,19));
 for(const [i,tables] of before17.entries())for(const [name,row] of tables)assert.deepEqual(after17[i].get(name),row,name);
 assert.equal(after17.reduce((n,db)=>n+db.size,0),50);
 assert.throws(()=>prepareProtectionRestore(upgraded,2,18),/不能降级/);

 const db=stores(next).m1,raw="  合成交接原文\r\n\r\n原文尾部  ";
 const archiveInput=request("reference",{expectedRevision:0,date:sat,referenceKind:"handover",title:"合成交接",body:raw});
 const archived=next.m1.saveDailyReport(archiveInput);
 assert.deepEqual(next.m1.saveDailyReport(archiveInput),archived);
 assert.throws(()=>next.m1.saveDailyReport({...archiveInput,body:"其他原文"}),{code:"conflict"});
 next.m1.saveDailyReport({...archiveInput,requestId:randomUUID(),referenceKind:"company",title:"合成公司模板"});
 assert.deepEqual(listReportDays(db,fri,sun),[]);
 assert.equal(readReportReference(db,archived.id).body,raw);
 assert.deepEqual(listReportReferences(db,fri,sun).map(row=>row.referenceKind).sort(),["company","handover"]);
 const studentHistory=next.m1.history(next.studentId);
 const combination={id:randomUUID(),title:"合成组合",time:"08:00—10:00",items:[{category:"督学管理",text:"合成巡堂"}]};
 const shortcut={id:randomUUID(),category:"学科辅导",text:"合成未核对摘录",enabled:true,studentId:next.studentId,usage:"clue",
  source:{kind:"handover",id:archived.id,revision:"1",studentIds:[next.studentId]}};
 const settingsInput=request("settings",{expectedRevision:0,identity,items:[shortcut],combinations:[combination]});
 assert.throws(()=>next.m1.saveDailyReport({...settingsInput,items:[{...shortcut,source:{...shortcut.source,id:randomUUID()}}]}),{code:"invalid"});
 const settings=next.m1.saveDailyReport(settingsInput);
 assert.deepEqual(readReportDay(db,sat).settings,settings);
 assert.deepEqual(next.m1.history(next.studentId),studentHistory);
 assert.deepEqual(reportStudentReferences(db,sun,next.studentId),[]);
 const draft=newReportDraft(sat,settings);
 next.m1.saveDailyReport(input(sat,draft,renderReportBody(sat,draft)));
 assert.equal(lastReportOfType(db,sun,"branch").draft.type,"branch");
 assert.equal(lastReportOfType(db,sun,"weekend"),null);
 assert.equal(listReportDays(db,fri,sun)[0].type,"branch");
 verifyReportStructure(db);
 const bytes=backup(next,19),pack=new ProtectionFiles(join(__dirname,"../build/recovery-io.exe"));
 const restored=await pack.restore(next.dir,bytes,true);
 assert.deepEqual((await pack.inspect(next.dir,restored.profileName,2,19,"activation")).bytes,bytes);
 const report=businessExportDocument(bytes,false);
 assert.equal(report.tables.length,50);
 assert(report.tables.find(row=>row.table==="daily_report_references").rows.every(row=>row.body===raw));
});

test("weekend report counts fixed and precise expected students once, with distinct half-day and daily totals",t=>{
 let now=shanghaiMinute(week,"09:00");t.mock.method(Date,"now",()=>now);
 const f=exportFixture(t,0,21), db=stores(f),group=f.operations.groupedAttendance(), roster=blankRoster();
 const add=alias=>f.m1.createStudent({id:randomUUID(),alias,grade:"七年级",subjects:"数学",goal:"",notes:""});
 const [fixed,first,second,leave,cancelled]=["合成固定","合成精确甲","合成精确乙","合成请假","合成取消"].map(add);
 roster["sat-am"]=[fixed.id,leave.id];roster["sat-pm"]=[fixed.id];
 group.apply(request("template",{expectedRevision:0,effectiveWeek:week,roster}));
 group.apply(request("enable",{week}));
 const record=(visit,changes)=>group.apply(request("visit",{studentId:visit.studentId,date:sat,slot:visit.slot,expectedRevision:visit.revision,...changes}));
 record(group.view(week).visits.find(v=>v.studentId===leave.id),{status:"leave"});
 const plans=[first,second,cancelled].map(student=>f.operations.saveAttendancePlan(request(undefined,{
  id:randomUUID(),studentId:student.id,expectedRevision:0,startAt:shanghaiMinute(sat,"09:00"),endAt:shanghaiMinute(sat,"11:00")
 })));
 f.operations.recordAttendance(request(undefined,{id:plans[2].id,studentId:cancelled.id,expectedRevision:1,action:"cancel",reason:"合成取消"}));
 const read=()=>readExpectedWeek(f.operations,week);
 const facts=()=>readReportFacts(db,sat,f.m1.students(),group.view(week),group.stats(sat,sat),null,read());
 assert.equal(facts().statistics.values.am.expected,"3");
 group.apply(request("plan",{studentId:first.id,date:sat,slot:"am",expectedRevision:0,expectedTemplateRevision:1,include:true}));
 assert.deepEqual(expectedAttendance(read(),sat,"am").students,new Set([fixed.id,first.id,second.id]));
 const summary=planningDay({...read(),week,hours:f.operations.scheduleConfiguration().hours,templateRevision:1,types:{}},
   sat,f.m1.students().map(row=>row.id));
 assert.deepEqual([summary.am,summary.pm,summary.total],[3,1,3]);
 now=shanghaiMinute(sat,"19:00");
 for(const [i,student] of [first,second].entries()){
  f.operations.recordAttendance(request(undefined,{id:plans[i].id,studentId:student.id,expectedRevision:1,
    action:"checkIn",at:shanghaiMinute(sat,"09:00")}));
  f.operations.recordAttendance(request(undefined,{id:plans[i].id,studentId:student.id,expectedRevision:2,
    action:"checkOut",at:shanghaiMinute(sat,"11:00")}));
 }
 for(const v of group.view(week).visits.filter(v=>v.studentId===fixed.id))record(v,{status:"attended"});
 const conflict=group.view(week).conflicts.find(v=>v.studentId===first.id&&v.phase==="actual");
 assert.equal(conflict,undefined,"a pending group does not add an independent actual visit");
 assert.deepEqual(facts().statistics.values,{am:{expected:"3",actual:"3",rate:"100%"},
  pm:{expected:"1",actual:"1",rate:"100%"},day:{expected:"3",actual:"3",rate:"100%"}});
 assert.equal(facts().statistics.halfDayVisits,4);
});

test("unmaterialized cycle expectations stay visible after the scheduled hour without writing attendance",t=>{
 let now=shanghaiMinute(week,"09:00");t.mock.method(Date,"now",()=>now);
 const f=exportFixture(t,0,21),db=stores(f),group=f.operations.groupedAttendance();
 const student=f.m1.createStudent({id:randomUUID(),alias:"合成周期学生",grade:"七年级",subjects:"数学",goal:"",notes:""});
 f.operations.changeCycleSchedule(request(undefined,{action:"rule",id:randomUUID(),studentId:student.id,expectedRevision:0,definition:{
  kind:"long_term",startsOn:sat,endsOn:null,paused:false,slots:[{id:randomUUID(),day:6,start:"09:00",end:"10:00"}]}}));
 now=shanghaiMinute(sat,"19:00");
 const read=()=>readExpectedWeek(f.operations,week);
 assert.deepEqual(expectedAttendance(read(),sat,"am").students,new Set([student.id]));
 assert.equal(reportAttendance(sat,group.view(week),group.stats(sat,sat),read()).values.am.expected,"1");
 assert.equal(db.ops.prepare("SELECT count(*) AS n FROM attendance_plans").get().n,0);
 assert.equal(group.stats(sat,sat).count,0);
 const future=shiftDate(sat,7);
 f.operations.changeCycleSchedule({action:"generate",from:future,to:future});
 const stored=f.operations.listAttendancePlans(shanghaiMinute(future,"00:00"),shanghaiMinute(shiftDate(future,1),"00:00"))[0];
 f.operations.recordAttendance(request(undefined,{id:stored.id,studentId:student.id,expectedRevision:1,action:"leave",reason:"合成请假"}));
 assert.equal(expectedAttendance(readExpectedWeek(f.operations,shiftDate(week,7)),future,"am").students.size,0);
});
