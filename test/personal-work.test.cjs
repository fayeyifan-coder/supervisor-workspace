const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID}=require("node:crypto");
const {join}=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {exportFixture}=require("./export-fixture.cjs");
const {WorkspaceDatabase}=require("../build/database.js");
const {readPersonalDay,verifyPersonalWork}=require("../build/personal-work.js");
const {shanghaiMinute,shanghaiParts}=require("../build/schedule-calendar.js");
const {defaultPersonalWeek}=require("../build/personal-work-model.js");
const {newReportDraft,splitReportSlot,mergeReportSlots,renderReportBody}=require("../build/daily-report-model.js");
const {readReportDay}=require("../build/daily-report.js");
const {captureProtection,prepareProtectionRestore,ProtectionFiles,validateProtection}=require("../build/offline-protection.js");
const {businessExportDocument}=require("../build/business-export.js");

const mon="2027-01-04",tue="2027-01-05",wed="2027-01-06",thu="2027-01-07",fri="2027-01-08",sat="2027-01-09";
const times=view=>view.slots.map(slot=>shanghaiParts(slot.plannedAt).time);
const request=(kind,expectedRevision,fields)=>({kind,expectedRevision,requestId:randomUUID(),...fields});
const at=(date,time)=>shanghaiMinute(date,time);
const settings={revision:0,identity:{campus:"合成校区",role:"合成岗位",teacher:"合成老师"},items:[]};

test("Shanghai defaults, independent dated overrides and opt-in personal weekend punches",t=>{
 const f=exportFixture(t,1,20),db=f.m1.protectionConnection();
 const ops=f.operations.protectionConnection(),studentPlans=ops.prepare("SELECT * FROM attendance_plans").all();
 const view=date=>readPersonalDay(db,date);
 const put=input=>f.m1.savePersonalWork(input);
 let clock=at(tue,"11:20");t.mock.method(Date,"now",()=>clock);
 assert.equal(view(mon).shift,"rest");
 assert.equal(view(mon).slots.length,0);
 assert.deepEqual(times(view(tue)),["09:00","12:00","16:00","21:00"]);
 assert.deepEqual(times(view(wed)),["09:00","12:00","14:00","19:00"]);
 assert.equal(view(thu).shift,"late");
 assert.equal(view(fri).shift,"early");
 assert.equal(view(sat).shift,"weekend");
 assert.equal(view(sat).slots.length,0);
 const edits=request("week",0,{shifts:defaultPersonalWeek.map((s,i)=>i===2?"late":s),weekendPunches:false});
 assert.equal(put(edits),null);assert.equal(put(edits),null);
 assert.equal(view(tue).weekly.effectiveOn,wed);
 assert.equal(view(tue).shift,"late");
 assert.equal(view(wed).shift,"late");
 put(request("override",0,{date:wed,shift:"rest"}));
 assert.equal(view(wed).shift,"rest");
 assert.equal(view(thu).shift,"late");
 put(request("override",1,{date:wed,shift:"early"}));
 assert.equal(view(wed).shift,"early");
 put(request("override",2,{date:wed,shift:null}));
 assert.equal(view(wed).shift,"late");
 clock=at(fri,"10:00");
 assert.throws(()=>put(request("override",3,{date:wed,shift:"rest"})),{code:"invalid"});
 put(request("week",1,{shifts:[...defaultPersonalWeek],weekendPunches:true}));
 assert.deepEqual(times(view(sat)),["08:00","12:00","14:00","18:00"]);
 assert.deepEqual(ops.prepare("SELECT * FROM attendance_plans").all(),studentPlans);
 assert.equal(db.prepare("SELECT count(*) AS n FROM personal_punch_revisions").get().n,0);
 verifyPersonalWork(db);
});

