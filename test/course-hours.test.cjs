const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID}=require("node:crypto");
const {DatabaseSync}=require("node:sqlite");
const {join}=require("node:path");
const {exportFixture}=require("./export-fixture.cjs");
const {shanghaiMinute,mondayOf,shiftDate}=require("../build/schedule-calendar.js");
const {confirmedCourseHours,readFeeDay,readFeeView,summarizeCourseHours,verifyFeeRecords}=require("../build/course-hours.js");
const {readFeeWorkbook,selectedFeeImports,courseHoursText,courseHoursWorkbook}=require("../build/fee-workbook.js");
const {prepareProtectionRestore,validateProtection,ProtectionFiles}=require("../build/offline-protection.js");
const {businessExportDocument}=require("../build/business-export.js");
const Excel=require("../build/exceljs.runtime.js");

const day="2027-02-05",cutoff="2027-02-04",now=shanghaiMinute(day,"19:30");
const hour=3600000;
function student(f,alias,grade="六年级"){
 return f.m1.createStudent({id:randomUUID(),alias,grade,subjects:"数学",goal:"",notes:""});
}
function sandbox(t){
 t.mock.method(Date,"now",()=>now);
 const f=exportFixture(t,0,21);
 const a=student(f,"合成甲"),b=student(f,"合成乙","七年级");
 const db=f.m1.protectionConnection(),ops=f.operations.protectionConnection();
 const save=(change,source=null)=>f.m1.saveFeeChanges(ops,[{change,source}])[0];
 const fee=(who=a,type="package",opening)=>save({kind:"term",requestId:randomUUID(),studentId:who.id,
  expectedRevision:readFeeView(db,who.id).terms.length,type,effectiveOn:cutoff,expiresOn:null,note:"合成版本",...(opening?{opening}:{})});
 const clock=(who=a,fields={})=>f.operations.saveAttendanceClock({kind:"correction",requestId:randomUUID(),id:randomUUID(),
  studentId:who.id,date:day,expectedRevision:0,inAt:shanghaiMinute(day,"09:00")+1050,outAt:shanghaiMinute(day,"11:00")+2150,
  reason:"合成补录",...fields});
 const record=(v,fields={})=>save({kind:"charge",requestId:randomUUID(),studentId:v.studentId,date:v.date,basis:{id:v.id,kind:"clock",revision:v.revision},
  quantityMs:v.outAt-v.inAt,nonBillableMs:0,reason:"",...fields});
 return {f,a,b,db,ops,save,fee,clock,record};
}

test("precise arrivals, missing departure, repeat visits and exact quantities do not auto-debit",t=>{
 const {f,a,db,ops,fee,clock,record}=sandbox(t);
 fee(a,"package",{date:cutoff,quantityMs:10*hour});
 const started=clock(a,{outAt:null});
 assert.equal(readFeeDay(db,ops,day,[a.id]).visits[0].status,"missingTime");
 assert.equal(readFeeView(db,a.id).remainingMs,10*hour);
 assert.throws(()=>clock(a,{inAt:shanghaiMinute(day,"10:00"),outAt:shanghaiMinute(day,"12:00")}),{code:"conflict"});
 const first=clock(a,{id:started.id,expectedRevision:1});
 const second=clock(a,{inAt:shanghaiMinute(day,"14:00"),outAt:shanghaiMinute(day,"15:00")});
 assert.equal(readFeeDay(db,ops,day,[a.id]).visits.length,2);
 assert.equal(readFeeView(db,a.id).remainingMs,10*hour);
 const requestId=randomUUID();
 const counted=record(first,{requestId});
 assert.equal(counted.remainingMs,8*hour-1100);
 assert.deepEqual(record(first,{requestId}),counted);
 assert.throws(()=>record(first),{code:"conflict"});
 assert.throws(()=>record(second,{quantityMs:35*60000,nonBillableMs:10*60000}),{code:"invalid"});
 record(second,{quantityMs:35*60000,nonBillableMs:10*60000,reason:"合成人工确认"});
 assert.equal(confirmedCourseHours(db,day).dayMs,2*hour+1100+35*60000);
 assert(verifyFeeRecords(db,ops)===undefined);
 assert.equal(f.operations.groupedAttendance().stats(day,day,a.id).count,2);
});

