const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const {mkdtempSync,realpathSync} = require("node:fs");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const {test} = require("node:test");
const {WorkspaceDatabase} = require("../build/database.js");
const {OperationsDatabase} = require("../build/operations.js");
const {WorkLogDatabase} = require("../build/worklog.js");
const {GrowthProfileDatabase} = require("../build/growth-profile.js");
const {IntakeStore} = require("../build/student-intake.js");
const {blankRoster} = require("../build/group-attendance.js");
const {GroupAttendanceJournal} = require("../build/group-attendance-journal.js");
const {captureProtection,ProtectionFiles,validateProtection} = require("../build/offline-protection.js");
const {businessExportDocument,businessExportPayload} = require("../build/business-export.js");
const {readWeekFacts} = require("../build/learning-week-review.js");
const {readMonthlySignin} = require("../build/signin-sheets.js");
const {shanghaiMinute} = require("../build/schedule-calendar.js");

function fixture(t, count=2){
 const dir=mkdtempSync(join(realpathSync.native(tmpdir()),"sw-group-"));
 const m1=WorkspaceDatabase.open(join(dir,"mvp.sqlite3"),join(dir,"mvp.initialized"),17);
 const ops=OperationsDatabase.open(dir,m1,true);
 const [work,growth,intake]=[[WorkLogDatabase,"worklog"],[GrowthProfileDatabase,"growth"],[IntakeStore,"student-intake"]]
  .map(([Store,key])=>Store.open(join(dir,key+".sqlite3"),join(dir,key+".initialized")));
 const students=Array.from({length:count},(_,i)=>m1.createStudent({id:randomUUID(),alias:"合成到课学生"+(i+1),grade:"七年级",subjects:"数学",goal:"",notes:""}));
 t.after(()=>{for(const store of [ops,intake,growth,work,m1])store.close()});
 const group=ops.groupedAttendance();
 return {dir,m1,ops,work,growth,intake,students,group, backup:()=>captureProtection([m1,work,growth,intake,ops],"0.6.0",2,17)};
}
const week="2027-01-04", sat="2027-01-09", tue="2027-01-05", sun="2027-01-10";
const command=(kind,value)=>({kind,requestId:randomUUID(),...value});
const edit=(v,changes)=>command("visit",{studentId:v.studentId,date:v.date,slot:v.slot,expectedRevision:v.revision,...changes});
test("Batch 7B roster, frozen weeks, unknown hours, weekend counts, print and backup",async t=>{
 let now=shanghaiMinute(week,"09:00");t.mock.method(Date,"now",()=>now);
 const f=fixture(t,20), ids=f.students.map(student=>student.id), group=f.group, roster=blankRoster();
 roster.tue=ids;roster["sat-am"]=[ids[0],ids[0]];roster["sat-pm"]=[ids[0]];roster["sun-am"]=[ids[1]];
 const set=command("template",{expectedRevision:0,effectiveWeek:week,roster});
 assert.deepEqual(group.apply(set),group.apply(set));
 assert.equal(group.view(week).roster["sat-am"].length,1);
 const preview=readMonthlySignin(f.ops,f.students,{month:"2027-01"},now);
 assert(preview.some(block=>block.kind==="weekday"&&block.preview.groups[0].members.length===20));
 assert.equal(group.view(week).enabled,false,"preview does not write a week");
 const generated=command("enable",{week});
 assert.equal(group.apply(generated).count,23);
 assert.equal(group.apply(generated).count,23);
 assert.equal(group.apply(command("enable",{week})).count,0);
 assert.equal(group.view(week).visits.length,23);
 const updated=blankRoster();updated.tue=[ids[0]];
 group.apply(command("template",{expectedRevision:1,effectiveWeek:"2027-01-11",roster:updated}));
 assert.equal(group.view(week).visits.length,23);
 assert.equal(group.apply(command("enable",{week:"2027-01-11"})).count,1);
 now=shanghaiMinute(sun,"20:00");
 const [morning,afternoon]=group.view(week).visits.filter(v=>v.date===sat);
 const unknown=group.apply(edit(morning,{status:"attended"})).visit;
 assert.equal(unknown.studySeconds,null);
 assert.equal(unknown.checkInAt,null);
 assert.equal(group.stats(sat,sat).missing,1);
 assert.equal(group.stats(sat,sat).studySeconds,null);
 const second=edit(afternoon,{status:"attended",studySeconds:4500});
 group.apply(second);group.apply(second);
 const stats=group.stats("2026-12-31","2027-01-31",ids[0]);
 assert.deepEqual([stats.days,stats.count,stats.missing,stats.studySeconds],[1,2,1,4500]);
 const summary=readWeekFacts({m1:f.m1.protectionConnection(),ops:f.ops.protectionConnection(),work:f.work.protectionConnection()},ids[0],{from:week,to:sun});
 assert.equal(summary.onSiteMinutes,null);
 assert.equal(summary.groupAttendance.studySeconds,4500);
 assert.equal(summary.visits.length,2);
 const parts=validateProtection(f.backup());
 assert.equal(parts.summary.m1Version,17);
 const bytes=f.backup(), archive=new ProtectionFiles(join(__dirname,"../build/recovery-io.exe"));
 const restored=await archive.restore(f.dir,bytes);
 assert.deepEqual((await archive.inspect(f.dir,restored.profileName,2,17)).bytes,bytes);
 const document=businessExportDocument(bytes,false);
 assert.equal(document.tables.length,47);
 assert.equal(document.tables.find(table=>table.table==="attendance_group_visits").exportedRows,24);
 await businessExportPayload(document);
});
test("Batch 7B checks plan and actual overlap separately, tracks corrections and preserves exact attendance",t=>{
 let now=shanghaiMinute(week,"09:00");t.mock.method(Date,"now",()=>now);
 const f=fixture(t),{ops,group,students}=f, studentId=students[0].id;
 const precise=ops.saveAttendancePlan({id:randomUUID(),studentId,requestId:randomUUID(),expectedRevision:0,
   startAt:shanghaiMinute(sat,"09:00"),endAt:shanghaiMinute(sat,"11:00")});
 const slot=group.apply(command("visit",{studentId,date:sat,slot:"am",expectedRevision:0,add:true})).visit;
 const decide=(phase,choice)=>{
  const candidate=group.view(week).conflicts.find(c=>c.phase===phase&&c.preciseId===precise.id&&c.visitId===slot.id);
  return group.apply(command("reconcile",{studentId,date:sat,phase,choice,preciseId:precise.id,visitId:slot.id,
    expectedPreciseRevision:candidate.preciseRevision,expectedVisitRevision:candidate.visitRevision}));
 };
 decide("plan","same");
 assert.equal(group.view(week).conflicts[0].choice,"same");
 now=shanghaiMinute(sat,"14:00");
 const exact=ops.recordAttendance({id:precise.id,studentId,requestId:randomUUID(),expectedRevision:1,action:"checkIn",at:shanghaiMinute(sat,"09:01")});
 const actual=group.apply(edit(slot,{status:"attended",studySeconds:5400})).visit;
 assert.equal(group.stats(sat,sat).conflicts.length,1);
 assert.equal(group.stats(sat,sat).studySeconds,null);
 decide("actual","same");
 assert.deepEqual([group.stats(sat,sat).count,group.stats(sat,sat).studySeconds],[1,5400]);
 decide("actual","different");
 assert.deepEqual([group.stats(sat,sat).count,group.stats(sat,sat).studySeconds],[2,5400]);
 const change=command("transfer",{visitId:actual.id,expectedRevision:actual.revision,date:sat,slot:"pm",correctActual:true});
 assert.deepEqual(group.apply(change),group.apply(change));
 assert.equal(group.stats(sat,sat).studySeconds,5400);
 assert.deepEqual(ops.attendancePlan(precise.id),exact);
 assert.equal(validateProtection(f.backup()).summary.m1Version,17);
});
test("P2-04 reopening an original does not withdraw independent or revised targets",t=>{
 t.mock.method(Date,"now",()=>shanghaiMinute(week,"09:00"));
 const f=fixture(t),studentId=f.students[0].id;
 const create=(on,slot)=>f.group.apply(command("visit",{studentId,date:on,slot,expectedRevision:0,add:true})).visit;
 const am=create(sat,"am"), pm=create(sat,"pm");
 const moved=f.group.apply(command("transfer",{visitId:am.id,expectedRevision:am.revision,date:sat,slot:"pm"}));
 const route=f.group.view(week).restoreTargets[moved.visit.id];
 assert.equal(route,null);
 const request=command("reopen",{visitId:am.id,expectedRevision:moved.visit.revision});
 assert.throws(()=>f.group.apply({...request,undoTarget:{id:pm.id,revision:moved.target.revision}}),{code:"conflict"});
 f.group.apply(request);
 assert.equal(f.group.view(week).visits.find(v=>v.id===pm.id).planState,"expected");
 const other=create(sun,"am");
 const changed=f.group.apply(command("transfer",{visitId:other.id,expectedRevision:other.revision,date:sun,slot:"pm"}));
 const stale=command("reopen",{visitId:other.id,expectedRevision:changed.visit.revision,
  undoTarget:{id:changed.target.id,revision:changed.target.revision}});
 f.group.apply(edit(changed.target,{note:"合成后续调整"}));
 assert.throws(()=>f.group.apply(stale),{code:"conflict"});
 assert.equal(f.group.view(week).visits.find(v=>v.id===other.id).planState,"withdrawn");
});
test("Batch 7B resumes a partially committed batch and blocks a damaged journal",t=>{
 let now=shanghaiMinute(week,"09:00");t.mock.method(Date,"now",()=>now);
 const f=fixture(t), group=f.group, roster=blankRoster();roster.tue=f.students.map(s=>s.id);
 group.apply(command("template",{expectedRevision:0,effectiveWeek:week,roster}));
 group.apply(command("enable",{week}));
 now=shanghaiMinute(tue,"19:00");
 const [a,b]=group.view(week).visits;
 const batch=[edit(a,{status:"attended",studySeconds:7200}),edit(b,{status:"attended",studySeconds:7200})];
 const journal=new GroupAttendanceJournal(f.dir);
 journal.begin(batch);
 const committed=group.apply(batch[0]);
 const reopened=new GroupAttendanceJournal(f.dir);
 assert.throws(()=>reopened.requireSettled(),{code:"recovery"});
 const pending=reopened.state();
 assert.deepEqual(pending.commands,batch);
 reopened.begin(pending.commands);
 assert.deepEqual(group.apply(pending.commands[0]),committed);
 group.apply(pending.commands[1]);
 reopened.finish(command=>group.receiptStatus(command));
 assert.equal(group.stats(tue,tue).studySeconds,14400);
 assert.equal(group.stats(tue,tue).count,2);
 reopened.begin(batch);
 require("node:fs").writeFileSync(join(f.dir,"group-attendance-batch-v2.json"),"{");
 assert.deepEqual(reopened.state(),{kind:"damaged"});
 assert.throws(()=>reopened.begin(batch),{code:"recovery"});
});
test("P1-01 preserves unpublished work and requires verified receipts or the exact original for damaged logs",t=>{
 let now=shanghaiMinute(week,"09:00");t.mock.method(Date,"now",()=>now);
 const f=fixture(t), group=f.group, roster=blankRoster();roster.tue=f.students.map(s=>s.id);
 group.apply(command("template",{expectedRevision:0,effectiveWeek:week,roster}));
 group.apply(command("enable",{week}));
 now=shanghaiMinute(tue,"19:00");
 const batch=group.view(week).visits.map(v=>edit(v,{status:"attended",studySeconds:7200}));
 const fs=require("node:fs"),{createHash}=require("node:crypto");
 const stateDir=(name)=>{ const p=join(f.dir,name);fs.mkdirSync(p);return p; };
 const payload=JSON.stringify(batch), guard=createHash("sha256").update(payload).digest("hex")+"\n";
 function interrupted(name,body){
  const dir=stateDir(name);
  fs.writeFileSync(join(dir,"group-attendance-request.guard"),guard);
  if(body!==undefined)fs.writeFileSync(join(dir,"group-attendance-request.json"),body);
  const journal=new GroupAttendanceJournal(dir);
  assert.equal(journal.state().kind,"damaged");
  assert.throws(()=>journal.requireSettled(),{code:"recovery"});
  return journal;
 }
 const before=interrupted("before-body");
 const corrupt=interrupted("partial-body",payload.slice(0,20));
 const publishDir=stateDir("unpublished");
 const stage=join(publishDir,"group-attendance-batch-v2.stage");
 fs.writeFileSync(stage,"{ partial");
 const unpublished=new GroupAttendanceJournal(publishDir);
 assert.equal(unpublished.state().kind,"unpublished");
 assert.throws(()=>unpublished.requireSettled(),{code:"recovery"});
 assert.deepEqual(batch.map(x=>group.receiptStatus(x)),["uncommitted","uncommitted"]);
 unpublished.recoverUnpublished();
 assert.equal(unpublished.state().kind,"empty");
 const savedStage=fs.readdirSync(publishDir).find(x=>x.startsWith("group-attendance-evidence-unpublished"));
 assert.equal(fs.readFileSync(join(publishDir,savedStage),"utf8"),"{ partial");
 const partial=new GroupAttendanceJournal(stateDir("partial-committed"));
 partial.begin(batch);
 group.apply(batch[0]);
 assert.equal(partial.state().kind,"pending");
 assert.equal(group.stats(tue,tue).count,1);
 assert.deepEqual(batch.map(x=>group.receiptStatus(x)),["committed","uncommitted"]);
 assert.throws(()=>partial.finish(x=>group.receiptStatus(x)),{code:"recovery"});
 group.apply(batch[1]);
 assert.equal(partial.state().kind,"pending");
 assert.equal(group.stats(tue,tue).count,2);
 assert.deepEqual(batch.map(x=>group.receiptStatus(x)),["committed","committed"]);
 assert.equal(group.receiptStatus({...batch[0],studySeconds:9000}),"unknown");
 const after=interrupted("deleted-body");
 assert.deepEqual(after.state(),before.state(),"the legacy digest alone cannot identify requests");
 const original=join(f.dir,"original.json"), wrong=join(f.dir,"other.json");
 fs.writeFileSync(original,payload);fs.writeFileSync(wrong,"[]");
 for(const journal of [before,corrupt,after]){
  assert.throws(()=>journal.recoverOriginal(wrong),{code:"recovery"});
  journal.recoverOriginal(original);
  assert.deepEqual(journal.state().commands,batch);
  assert.throws(()=>journal.finish(()=>"unknown"),{code:"recovery"});
  journal.finish(x=>group.receiptStatus(x));
  journal.requireSettled();
 }
 const preserved=fs.readdirSync(join(f.dir,"partial-body")).find(x=>x.startsWith("group-attendance-evidence-legacy-body"));
 assert.equal(fs.readFileSync(join(f.dir,"partial-body",preserved),"utf8"),payload.slice(0,20));
 const cleanupDir=stateDir("cleanup");
 fs.writeFileSync(join(cleanupDir,"group-attendance-request.guard"),guard);
 fs.writeFileSync(join(cleanupDir,"group-attendance-request.json"),payload);
 new GroupAttendanceJournal(cleanupDir).begin(batch);
 fs.renameSync(join(cleanupDir,"group-attendance-request.json"),join(cleanupDir,"preserved-body.json"));
 const cleanup=new GroupAttendanceJournal(cleanupDir);
 assert.deepEqual(cleanup.state().commands,batch,"cleanup interruption preserves the new authority");
 cleanup.finish(x=>group.receiptStatus(x));
 cleanup.requireSettled();
 partial.finish(x=>group.receiptStatus(x));
 partial.requireSettled();
 assert.equal(group.stats(tue,tue).studySeconds,14400);
});