test("manual punches freeze planned time and keep confirmation, revocation and backfill history",t=>{
 const f=exportFixture(t,0,20),db=f.m1.protectionConnection(),view=date=>readPersonalDay(db,date);
 let clock=at(wed,"15:10");t.mock.method(Date,"now",()=>clock);
 const put=input=>f.m1.savePersonalWork(input);
 const punch=(date,key,mode,actualTime,slot=view(date).slots.find(row=>row.key===key))=>
  request("punch",slot.history[0]?.revision??0,{date,key,plannedAt:slot.plannedAt,mode,actualTime});
 assert(view(wed).slots.every(slot=>slot.history.length===0));
 const first=punch(wed,"pmIn","now");
 put(first);put(first);
 assert.deepEqual(view(wed).slots[2].history[0],{date:wed,key:"pmIn",revision:1,mode:"now",
  plannedAt:at(wed,"14:00"),actualAt:at(wed,"15:10"),registeredAt:at(wed,"15:10")});
 const stale=punch(wed,"pmOut","backfill","15:05");
 put(request("override",0,{date:wed,shift:"late"}));
 assert.equal(view(wed).shift,"late");
 assert.equal(view(wed).slots[2].plannedAt,at(wed,"14:00"));
 assert.equal(view(wed).slots[3].plannedAt,at(wed,"21:00"));
 assert.throws(()=>put(stale),{code:"conflict"});
 assert.throws(()=>put(punch(wed,"pmOut","backfill","22:10")),{code:"invalid"});
 assert.throws(()=>put(punch(tue,"amIn","now")),{code:"invalid"});
 assert.throws(()=>put(punch(wed,"amIn","revoke")),{code:"conflict"});
 clock=at(thu,"09:00");
 put(punch(wed,"pmIn","revoke"));
 put(punch(wed,"pmIn","backfill","14:03"));
 put(punch(tue,"amIn","backfill","09:15"));
 assert.deepEqual(view(wed).slots[2].history.map(row=>[row.mode,row.actualAt]),[
  ["backfill",at(wed,"14:03")],["revoke",null],["now",at(wed,"15:10")],
 ]);
 assert.equal(view(tue).slots[0].history[0].registeredAt,at(thu,"09:00"));
 verifyPersonalWork(db);
});

test("report shift presets, split and merge keep tasks once, and pin a confirmed punch reference",t=>{
 const f=exportFixture(t,0,20),db=f.m1.protectionConnection();
 const clock=at(tue,"11:00");t.mock.method(Date,"now",()=>clock);
 const source=readPersonalDay(db,tue).slots[0];
 f.m1.savePersonalWork(request("punch",0,{date:tue,key:source.key,mode:"now",plannedAt:source.plannedAt}));
 const draft=newReportDraft(tue,settings,undefined,"late");
 assert.deepEqual(draft.slots.map(slot=>slot.time),["09:00—12:00","16:00—18:00","18:00—21:00"]);
 assert.equal(draft.type,"weekday");
 assert.deepEqual(newReportDraft(wed,settings,undefined,"early").slots.map(s=>s.time),["09:00—12:00","14:00—16:00","16:00—19:00"]);
 assert.equal(newReportDraft(sat,settings,undefined,"weekend").slots.length,4);
 assert.equal(newReportDraft(mon,settings,undefined,"rest").slots.length,0);
 const item={id:randomUUID(),text:"合成已确认打卡",ref:{kind:"punch",id:tue+"/"+source.key,revision:"1",studentIds:[]},state:"ready"};
 draft.slots[0].items=[item];
 assert.equal(splitReportSlot(draft.slots[0],"12:00","extra"),null);
 const parts=splitReportSlot(draft.slots[0],"10:30","extra");
 assert.deepEqual(parts.map(s=>[s.time,s.items.length]),[["09:00—10:30",1],["10:30—12:00",0]]);
 assert.deepEqual(mergeReportSlots(...parts).items,[item]);
 assert.equal(mergeReportSlots(parts[0],draft.slots[1]),null);
 const body=renderReportBody(tue,draft);
 const bad=structuredClone(draft);bad.slots[0].items[0].ref.revision="2";
 const report=(draft,body)=>request("report",0,{date:tue,draft,body,state:"confirmed",origin:"composed"});
 assert.throws(()=>f.m1.saveDailyReport(report(bad,body)),{code:"invalid"});
 f.m1.saveDailyReport(report(draft,body));
 f.m1.savePersonalWork(request("punch",1,{date:tue,key:source.key,mode:"revoke",plannedAt:source.plannedAt}));
 const saved=readReportDay(db,tue).history[0];
 assert.equal(saved.body,body);
 assert.equal(saved.draft.shiftPreset,"late");
 assert.equal(saved.draft.slots[0].items[0].ref.revision,"1");
 assert.equal(validateProtection(captureProtection(f.stores,"0.7.1",2,20)).summary.m1Version,20);
});

