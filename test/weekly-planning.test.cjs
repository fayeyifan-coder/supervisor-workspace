const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {mkdtempSync,realpathSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {test}=require("node:test");
const {WorkspaceDatabase}=require("../build/database.js");
const {OperationsDatabase}=require("../build/operations.js");
const {blankRoster}=require("../build/group-attendance.js");
const {planningWorkbook}=require("../build/fee-workbook.js");
const {parsePlanningCell,plannedCell,planningDay,hasStudentReferences}=require("../build/weekly-planning.js");
const {shanghaiMinute}=require("../build/schedule-calendar.js");
const Excel=require("exceljs");

const week="2027-02-01",next="2027-02-08",later="2027-02-15",sat="2027-02-13";
const at=(date,time)=>shanghaiMinute(date,time);
const command=(kind,values)=>({kind,requestId:randomUUID(),...values});
function fixture(t){
  const root=mkdtempSync(join(realpathSync.native(tmpdir()),"sw-weekly-planning-"));
  const db=WorkspaceDatabase.open(join(root,"mvp.sqlite3"),join(root,"mvp.initialized"),21);
  const ops=OperationsDatabase.open(root,db,true);
  t.after(()=>{ops.close();db.close();});
  const make=()=>db.createStudent({id:randomUUID(),alias:"合成学员",grade:"七年级",subjects:"数学",goal:"",notes:""}).id;
  return {db,ops,group:ops.groupedAttendance(),make};
}
test("weekly plan separates untimed groups and unique planned headcounts from independent actuals",async t=>{
  const {ops}=fixture(t),hours=ops.scheduleConfiguration().hours;
  assert.deepEqual(parsePlanningCell("全天",sat,hours).groups,["am","pm"]);
  const times=parsePlanningCell("08:00—09:30、10:00–11:00",sat,hours).times;
  assert.equal(times.length,2);
  assert.throws(()=>parsePlanningCell("08:00–10:00、09:00–11:00",sat,hours),/重叠/);
  assert.throws(()=>parsePlanningCell("上午、09:00–10:00",sat,hours),/重叠/);
  const plan=(studentId,begin,end,extra={})=>({studentId,startAt:at(sat,begin),endAt:at(sat,end),status:"planned",...extra});
  const model={week:next,hours,templateRevision:0,types:{},projected:[],conflicts:[],plans:[
    plan("a","08:00","12:00"),plan("a","10:00","12:00"),plan("b","11:00","14:00"),
    plan("walk-in","11:00","14:00",{actualOnly:true,status:"attended"}),plan("cancelled","08:00","14:00",{status:"cancelled"})],
    groups:[{studentId:"a",date:sat,slot:"am",planState:"expected"},{studentId:"a",date:sat,slot:"pm",planState:"expected"},
      {studentId:"c",date:sat,slot:"am",planState:"expected"},{studentId:"leave",date:sat,slot:"am",planState:"expected",status:"leave"}]};
  assert.equal(plannedCell(model,"a",sat).minutes,240);
  assert.equal(plannedCell(model,"a",sat).unknownDuration,true);
  const summary=planningDay(model,sat,["a","b","c","b","walk-in","cancelled","leave"]);
  assert.deepEqual([summary.total,summary.am,summary.pm,summary.unknown],[3,3,2,2]);
  assert.equal(Math.max(...summary.intervals.map(row=>row.count)),2);
  const output=await planningWorkbook([["学生","周六"],["合成学员","上午"],["每日预计人数","3"]]);
  const book=new Excel.Workbook();
  await book.xlsx.load(output);
  assert.deepEqual(book.worksheets[0].getRow(2).values.slice(1),["合成学员","上午"]);
});
test("group plan edits and handover remove future fixed membership without rewriting existing actuals",t=>{
  let now=at(week,"09:00");
  t.mock.method(Date,"now",()=>now);
  const {group,make}=fixture(t),student=make(),other=make(),roster=blankRoster();
  roster.tue=[student,other];
  roster["sat-am"]=[student];roster["sat-pm"]=[student];
  group.apply(command("template",{expectedRevision:0,effectiveWeek:week,roster}));
  group.apply(command("enable",{week}));
  const historical=group.view(week).visits.find(v=>v.studentId===student&&v.date==="2027-02-02");
  now=at("2027-02-06","11:00");
  const actual=group.apply(command("visit",{studentId:student,date:historical.date,slot:"day",expectedRevision:historical.revision,
    status:"attended",studySeconds:7200})).visit;
  group.apply(command("template",{expectedRevision:1,effectiveWeek:later,roster}));
  const preview=group.printRoster([sat]);
  assert.equal(preview.length,2);
  const remove=command("plan",{studentId:student,date:sat,slot:"am",include:false,expectedRevision:0,expectedTemplateRevision:2});
  const removeSecond=command("plan",{...remove,requestId:randomUUID(),slot:"pm"});
  const saved=group.apply(remove);
  assert.equal(saved.visit.planState,"withdrawn");
  assert.equal(group.apply(removeSecond).visit.planState,"withdrawn");
  assert.deepEqual(group.apply(remove),saved);
  const kept=group.view(next).visits.find(row=>row.studentId===student&&row.date==="2027-02-09");
  assert.equal(kept.planState,"expected");
  const detach=command("detach",{studentId:student,expectedRevision:2});
  assert.deepEqual(group.apply(detach),group.apply(detach));
  assert.deepEqual(group.fixedMembership(student),[]);
  assert(group.view(later).roster.tue.includes(other));
  assert.deepEqual({...group.view(week).visits.find(v=>v.id===historical.id)},actual);
  assert.equal(group.view(next).visits.find(row=>row.id===kept.id).planState,"expected");
  assert.equal(group.printRoster(["2027-02-16"]).some(row=>row.studentId===student),false);
});
test("blank identity check protects relational and serialized references in separate business stores",t=>{
  const {db,ops,make}=fixture(t),student=make(),used=make();
  const external=new DatabaseSync(":memory:");
  t.after(()=>external.close());
  external.exec("CREATE TABLE references_to_student(id TEXT, payload TEXT)");
  const stores=[db.protectionConnection(),ops.protectionConnection(),external];
  assert.equal(hasStudentReferences(stores,student),false);
  external.prepare("INSERT INTO references_to_student VALUES(?,?)").run(used,JSON.stringify({student:student.toUpperCase()}));
  assert.equal(hasStudentReferences(stores,student),true);
  assert.equal(hasStudentReferences(stores,used),true);
  external.exec("DELETE FROM references_to_student");
  db.deleteBlankStudent(student);
  assert.equal(db.students().some(row=>row.id===student),false);
  assert.equal(db.students().some(row=>row.id===used),true);
});

test("registering two projected fixed-roster students uses the viewed template and accepts the same saved receipt",t=>{
  let now=at(week,"09:00");
  t.mock.method(Date,"now",()=>now);
  const {group,make}=fixture(t),student=make(),other=make(),roster=blankRoster();
  roster.tue=[student,other];
  group.apply(command("template",{expectedRevision:0,effectiveWeek:week,roster}));
  now=at("2027-02-02","19:00");
  const input=studentId=>command("visit",{studentId,date:"2027-02-02",slot:"day",status:"attended",add:true,
    expectedRevision:0,expectedTemplateRevision:1});
  assert.throws(()=>group.apply({...input(student),expectedTemplateRevision:0}),/固定名单已变化/);
  assert.equal(group.view(week).enabled,false);
  const first=input(student),second=input(other);
  assert.equal(group.apply(first).visit.status,"attended");
  const saved=group.apply(second);
  assert.equal(saved.visit.status,"attended");
  assert.deepEqual(group.apply(second),saved);
  assert.equal(group.stats("2027-02-02","2027-02-02").students,2);
});