test("time correction retains original receipt, requires reversal and protects historical balance cutoff",t=>{
 const {a,b,db,ops,fee,clock,record,save}=sandbox(t);
 fee(a,"package",{date:cutoff,quantityMs:8*hour});
 fee(b,"annual");
 const first=clock();
 const initial=record(first);
 const charge=initial.entries.find(x=>x.kind==="charge");
 const changed=clock(a,{id:first.id,expectedRevision:1,outAt:shanghaiMinute(day,"10:45")});
 const dateView=readFeeDay(db,ops,day,[a.id,b.id]);
 assert.equal(dateView.visits[0].status,"review");
 assert.equal(dateView.reviews[0].id,charge.id);
 assert.equal(readFeeView(db,a.id).remainingMs,initial.remainingMs);
 assert.throws(()=>record(changed),{code:"conflict"});
 const reverse={kind:"reverse",requestId:randomUUID(),studentId:a.id,entryId:charge.id,reason:"合成时间更正"};
 const restored=save(reverse);
 assert.equal(restored.remainingMs,8*hour);
 assert.deepEqual(save(reverse),restored);
 assert.throws(()=>save({...reverse,requestId:randomUUID()}),{code:"conflict"});
 record(changed);
 const extra=save({kind:"credit",requestId:randomUUID(),studentId:a.id,date:day,quantityMs:2*hour,reason:"合成续包"});
 assert.equal(extra.remainingMs,10*hour-(changed.outAt-changed.inAt));
 const adjusted=save({kind:"adjustment",requestId:randomUUID(),studentId:a.id,date:day,quantityMs:-hour,reason:"合成调整"});
 assert.equal(adjusted.remainingMs,extra.remainingMs-hour);
 assert.throws(()=>save({kind:"credit",requestId:randomUUID(),studentId:a.id,date:cutoff,quantityMs:hour,reason:"合成旧日期"}),{code:"invalid"});
 fee(a,"package",{date:day,quantityMs:12*hour});
 assert.equal(readFeeView(db,a.id).remainingMs,12*hour);
 assert.equal(confirmedCourseHours(db,day).dayCount,1);
 assert.throws(()=>record(clock(b)),{code:"invalid"});
 verifyFeeRecords(db,ops);
});

test("contradictory half-day status blocks only its visit and flags a previously confirmed charge",t=>{
 const {f,a,b,db,ops,fee,clock,record}=sandbox(t);
 const saturday=shiftDate(day,1);
 t.mock.method(Date,"now",()=>shanghaiMinute(saturday,"19:30"));
 fee(a,"package",{date:cutoff,quantityMs:100*hour});
 fee(b,"package",{date:cutoff,quantityMs:100*hour});
 const group=f.operations.groupedAttendance();
 const apply=(change)=>group.apply({requestId:randomUUID(),...change});
 apply({kind:"enable",week:mondayOf(saturday)});
 const am=apply({kind:"visit",studentId:a.id,date:saturday,slot:"am",expectedRevision:0,add:true,status:"absent"}).visit;
 const on=(time)=>shanghaiMinute(saturday,time);
 const morning=clock(a,{date:saturday,inAt:on("08:00"),outAt:on("12:00")});
 const afternoon=clock(a,{date:saturday,inAt:on("13:00"),outAt:on("16:00")});
 const continuous=clock(b,{date:saturday,inAt:on("10:00"),outAt:on("16:00")});
 const view=()=>readFeeDay(db,ops,saturday,[a.id,b.id]);
 const status=(visit)=>view().visits.find(v=>v.id===visit.id);
 assert.equal(status(morning).status,"conflict");
 assert.deepEqual(status(morning).contradictions,["absent"]);
 assert.equal(status(afternoon).status,"pending");
 assert.equal(status(continuous).status,"pending");
 assert.throws(()=>record(morning),{code:"conflict"});
 assert.equal(readFeeView(db,a.id).remainingMs,100*hour);
 const pmView=record(afternoon);
 assert.equal(pmView.remainingMs,97*hour);
 assert.throws(()=>record(morning),{code:"conflict"});
 const pending=apply({kind:"visit",studentId:a.id,date:saturday,slot:"am",expectedRevision:am.revision,status:"pending"}).visit;
 assert.equal(record(morning).remainingMs,93*hour);
 apply({kind:"visit",studentId:a.id,date:saturday,slot:"am",expectedRevision:pending.revision,status:"leave"});
 assert.deepEqual(status(morning).contradictions,["leave"]);
 assert.equal(status(afternoon).status,"confirmed");
 assert.deepEqual(view().reviews.map(v=>v.basis.id),[morning.id]);
 assert.equal(readFeeView(db,a.id).remainingMs,93*hour);
 const stats=group.stats(saturday,saturday,b.id);
 assert.deepEqual([stats.students,stats.halfDayVisits,stats.timedVisits,stats.onsiteMs],[1,2,1,6*hour]);
});

