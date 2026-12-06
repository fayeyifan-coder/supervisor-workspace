const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID}=require("node:crypto");
const {join}=require("node:path");
const {exportFixture}=require("./export-fixture.cjs");
const {blankFields,backfillPreview,durationSeconds,parseBackfillPaste,resolveBackfillTime}=require("../build/attendance-backfill.js");
const {readClockHistory}=require("../build/attendance-clock.js");
const {readFeeDay,readFeeView}=require("../build/course-hours.js");
const {prepareBackfillLesson}=require("../build/learning-daily.js");
const {readExpectedWeek}=require("../build/weekly-planning.js");
const {readReportFacts}=require("../build/daily-report-sources.js");
const {mondayOf,shanghaiMinute,shiftDate}=require("../build/schedule-calendar.js");
const {captureProtection,ProtectionFiles,validateProtection}=require("../build/offline-protection.js");
const {DatabaseSync}=require("node:sqlite");

const saturday="2027-02-06";
const hour=3600000;
const at=time=>shanghaiMinute(saturday,time);
const fields=extra=>({...blankFields,...extra});
function fixture(t){
  t.mock.method(Date,"now",()=>at("20:00"));
  const f=exportFixture(t,0,21);
  const make=(alias)=>f.m1.createStudent({id:randomUUID(),alias,grade:"合成年级",subjects:"数学",goal:"",notes:""});
  const a=make("合成签到甲"),b=make("合成签到乙");
  const m1=f.m1.protectionConnection(),ops=f.operations.protectionConnection();
  const fee=input=>f.m1.saveFeeChanges(ops,[{change:input,source:null}])[0];
  const clock=(person,start,end,extra={})=>({id:randomUUID(),requestId:randomUUID(),studentId:person.id,date:saturday,
    expectedRevision:0,kind:"correction",inAt:at(start),outAt:at(end),reason:"合成补录",
    backfill:{studySeconds:null,nonBillableMs:null,original:"合成原文"},...extra});
  const day=()=>readFeeDay(m1,ops,saturday,[a.id,b.id]);
  const group=f.operations.groupedAttendance();
  const command=raw=>group.apply({requestId:randomUUID(),...raw});
  return {...f,a,b,m1db:m1,ops,fee,clock,day,group,command};
}

test("backfill derives either timestamp without filling an unknown time or conflating learning duration",()=>{
  assert.deepEqual(resolveBackfillTime(saturday,fields({end:"16:30",onsite:"2小时15分",study:"95分钟",nonBillable:"10分钟"})),{
    times:{start:at("14:15"),end:at("16:30"),inferred:"start"},study:5700,nonBillable:600});
  assert.deepEqual(resolveBackfillTime(saturday,fields({start:"9:00",onsite:"0.75"})).times,{start:at("09:00"),end:at("09:45"),inferred:"end"});
  assert.equal(resolveBackfillTime(saturday,fields({end:"10:00"})).kind,"missing");
  assert.equal(resolveBackfillTime(saturday,fields({start:"09:00",end:"10:00"})).study,null);
  assert.equal(resolveBackfillTime(saturday,fields({start:"09:00",end:"10:00",study:"2小时"})).kind,"conflict");
  assert.equal(resolveBackfillTime(saturday,fields({end:"00:30",onsite:"1小时"})).kind,"conflict");
  assert.equal(resolveBackfillTime(saturday,fields({start:"09:00",end:"10:00",onsite:"1.5小时"})).kind,"conflict");
});

test("backfill parses Excel tabular rows, quoted cell text and local natural-language notes",()=>{
  const source="姓名\t离校时间\t在校时长\t学习内容\r\n合成签到甲\t16:30\t2.5\t\"合成学习\r\n合成督学\"";
  const [xls]=parseBackfillPaste(source);
  assert.equal(xls.name,"合成签到甲");
  assert.equal(xls.end,"16:30");
  assert.equal(xls.onsite,"2.5");
  assert.equal(xls.content,"合成学习\r\n合成督学");
  assert.equal(xls.original,source.split("\r\n").slice(1).join("\r\n"));
  const [notes]=parseBackfillPaste("2027-02-06 合成签到乙 17:45离校 在校2小时20分 学习了55分钟，不计费15分钟；整理比例应用题");
  assert.equal(notes.statedDate,saturday);
  assert.equal(notes.name,"合成签到乙");
  assert.equal(notes.end,"17:45");
  assert.equal(notes.study,"55分钟");
  assert.equal(notes.nonBillable,"15分钟");
  assert(notes.content.includes("整理比例应用题"));
  const [evening]=parseBackfillPaste("2027年2月6日 合成签到乙 下午 4:30 离校 在校2 小时 15 分钟");
  assert.deepEqual([evening.name,evening.statedDate,evening.end,durationSeconds(evening.onsite)],["合成签到乙","2027年2月6日","16:30",8100]);
  assert.equal(parseBackfillPaste("合成签到乙 中午11:30离校 在校1小时")[0].end,"11:30");
  const [midnight]=parseBackfillPaste("合成签到乙 晚上12:30离校 在校1小时");
  assert.equal(midnight.end,"");
  assert.equal(midnight.unclear,true);
  assert.equal(parseBackfillPaste("合成签到乙 16:00 说明")[0].unclear,true);
});