function reviewPlan(ops,studentId,on,start,end){
 return ops.saveAttendancePlan({id:randomUUID(),studentId,requestId:randomUUID(),expectedRevision:0,
   startAt:shanghaiMinute(on,start),endAt:shanghaiMinute(on,end),exception:{confirmed:true,reason:"合成核对"}});
}
function reviewChoice(g,p,choice="same",phase="plan"){
 return command("reconcile",{studentId:g.studentId,date:g.date,phase,preciseId:p.id,visitId:g.id,
   expectedPreciseRevision:p.revision,expectedVisitRevision:g.revision,choice});
}
test("P1-02 retains each printed half independently across all overlap decisions",t=>{
 t.mock.method(Date,"now",()=>shanghaiMinute(week,"09:00"));
 const cases=[
  ["10:00","16:00",["am"],"same",[true,true]],
  ["10:00","16:00",["pm"],"same",[true,true]],
  ["09:00","11:00",["am"],"same",[true,false]],
  ["14:00","16:00",["pm"],"same",[false,true]],
  ["10:00","16:00",["am","pm"],"same",[true,true]],
  ["10:00","16:00",["am"],null,[true,true]],
  ["10:00","16:00",["am"],"different",[true,true]],
 ];
 const f=fixture(t,cases.length);
 for(const [index,[start,end,slots,decision]] of cases.entries()){
  const studentId=f.students[index].id;
  const p=reviewPlan(f.ops,studentId,sat,start,end);
  const grouped=slots.map(slot=>f.group.apply(command("visit",{studentId,date:sat,slot,expectedRevision:0,add:true})).visit);
  if(decision)f.group.apply(reviewChoice(grouped[0],p,decision));
 }
 const sheets=readMonthlySignin(f.ops,f.students,{month:"2027-01"});
 assert.equal(sheets.reduce((n,b)=>n+b.sheets.length,0),8);
 const saturday=sheets.find(b=>b.kind==="saturday");
 for(const [index,[,,,,expected]] of cases.entries()){
  const studentId=f.students[index].id;
  assert.deepEqual(saturday.preview.groups.map(g=>g.members.filter(x=>x.studentId===studentId).length),expected.map(Number));
 }
});
test("P1-03 rejects an overlap decision viewed before an independent revision",t=>{
 t.mock.method(Date,"now",()=>shanghaiMinute(week,"09:00"));
 const f=fixture(t),studentId=f.students[0].id;
 const p=reviewPlan(f.ops,studentId,sat,"09:00","11:00");
 const g=f.group.apply(command("visit",{studentId,date:sat,slot:"am",expectedRevision:0,add:true})).visit;
 const stale=reviewChoice(g,p);
 const changed=f.group.apply(edit(g,{note:"合成查看后的独立修改"})).visit;
 assert.throws(()=>f.group.apply(stale),{code:"conflict"});
 const exactStale=reviewChoice(changed,p);
 const revised=f.ops.saveAttendancePlan({id:p.id,studentId,requestId:randomUUID(),expectedRevision:p.revision,
  startAt:shanghaiMinute(sat,"09:30"),endAt:shanghaiMinute(sat,"11:00")});
 assert.throws(()=>f.group.apply(exactStale),{code:"conflict"});
 const fresh=reviewChoice(changed,revised);
 const observed=f.group.apply(fresh);
 assert.deepEqual(f.group.apply(fresh),observed);
 assert.throws(()=>f.group.apply({...fresh,choice:"different"}),{code:"conflict"});
 const beforeWithdrawal=reviewChoice(changed,revised,"different");
 f.group.apply(command("transfer",{visitId:changed.id,expectedRevision:changed.revision,date:sat,slot:"pm"}));
 assert.throws(()=>f.group.apply(beforeWithdrawal),{code:"conflict"});
 assert.deepEqual(f.group.apply(fresh),observed,"receipt replay no longer reads current revisions");
});
test("P2-04 can explicitly re-enable a withdrawn group using its displayed revision",t=>{
 t.mock.method(Date,"now",()=>shanghaiMinute(week,"09:00"));
 const f=fixture(t),studentId=f.students[0].id;
 const g=f.group.apply(command("visit",{studentId,date:sat,slot:"am",expectedRevision:0,add:true})).visit;
 const moved=f.group.apply(command("transfer",{visitId:g.id,expectedRevision:g.revision,date:sat,slot:"pm"}));
 const original=moved.visit;
 const restore=command("reopen",{visitId:original.id,expectedRevision:original.revision,undoTarget:{id:moved.target.id,revision:moved.target.revision}});
 const recovered=f.group.apply(restore);
 assert.equal(recovered.visit.planState,"expected");
 assert.equal(recovered.target.planState,"withdrawn");
 assert.deepEqual(f.group.apply(restore),recovered);
 assert.throws(()=>f.group.apply({...restore,requestId:randomUUID()}),{code:"conflict"});
 const leave=f.group.apply(edit(recovered.visit,{status:"leave"})).visit;
 const makeup=f.group.apply(command("transfer",{visitId:leave.id,expectedRevision:leave.revision,date:sat,slot:"pm"})).target;
 const movedAgain=f.group.apply(command("transfer",{visitId:makeup.id,expectedRevision:makeup.revision,date:sun,slot:"am"})).target;
 t.mock.method(Date,"now",()=>shanghaiMinute(sun,"17:00"));
 const visit=f.group.apply(edit(movedAgain,{status:"attended",studySeconds:5400})).visit;
 const corrected=f.group.apply(command("transfer",{visitId:visit.id,expectedRevision:visit.revision,date:sun,slot:"pm",correctActual:true})).target;
 f.group.apply(command("transfer",{visitId:corrected.id,expectedRevision:corrected.revision,date:sun,slot:"am",correctActual:true}));
 assert.deepEqual([f.group.stats(sat,sun).count,f.group.stats(sat,sun).studySeconds],[1,5400]);
 const history=f.ops.protectionConnection().prepare("SELECT count(*) AS n FROM attendance_group_visit_versions WHERE visit_id=?").get(visit.id);
 assert(history.n>=4);
 assert.equal(validateProtection(f.backup()).summary.m1Version,17);
});