test("split group versus exact timing stays unresolved until paired, and a booked group cannot be charged twice",t=>{
 const {f,a,db,ops,fee,clock,record,save}=sandbox(t);
 fee(a,"package",{date:cutoff,quantityMs:8*hour});
 const group=f.operations.groupedAttendance();
 const apply=(change)=>group.apply({requestId:randomUUID(),...change});
 apply({kind:"enable",week:mondayOf(day)});
 const shared=apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:0,add:true}).visit;
 const arrival=apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:shared.revision,status:"attended",
  checkInAt:shanghaiMinute(day,"09:00"),checkOutAt:shanghaiMinute(day,"11:00"),studySeconds:3600}).visit;
 save({kind:"charge",requestId:randomUUID(),studentId:a.id,date:day,basis:{id:arrival.id,kind:"group",revision:arrival.revision},
  quantityMs:2*hour,nonBillableMs:0,reason:""});
 const physical=clock();
 assert(readFeeDay(db,ops,day,[a.id]).visits.every(v=>v.status==="conflict"));
 apply({kind:"reconcile",studentId:a.id,date:day,phase:"actual",preciseId:physical.id,visitId:arrival.id,
  expectedPreciseRevision:physical.revision,expectedVisitRevision:arrival.revision,choice:"same"});
 const matched=readFeeDay(db,ops,day,[a.id]);
 assert.equal(matched.visits.length,1);
 assert.equal(matched.visits[0].studySeconds,3600);
 assert.equal(matched.visits[0].status,"review");
 assert.throws(()=>record(physical),{code:"conflict"});
 verifyFeeRecords(db,ops);
});

function precisePlan(f,studentId,on,from,to){
 return f.operations.saveAttendancePlan({id:randomUUID(),studentId,requestId:randomUUID(),expectedRevision:0,
  startAt:shanghaiMinute(on,from),endAt:shanghaiMinute(on,to)});
}
function completePrecise(f,plan,on,from,to){
 const identity={id:plan.id,studentId:plan.studentId};
 const arrival=f.operations.recordAttendance({...identity,requestId:randomUUID(),expectedRevision:plan.revision,
  action:"checkIn",at:shanghaiMinute(on,from)});
 return f.operations.recordAttendance({...identity,requestId:randomUUID(),expectedRevision:arrival.revision,
  action:"checkOut",at:shanghaiMinute(on,to)});
}

test("v0.7.2 review: replaced clock identity cannot debit the same visit twice",async t=>{
 const {f,a,db,ops,fee,clock,record,save}=sandbox(t);
 fee(a,"package",{date:cutoff,quantityMs:100*hour});
 const inAt=shanghaiMinute(day,"09:00"),outAt=shanghaiMinute(day,"11:00");
 const original=clock(a,{inAt,outAt});
 const charged=record(original);
 const charge=charged.entries.find(x=>x.kind==="charge");
 assert.equal(charged.remainingMs,98*hour);
 f.operations.saveAttendanceClock({kind:"cancel",requestId:randomUUID(),id:original.id,studentId:a.id,
  date:day,expectedRevision:original.revision,reason:"合成撤销"});
 const beforeReplacement=readFeeDay(db,ops,day,[a.id]);
 const summary=()=>summarizeCourseHours(db,ops,f.m1.students(),{periods:[{label:"合成区间",from:day,to:day}]});
 const orphanTotals=summary().totals[0];
 const replacement=clock(a,{inAt,outAt});
 assert.notEqual(replacement.id,original.id);
 assert.throws(()=>record(replacement),{code:"conflict"});
 assert.equal(readFeeView(db,a.id).remainingMs,98*hour);
 assert.deepEqual(beforeReplacement.visits,[]);
 assert.deepEqual(beforeReplacement.reviews.map(e=>e.id),[charge.id]);
 assert.deepEqual([orphanTotals.confirmedMs,orphanTotals.reviewCount,orphanTotals.reviewMs],[2*hour,1,2*hour]);
 const review=readFeeDay(db,ops,day,[a.id]);
 assert.equal(review.visits[0].status,"review");
 assert.equal(review.visits[0].entry.id,charge.id);
 assert.deepEqual(review.reviews.map(e=>e.id),[charge.id]);
 assert.match(courseHoursText(summary()),/待复核原课消小时.*待复核原课消笔数/);
 const workbook=new Excel.Workbook(); await workbook.xlsx.load(await courseHoursWorkbook(summary()));
 assert.deepEqual([workbook.worksheets[0].getCell("G2").value,workbook.worksheets[0].getCell("H2").value],[2,1]);
 const independent=clock(a,{inAt:outAt,outAt:shanghaiMinute(day,"12:00")});
 assert.equal(record(independent).remainingMs,97*hour);
 const independentCharge=readFeeView(db,a.id).entries.find(e=>e.basis?.id===independent.id);
 save({kind:"reverse",requestId:randomUUID(),studentId:a.id,entryId:independentCharge.id,reason:"合成独立课消撤销"});
 save({kind:"reverse",requestId:randomUUID(),studentId:a.id,entryId:charge.id,reason:"合成替代记录核对"});
 const final=record(replacement);
 assert.equal(final.remainingMs,98*hour);
 assert.equal(final.entries.find(e=>e.id===charge.id).basis.id,original.id);
 assert(final.entries.some(e=>e.reverses===charge.id));
 assert.equal(summary().totals[0].reviewCount,0);
 verifyFeeRecords(db,ops);
 validateProtection(f.capture());
});