test("backfill keeps independent student visits and commitments when another row fails",t=>{
  const {a,b,m1db,ops,operations,clock,day,group,command}=fixture(t);
  const first=clock(a,"08:40","10:10");
  const second=clock(a,"14:05","15:55",{backfill:{studySeconds:3700,nonBillableMs:600000,original:"合成时长"}});
  const third=clock(b,"15:00","16:30");
  const put=input=>operations.saveAttendanceClock(input);
  assert.equal(put(first).revision,1);
  assert.throws(()=>put(clock(a,"09:50","11:00")),{code:"conflict"});
  assert.equal(put(second).revision,1);
  assert.equal(put(third).revision,1);
  assert.deepEqual(put(second),put(second));
  assert.deepEqual([group.stats(saturday,saturday,a.id).halfDayVisits,group.stats(saturday,saturday,a.id).onsiteMs,
    group.stats(saturday,saturday,a.id).studySeconds],[2,200*60000,3700]);
  assert.equal(day().visits.length,3);
  const row={...fields({start:"14:05",end:"15:55"}),studentId:a.id,name:"",original:"",verified:false,reason:"",target:null};
  assert.equal(backfillPreview(saturday,"pm",row,day(),[],at("18:00")).kind,"existing");
  assert.equal(backfillPreview(saturday,"am",row,day(),[],at("18:00")).kind,"conflict");
  assert.equal(readClockHistory(ops,saturday).length,3);
  assert.equal(readFeeView(m1db,b.id).entries.length,0);
  const week=mondayOf(saturday);command({kind:"enable",week});
  command({kind:"visit",studentId:b.id,date:saturday,slot:"am",expectedRevision:0,add:true,status:"absent"});
  assert.throws(()=>put(clock(b,"09:00","10:00")),{code:"conflict"});
  assert.equal(day().visits.length,3);
});

test("backfill matches old learning facts, requires supplements and exposes saved facts to the daily report",t=>{
  const {a,clock,m1,m1db,ops,operations,group,work}=fixture(t);
  const actual=operations.saveAttendanceClock(clock(a,"08:40","10:10"));
  const input={studentId:a.id,date:saturday,attendanceId:actual.id,attendanceRevision:1,subject:"数学",content:"合成分数讲解",supplement:false};
  const write=change=>{
    const draft=prepareBackfillLesson(m1db,ops,change);
    return "createdAt" in draft?draft:m1.addLesson(draft);
  };
  const first=write(input);
  assert.deepEqual(write(input),first);
  assert.equal(first.completion,"未登记");
  assert.throws(()=>write({...input,content:"合成课后补充"}),{code:"conflict"});
  assert.throws(()=>write({...input,content:"合成课后补充",supplement:true,attendanceRevision:2}),{code:"conflict"});
  write({...input,content:"合成课后补充",supplement:true});
  const report=readReportFacts({m1:m1db,ops,work:work.protectionConnection()},saturday,[a],group.view(mondayOf(saturday)),group.stats(saturday,saturday),null,readExpectedWeek(operations,mondayOf(saturday)));
  assert.equal(report.candidates.filter(item=>item.ref.kind==="learning"&&item.ref.id===first.id).length,1);
  assert.equal(m1db.prepare("SELECT count(*) AS n FROM learning_records").get().n,2);
});