function snapshot(bytes){
 return validateProtection(bytes).images.map(image=>{
  const db=new DatabaseSync(":memory:");
  try{
   db.deserialize(image);
   return new Map(db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
    .map(({name,sql})=>{
      const columns=db.prepare("PRAGMA table_info("+name+")").all().map(col=>col.name);
      const query=db.prepare("SELECT * FROM "+name+" ORDER BY "+columns.join(","));
      query.setReadBigInts(true);return [name,{sql,columns,rows:query.all()}];
    }));
  }finally{db.close();}
 });
}
test("v20 isolated restore protects prior data plus separate personal shift and punch rows",async t=>{
 const backup=(f,v)=>captureProtection(f.stores,"0.7.1",2,v);
 for(const version of [17,19]){
  const old=exportFixture(t,1,version);
  if(version===19)old.m1.saveDailyReport(request("report",0,{date:tue,draft:newReportDraft(tue,settings),body:"合成历史日报",
    state:"confirmed",origin:"pasted"}));
  const bytes=backup(old,version),next=prepareProtectionRestore(bytes,2,20),before=snapshot(bytes),after=snapshot(next);
  assert.equal(before.reduce((sum,rows)=>sum+rows.size,0),version===17?47:50);
  assert.equal(after.reduce((sum,rows)=>sum+rows.size,0),52);
  for(const [i,rows] of before.entries())for(const [name,data] of rows)assert.deepEqual(after[i].get(name),data,name);
  assert.deepEqual(after[0].get("personal_shift_revisions").rows,[]);
  assert.deepEqual(after[0].get("personal_punch_revisions").rows,[]);
  assert.throws(()=>prepareProtectionRestore(next,2,version),/不能降级/);
 }
 const f=exportFixture(t,1,20),db=f.m1.protectionConnection();
 t.mock.method(Date,"now",()=>at(tue,"11:00"));
 f.m1.savePersonalWork(request("override",0,{date:tue,shift:"early"}));
 const slot=readPersonalDay(db,tue).slots[0];
 f.m1.savePersonalWork(request("punch",0,{date:tue,key:slot.key,mode:"now",plannedAt:slot.plannedAt}));
 const bytes=backup(f,20),io=new ProtectionFiles(join(__dirname,"../build/recovery-io.exe"));
 const restored=await io.restore(f.dir,bytes,true);
 assert.deepEqual((await io.inspect(f.dir,restored.profileName,2,20,"activation")).bytes,bytes);
 const path=join(restored.location,"data");
 const recovered=WorkspaceDatabase.open(join(path,"mvp.sqlite3"),join(path,"mvp.initialized"),20);
 try{assert.deepEqual(readPersonalDay(recovered.protectionConnection(),tue),readPersonalDay(db,tue));}finally{recovered.close();}
 const exported=businessExportDocument(bytes,false);
 assert.equal(exported.tables.length,52);
 for(const name of ["personal_shift_revisions","personal_punch_revisions"])
  assert.equal(exported.tables.find(row=>row.table===name).exportedRows,1);
});