test("v0.7.2 review: departed group source blocks an overlapping precise replacement",t=>{
 const {f,a,db,ops,fee,save}=sandbox(t);
 t.mock.method(Date,"now",()=>shanghaiMinute(cutoff,"19:00"));
 const plan=precisePlan(f,a.id,day,"09:00","11:00");
 t.mock.method(Date,"now",()=>now);
 fee(a,"package",{date:cutoff,quantityMs:100*hour});
 const group=f.operations.groupedAttendance();
 const apply=change=>group.apply({...change,requestId:randomUUID()});
 const first=apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:0,add:true}).visit;
 const recorded=apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:first.revision,status:"attended",
  checkInAt:shanghaiMinute(day,"09:00"),checkOutAt:shanghaiMinute(day,"11:00")}).visit;
 const confirm=(id,kind,revision)=>save({kind:"charge",requestId:randomUUID(),studentId:a.id,date:day,
  basis:{id,kind,revision},quantityMs:2*hour,nonBillableMs:0,reason:""});
 const bill=confirm(recorded.id,"group",recorded.revision).entries.find(e=>e.kind==="charge");
 apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:recorded.revision,status:"pending"});
 const present=completePrecise(f,plan,day,"09:15","11:15");
 assert.throws(()=>confirm(present.id,"precise",present.revision),{code:"conflict"});
 assert.equal(readFeeDay(db,ops,day,[a.id]).reviews[0].id,bill.id);
 assert.equal(readFeeView(db,a.id).remainingMs,98*hour);
 save({kind:"reverse",requestId:randomUUID(),studentId:a.id,entryId:bill.id,reason:"合成精确记录替代"});
 assert.equal(confirm(present.id,"precise",present.revision).remainingMs,98*hour);
 verifyFeeRecords(db,ops);
});

test("v0.7.2 review: explicit group attribution correction preserves an unresolved charge across dates",t=>{
 const {f,a,db,ops,save}=sandbox(t);
 const wednesday="2027-02-03",tuesday="2027-02-02";
 save({kind:"term",requestId:randomUUID(),studentId:a.id,expectedRevision:0,type:"package",effectiveOn:tuesday,expiresOn:null,
  note:"合成补正期初归属",opening:{date:tuesday,quantityMs:100*hour}});
 const group=f.operations.groupedAttendance();
 const apply=change=>group.apply({...change,requestId:randomUUID()});
 const first=apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:0,add:true}).visit;
 const recorded=apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:first.revision,status:"attended",
  checkInAt:shanghaiMinute(day,"09:00"),checkOutAt:shanghaiMinute(day,"11:00")}).visit;
 const confirm=v=>save({kind:"charge",requestId:randomUUID(),studentId:a.id,date:v.date,
  basis:{id:v.id,kind:"group",revision:v.revision},quantityMs:2*hour,nonBillableMs:0,reason:""});
 const bill=confirm(recorded).entries.find(e=>e.kind==="charge");
 const moved=apply({kind:"transfer",visitId:recorded.id,expectedRevision:recorded.revision,date:wednesday,slot:"day",correctActual:true}).target;
 assert.equal(moved.checkInAt,null);
 const retimed=apply({kind:"visit",studentId:a.id,date:wednesday,slot:"day",expectedRevision:moved.revision,status:"attended",
  checkInAt:shanghaiMinute(wednesday,"09:00"),checkOutAt:shanghaiMinute(wednesday,"11:00")}).visit;
 assert.throws(()=>confirm(retimed),{code:"conflict"});
 assert.equal(readFeeDay(db,ops,wednesday,[a.id]).reviews[0].id,bill.id);
 assert.equal(readFeeDay(db,ops,day,[a.id]).reviews[0].id,bill.id);
 const total=summarizeCourseHours(db,ops,f.m1.students(),{periods:[{label:"合成机构周",from:wednesday,to:day}]}).totals[0];
 assert.deepEqual([total.reviewCount,total.reviewMs],[1,2*hour]);
 verifyFeeRecords(db,ops);
});