test("backfill correction retains the old charge and snapshot restoration preserves original text and durations",async t=>{
  const {a,clock,m1db,ops,operations,fee,day,stores,dir}=fixture(t);
  const opening=shiftDate(saturday,-1);
  fee({kind:"term",studentId:a.id,requestId:randomUUID(),expectedRevision:0,type:"package",effectiveOn:opening,expiresOn:null,
    opening:{date:opening,quantityMs:100*hour},note:"合成课包"});
  const previous=operations.saveAttendanceClock(clock(a,"08:00","12:00"));
  fee({kind:"charge",studentId:a.id,requestId:randomUUID(),date:saturday,basis:{kind:"clock",id:previous.id,revision:1},
    quantityMs:4*hour,nonBillableMs:0,reason:""});
  const correction=clock(a,"08:00","11:00",{id:previous.id,expectedRevision:1,reason:"合成史实核对",
    backfill:{studySeconds:7500,nonBillableMs:17*60000,original:"合成原文\n次行"}});
  const amended=operations.saveAttendanceClock(correction);
  assert.deepEqual(operations.saveAttendanceClock(correction),amended);
  assert.equal(readFeeView(m1db,a.id).remainingMs,96*hour);
  assert.equal(day().visits[0].status,"review");
  assert.equal(day().reviews.length,1);
  const snapshot=captureProtection(stores,"0.7.3",2,21);
  assert.equal(validateProtection(snapshot).summary.m1Version,21);
  const native=new ProtectionFiles(join(__dirname,"..","build","recovery-io.exe"));
  const restored=await native.restore(dir,snapshot);
  const db=new DatabaseSync(join(restored.location,"recovery","operations.sqlite3"),{readOnly:true});
  try{
    const history=readClockHistory(db,saturday);
    assert.equal(history.length,2);
    assert.deepEqual(history[0].backfill,correction.backfill);
    assert.equal(history[0].revision,2);
    assert.equal(history[1].revision,1);
  }finally{db.close();}
});

test("ordinary clock corrections inherit the original backfill fields without changing the charge or request identity",async t=>{
  const {a,clock,m1db,ops,operations,fee,day,stores,dir}=fixture(t);
  const opening=shiftDate(saturday,-1);
  fee({kind:"term",studentId:a.id,requestId:randomUUID(),expectedRevision:0,type:"package",effectiveOn:opening,expiresOn:null,
    opening:{date:opening,quantityMs:100*hour},note:"合成期初"});
  const details={studySeconds:10800,nonBillableMs:1800000,original:"合成原文\n第二行"};
  const original=operations.saveAttendanceClock(clock(a,"08:00","12:00",{backfill:details}));
  fee({kind:"charge",studentId:a.id,requestId:randomUUID(),date:saturday,basis:{kind:"clock",id:original.id,revision:1},
    quantityMs:3.5*hour,nonBillableMs:details.nonBillableMs,reason:"合成休息扣除"});
  const edit=clock(a,"08:30","12:00",{id:original.id,expectedRevision:1,reason:"合成普通更正",backfill:undefined});
  for(const outAt of [at("10:30"),null])
    assert.throws(()=>operations.saveAttendanceClock({...edit,outAt}),{code:"invalid",message:/原.*时长/});
  assert.equal(readClockHistory(ops,saturday).length,1);
  const amended=operations.saveAttendanceClock(edit);
  assert.deepEqual(amended.backfill,details);
  assert.deepEqual(operations.saveAttendanceClock(edit),amended);
  assert.throws(()=>operations.saveAttendanceClock({...edit,outAt:at("11:45")}),{code:"conflict"});
  assert.equal(readFeeView(m1db,a.id).remainingMs,96.5*hour);
  assert.equal(day().visits[0].status,"review");
  const snapshot=captureProtection(stores,"0.7.3",2,21);
  const native=new ProtectionFiles(join(__dirname,"..","build","recovery-io.exe"));
  const restored=await native.restore(dir,snapshot);
  const db=new DatabaseSync(join(restored.location,"recovery","operations.sqlite3"),{readOnly:true});
  try{
    assert.deepEqual(readClockHistory(db,saturday).sort((a,b)=>b.revision-a.revision).map(row=>[row.revision,row.backfill]),[[2,details],[1,details]]);
  }finally{db.close();}
});

test("Chinese attendance shorthand keeps reliable time and duration suggestions and leaves ambiguity for review",()=>{
  const [leave]=parseBackfillPaste("合成学生 下午四点走，来了两个半小时，学习了五十分钟");
  assert.deepEqual([leave.end,durationSeconds(leave.onsite),durationSeconds(leave.study),leave.unclear],["16:00",9000,3000,false]);
  const [half]=parseBackfillPaste("合成学生下午4点半才离校 来了2小时");
  assert.deepEqual([half.name,half.end,durationSeconds(half.onsite)],["合成学生","16:30",7200]);
  const [end]=parseBackfillPaste("合成学生 17:00走了 待了两小时");
  assert.deepEqual([end.end,durationSeconds(end.onsite)],["17:00",7200]);
  assert.equal(parseBackfillPaste("合成学生 16:00走 来了2小时左右")[0].onsite,"");
  for(const note of ["四点走","晚上十二点半离校","几点走 来了几小时","计划下午四点半离校","下午四点还没走","下午四点或者五点走"]){
    const [row]=parseBackfillPaste("合成学生 "+note);
    assert.equal(row.end,"",note);
    assert.equal(row.unclear,true,note);
    assert.equal(row.original,"合成学生 "+note);
  }
});