test("v0.7.2 review: open clock does not exclude another Shanghai date but still flags a same-day overlap",t=>{
 const {f,a,db,ops,clock}=sandbox(t);
 const wednesday="2027-02-03";
 t.mock.method(Date,"now",()=>shanghaiMinute("2027-02-02","19:00"));
 const wed=precisePlan(f,a.id,wednesday,"10:00","11:00");
 const fri=precisePlan(f,a.id,day,"09:00","11:00");
 t.mock.method(Date,"now",()=>now);
 const open=clock(a,{date:wednesday,inAt:shanghaiMinute(wednesday,"09:00"),outAt:null});
 const friday=completePrecise(f,fri,day,"09:00","11:00");
 const group=f.operations.groupedAttendance();
 const ids=stats=>stats.visits.map(v=>v.id).sort();
 assert.deepEqual(ids(group.stats(wednesday,day,a.id)),[open.id,friday.id].sort());
 assert.deepEqual(ids(group.stats(wednesday,day,a.id)),[...ids(group.stats(wednesday,wednesday,a.id)),...ids(group.stats(day,day,a.id))].sort());
 assert.equal(group.stats(wednesday,wednesday,a.id).visits[0].checkOut,null);
 assert.equal(readFeeDay(db,ops,wednesday,[a.id]).visits[0].outAt,null);
 completePrecise(f,wed,wednesday,"10:00","11:00");
 assert.equal(group.stats(wednesday,wednesday,a.id).count,0);
 assert.deepEqual(ids(group.stats(wednesday,day,a.id)),[friday.id]);
 assert(readFeeDay(db,ops,wednesday,[a.id]).visits.every(v=>v.outAt!==null||v.id===open.id));
});

test("one continuous weekend visit can reconcile both half-day entries without duplicate elapsed time",t=>{
 const sunday="2027-02-07",lastDay="2027-02-06";
 t.mock.method(Date,"now",()=>shanghaiMinute(sunday,"19:00"));
 const f=exportFixture(t,0,21),a=student(f,"合成周末生");
 const m1=f.m1.protectionConnection(),ops=f.operations.protectionConnection();
 f.m1.saveFeeChanges(ops,[{source:null,change:{kind:"term",requestId:randomUUID(),studentId:a.id,expectedRevision:0,type:"package",
  effectiveOn:lastDay,expiresOn:null,note:"",opening:{date:lastDay,quantityMs:8*hour}}}]);
 const group=f.operations.groupedAttendance();
 const apply=change=>group.apply({...change,requestId:randomUUID()});
 apply({kind:"enable",week:mondayOf(sunday)});
 const timed=f.operations.saveAttendanceClock({kind:"correction",requestId:randomUUID(),id:randomUUID(),studentId:a.id,
  date:sunday,expectedRevision:0,inAt:shanghaiMinute(sunday,"11:00"),outAt:shanghaiMinute(sunday,"14:00"),reason:"合成连续在校"});
 const halves=["am","pm"].map(slot=>{
   const added=apply({kind:"visit",studentId:a.id,date:sunday,slot,expectedRevision:0,add:true}).visit;
   return apply({kind:"visit",studentId:a.id,date:sunday,slot,expectedRevision:added.revision,status:"attended",studySeconds:3600}).visit;
 });
 for(const visit of halves)apply({kind:"reconcile",studentId:a.id,date:sunday,phase:"actual",preciseId:timed.id,visitId:visit.id,
  expectedPreciseRevision:timed.revision,expectedVisitRevision:visit.revision,choice:"same"});
 const view=readFeeDay(m1,ops,sunday,[a.id]);
 assert.equal(view.visits.length,1);
 assert.equal(view.visits[0].onsiteMs,3*hour);
 assert.equal(view.visits[0].studySeconds,7200);
 assert.equal(view.visits[0].status,"pending");
 assert.equal(validateProtection(f.capture()).summary.m1Version,21);
});

test("local XLSX preview needs explicit identity, balance field and cutoff, and produces grade-ordered statistics",async t=>{
 const {f,a,b,db,ops,save,record,clock}=sandbox(t);
 const book=new Excel.Workbook();
 const term=book.addWorksheet("有机器");
 term.addRow(["姓名","年级","联系方式","缴费日期","缴费类型","缴费金额","剩余时长"]);
 term.addRow([b.alias,b.grade,"合成占位","", "半年卡",100,"2027-07-10"]);
 const pack=book.addWorksheet("课包");
 pack.addRow([null,null,null,"11月",null,null,null,null,"12月"]);
 pack.addRow(["姓名","年级","剩余课时（小时）","第一周","第二周","第三周","第四周","剩余",null,"第一周"]);
 pack.addRow([a.alias,a.grade,20,2,1,0,1,16,null,0,0,0,0,0,13]);
 const preview=await readFeeWorkbook(Buffer.from(await book.xlsx.writeBuffer()),[b,a]);
 assert.equal(preview.rows.length,2);
 assert.equal(preview.rows[0].suggestedType,"halfYear");
 assert.equal(preview.rows[0].expiresOn,"2027-07-10");
 assert.deepEqual(preview.rows[1].possibleStudents,[a.id]);
 assert.deepEqual(preview.rows[1].balances.map(x=>x.quantityMs),[20,16,13].map(v=>v*hour));
 const input={key:preview.rows[1].key,studentId:a.id,requestId:randomUUID(),expectedRevision:0,type:"package",expiresOn:null,
  effectiveOn:cutoff,note:"合成匹配"};
 assert.throws(()=>selectedFeeImports(preview,[input]),{code:"invalid"});
 const [choice]=selectedFeeImports(preview,[{...input,opening:{column:"H",date:cutoff}}]);
 assert.equal(save(choice.change,choice.source).remainingMs,16*hour);
 assert.equal(readFeeView(db,b.id).terms.length,0);
 assert.throws(()=>save({...choice.change,expectedRevision:1,requestId:randomUUID()},choice.source),{code:"conflict"});
 record(clock());
 const summary=summarizeCourseHours(db,ops,f.m1.students(),{periods:[{label:"机构指定周",from:cutoff,to:day}]});
 assert.equal(summary.rows.length,1);
 assert(summary.totals[0].onsiteMs>2*hour);
 assert.equal(summary.rows[0].values[0].confirmedMs,summary.totals[0].onsiteMs);
 assert.match(courseHoursText(summary),/机构指定周.*确认课消小时/);
 const exported=new Excel.Workbook(); await exported.xlsx.load(await courseHoursWorkbook(summary));
 assert.equal(exported.worksheets[0].getCell("A2").value,a.alias);
});

test("v20 independent restore retains all 52 tables and v21 protects all new rows in SWBACK2 and export",async t=>{
 const old=exportFixture(t,1,20);
 const before=old.capture(),migrated=prepareProtectionRestore(before,2,21);
 const images=buffer=>validateProtection(buffer).images;
 function tables(buffer){
  return images(buffer).flatMap((image,index)=>{
   const db=new DatabaseSync(":memory:");db.deserialize(Buffer.from(image));
   try{return db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>{
    const query=db.prepare("SELECT * FROM "+row.name+" ORDER BY rowid");query.setReadBigInts(true);
    return [index+"/"+row.name,{sql:row.sql,rows:query.all()}];});
   }finally{db.close();}
  });
 }
 const original=new Map(tables(before)),next=new Map(tables(migrated));
 assert.equal(original.size,52);
 assert.equal(next.size,55);
 for(const [key,row] of original)assert.deepEqual(next.get(key),row,key);
 for(const [key,row] of next)if(!original.has(key))assert.deepEqual(row.rows,[]);
 assert.throws(()=>prepareProtectionRestore(migrated,2,20),/不能降级恢复/);
 const {f,a,b,fee,record,clock}=sandbox(t);
 fee(a,"package",{date:cutoff,quantityMs:15*hour});fee(b,"monthly");
 record(clock());
 const bytes=f.capture(),io=new ProtectionFiles(join(__dirname,"../build/recovery-io.exe"));
 const restored=await io.restore(f.dir,bytes,true);
 assert.deepEqual((await io.inspect(f.dir,restored.profileName,2,21,"activation")).bytes,bytes);
 const data=businessExportDocument(bytes,false);
 assert.equal(data.tables.length,55);
 assert.deepEqual(data.tables.filter(row=>["student_fee_terms","course_hour_entries","attendance_clock_events"].includes(row.table))
  .map(row=>row.exportedRows),[2,2,1]);
});

test("v0.7.3: historical reclassification keeps the charge but puts it in review",t=>{
 const {f,a,db,ops,fee,clock,record}=sandbox(t);
 fee(a,"package",{date:cutoff,quantityMs:100*hour});
 const visit=clock(a,{inAt:shanghaiMinute(day,"09:00"),outAt:shanghaiMinute(day,"13:00")});
 const charged=record(visit);
 assert.equal(charged.remainingMs,96*hour);
 fee(a,"annual");
 assert.equal(readFeeView(db,a.id).remainingMs,96*hour);
 const charge=charged.entries.find(e=>e.kind==="charge");
 assert.deepEqual(readFeeDay(db,ops,day,[a.id]).reviews.map(e=>e.id),[charge.id]);
 const totals=summarizeCourseHours(db,ops,f.m1.students(),{periods:[{label:"复核",from:day,to:day}]}).totals[0];
 assert.deepEqual([totals.confirmedMs,totals.reviewCount,totals.reviewMs],[4*hour,1,4*hour]);
});
test("v0.7.3: independent continuous weekend visit is counted once daily and once each half",t=>{
 const {f,a,clock}=sandbox(t),saturday="2027-02-06";
 t.mock.method(Date,"now",()=>shanghaiMinute(saturday,"19:30"));
 clock(a,{date:saturday,inAt:shanghaiMinute(saturday,"10:00"),outAt:shanghaiMinute(saturday,"15:00")});
 const group=f.operations.groupedAttendance();
 const stats=group.stats(saturday,saturday);
 assert.equal(stats.count,1);
 const report=require("../build/daily-report-sources.js").reportAttendance(saturday,group.view(mondayOf(saturday)),stats,
  require("../build/weekly-planning.js").readExpectedWeek(f.operations,mondayOf(saturday)));
 assert.deepEqual([report.values.am.actual,report.values.pm.actual,report.values.day.actual,report.halfDayVisits],["1","1","1",2]);
});
test("v0.7.3: overlapping clock and precise clocks are visible even if excluded from totals",t=>{
 const {f,a,clock}=sandbox(t);
 t.mock.method(Date,"now",()=>shanghaiMinute(cutoff,"19:00"));
 const p=precisePlan(f,a.id,day,"09:00","11:00");
 t.mock.method(Date,"now",()=>now);
 const c=clock(a,{inAt:shanghaiMinute(day,"09:00"),outAt:shanghaiMinute(day,"11:00")});
 const x=completePrecise(f,p,day,"09:00","11:00");
 const stats=f.operations.groupedAttendance().stats(day,day);
 assert.equal(stats.count,0);
 assert.deepEqual(stats.timedConflicts.map(v=>[v.clockId,v.preciseId]),[[c.id,x.id]]);
});

const exactTime=hm=>shanghaiMinute(day,hm);
for(const scenario of [
 {label:"四小时",blocks:[["08:00","12:00",0]],remaining:96},
 {label:"三小时四十五分",blocks:[["08:00","11:45",0]],remaining:96.25},
 {label:"同日独立三小时及四小时",blocks:[["08:00","11:00",0],["13:00","17:00",0]],remaining:93},
 {label:"排除休息三十分钟",blocks:[["08:00","12:00",30]],remaining:96.5},
 {label:"续包后扣除",blocks:[["08:00","12:00",0]],credit:20,remaining:116},
 {label:"撤销课消",blocks:[["08:00","12:00",0]],reverse:true,remaining:100},
 {label:"更正四小时为三小时",blocks:[["08:00","12:00",0]],correction:true,remaining:97}
]){
 test("v0.7.3 100-hour matrix: "+scenario.label,t=>{
  const {a,db,ops,fee,clock,record,save}=sandbox(t);
  fee(a,"package",{date:cutoff,quantityMs:360000000});
  if(scenario.credit)save({kind:"credit",requestId:randomUUID(),studentId:a.id,date:day,quantityMs:72000000,reason:"合成续包"});
  for(const [start,end,minutes] of scenario.blocks){
   const v=clock(a,{inAt:exactTime(start),outAt:exactTime(end)});
   if(!scenario.credit&&start==="08:00")assert.equal(readFeeView(db,a.id).remainingMs,360000000);
   const count=(v.outAt-v.inAt)-minutes*60000, requestId=randomUUID();
   const view=record(v,{requestId,quantityMs:count,nonBillableMs:minutes*60000,reason:minutes?"合成休息":""});
   assert.equal(record(v,{requestId,quantityMs:count,nonBillableMs:minutes*60000,reason:minutes?"合成休息":""}).remainingMs,view.remainingMs);
   if(scenario.reverse||scenario.correction){
    save({kind:"reverse",requestId:randomUUID(),studentId:a.id,entryId:requestId,reason:"合成核对"});
    if(scenario.correction)record(clock(a,{id:v.id,expectedRevision:v.revision,inAt:v.inAt,outAt:exactTime("11:00")}));
   }
  }
  assert.equal(readFeeView(db,a.id).remainingMs,scenario.remaining*3600000);
  verifyFeeRecords(db,ops);
 });
}

test("v0.7.3: cutoff, unknown departure, card conversion and later re-opening",t=>{
 const {a,b,db,ops,fee,clock,record,save}=sandbox(t);
 fee(a,"package",{date:cutoff,quantityMs:360000000});
 const old=clock(a,{date:cutoff,inAt:shanghaiMinute(cutoff,"08:00"),outAt:shanghaiMinute(cutoff,"12:00")});
 assert.throws(()=>record(old),{code:"invalid"});
 const open=clock(a,{outAt:null});
 assert.throws(()=>record(open,{quantityMs:3600000}),{code:"conflict"});
 assert.equal(readFeeView(db,a.id).remainingMs,360000000);
 fee(b,"monthly");
 const fixed=clock(b);
 assert.throws(()=>record(fixed),{code:"invalid"});
 fee(b,"package",{date:day,quantityMs:360000000});
 assert.throws(()=>record(fixed),{code:"invalid"});
 const timed=clock(a,{id:open.id,expectedRevision:1,inAt:exactTime("09:00"),outAt:exactTime("13:00")});
 const charged=record(timed);
 fee(a,"package",{date:day,quantityMs:345600000});
 save({kind:"reverse",requestId:randomUUID(),studentId:a.id,entryId:charged.entries.find(r=>r.kind==="charge").id,reason:"截止日前历史撤销"});
 assert.equal(readFeeView(db,a.id).remainingMs,345600000);
 assert.equal(confirmedCourseHours(db,day,ops).dayCount,0);
});

test("v0.7.3: atomic clock batch uses one actual timestamp and rolls back a rejected member",t=>{
 const {f,a,b,ops,clock}=sandbox(t);
 const {readClockVisits}=require("../build/attendance-clock.js");
 const command=s=>({kind:"arrival",requestId:randomUUID(),studentId:s.id,date:day,id:randomUUID(),expectedRevision:0});
 const aa=command(a),bb=command(b);
 const prior=clock(b,{outAt:null});
 assert.throws(()=>f.operations.saveAttendanceClocks([aa,bb]),{code:"conflict"});
 assert.deepEqual(readClockVisits(ops,day,day).map(v=>v.id),[prior.id]);
 f.operations.saveAttendanceClock({kind:"cancel",requestId:randomUUID(),studentId:b.id,date:day,id:prior.id,expectedRevision:1,reason:"合成清理"});
 const result=f.operations.saveAttendanceClocks([aa,bb]);
 assert.deepEqual(result.map(v=>v.inAt),[now,now]);
 assert.deepEqual(f.operations.saveAttendanceClocks([aa,bb]),result);
});

test("v0.7.3: personal backfill across days is atomic and preserves original request receipts",t=>{
 const {f,db}=sandbox(t);
 const {readPersonalDay}=require("../build/personal-work.js");
 const dates=["2027-02-03","2027-02-04"];
 const punches=dates.flatMap(date=>readPersonalDay(db,date).slots.map(slot=>({kind:"punch",date,mode:"backfill",key:slot.key,
  requestId:randomUUID(),expectedRevision:0,plannedAt:slot.plannedAt,actualTime:"09:00"})));
 assert.equal(punches.length,8);
 assert.throws(()=>f.m1.savePersonalWork({kind:"punchBatch",punches:punches.map((v,i)=>i===7?{...v,expectedRevision:1}:v)}),{code:"conflict"});
 assert.equal(db.prepare("SELECT count(*) AS n FROM personal_punch_revisions").get().n,0);
 const request={kind:"punchBatch",punches};
 f.m1.savePersonalWork(request); f.m1.savePersonalWork(request);
 assert.equal(db.prepare("SELECT count(*) AS n FROM personal_punch_revisions").get().n,8);
 assert.equal(validateProtection(f.capture()).summary.m1Version,21);
});


test("v0.7.3: March and February reports reconcile independently with the dated ledger",t=>{
 const {f,a,db,ops,clock,record,save}=sandbox(t);
 const last="2027-02-28",next="2027-03-02",opening="2027-02-27";
 t.mock.method(Date,"now",()=>shanghaiMinute(next,"20:00"));
 save({kind:"term",requestId:randomUUID(),expectedRevision:0,studentId:a.id,type:"package",effectiveOn:opening,
  expiresOn:null,note:"合成期初",opening:{date:opening,quantityMs:360000000}});
 for(const [date,end] of [[last,"11:15"],[next,"12:45"]]){
  record(clock(a,{date,inAt:shanghaiMinute(date,"09:00"),outAt:shanghaiMinute(date,end)}));
 }
 assert.equal(readFeeView(db,a.id).remainingMs,338400000);
 assert.equal(confirmedCourseHours(db,last,ops).monthMs,8100000);
 assert.equal(confirmedCourseHours(db,next,ops).monthMs,13500000);
 const summary=summarizeCourseHours(db,ops,f.m1.students(),{periods:[{label:"跨月",from:last,to:next}]});
 assert.equal(summary.totals[0].confirmedMs,21600000);
 assert.equal(summary.totals[0].onsiteMs,21600000);
 assert.equal(validateProtection(f.capture()).summary.m1Version,21);
});

test("v0.7.3: clock arrival resolves a pending group projection and flags contradictory absence",t=>{
 const {f,a,db,ops,clock}=sandbox(t);
 const group=f.operations.groupedAttendance();
 const apply=change=>group.apply({...change,requestId:randomUUID()});
 const row=apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:0,add:true}).visit;
 clock(a,{outAt:null});
 const initial=group.stats(day,day);
 assert.deepEqual([initial.students,initial.count,initial.onsiteMs,initial.absent],[1,1,null,0]);
 apply({kind:"visit",studentId:a.id,date:day,slot:"day",expectedRevision:row.revision,status:"absent"});
 const conflicted=group.stats(day,day);
 assert.deepEqual([conflicted.students,conflicted.absent,conflicted.statusConflicts.length],[1,0,1]);
 assert.deepEqual(readFeeDay(db,ops,day,[a.id]).contestedStudents,[a.id]);
});
