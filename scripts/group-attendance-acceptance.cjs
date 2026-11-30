const assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {join}=require("node:path");
const fs=require("node:fs");
const {mondayOf,shanghaiParts,weekday}=require("../build/schedule-calendar.js");
const {validateProtection}=require("../build/offline-protection.js");

module.exports=async function acceptGroupAttendance({main,ui,api,ok,wait,click,profileShot,E,output,reopen,activateSyntheticRecovery}){
 const day=shanghaiParts(Date.now()).date, monday=mondayOf(day), dow=weekday(day);
 const slot=dow===0||dow===6?"am":"day";
 const students=[];
 for(let i=1;i<=20;i++) students.push(ok(await api("createStudent",{id:randomUUID(),alias:"合成到课学生"+String(i).padStart(2,"0"),
  grade:"七年级",subjects:"数学",goal:"",notes:""})));
 await reopen();
 const ids=students.map(s=>s.id),roster=Object.fromEntries(["tue","wed","thu","fri","sat-am","sat-pm","sun-am","sun-pm"].map(key=>[key,ids]));
 const changes=async commands=>ok(await api("changeGroupedAttendance",commands)).map(ok);
 await changes([{kind:"template",requestId:randomUUID(),expectedRevision:0,effectiveWeek:monday,roster}]);
 await click("启用本周安排",".group-attendance button");
 await wait(async()=>ok(await api("groupedAttendance",monday)).enabled,"enabled group week");
 if(dow===1) await changes(ids.map(studentId=>({kind:"visit",requestId:randomUUID(),studentId,date:day,slot,expectedRevision:0,add:true})));
 if(dow===1){await click("精确签到",".group-attendance button");await click("今日到课","nav button");}
 await wait(()=>ui('document.querySelectorAll(".group-attendance tbody tr input[type=checkbox]").length===20'),"20 rendered students");
 assert.equal(await ui('Array.from(document.querySelectorAll(".group-attendance .group-name")).filter(x=>x.textContent.startsWith("合成到课学生")).length'),20);
 await click("全选当前名单",".group-attendance button");
 await click("批量确认到课",".group-attendance button");
 await wait(()=>ui('document.querySelectorAll(".group-missing").length===20'),"unknown hours remain pending");
 await profileShot("batch7b-duration-pending.png");
 await click("全选当前名单",".group-attendance button");
 await click("2 小时",".group-actions .schedule-buttons button");
 await click("填写选中时长",".group-attendance button");
 await wait(async()=>ok(await api("groupedAttendanceStats",day,day)).studySeconds===20*7200,"bulk duration");
 await click("详情与调课",".group-attendance tbody tr button");
 await wait(()=>ui('Boolean(document.querySelector(".group-details input.group-hours"))'),"individual editor");
 await ui(`(()=>{const x=document.querySelector(".group-details input.group-hours");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(x,"1.25");x.dispatchEvent(new Event("input",{bubbles:true}));x.dispatchEvent(new Event("change",{bubbles:true}));return true;})()`);
 await click("保存详情",".group-details button");
 await wait(async()=>ok(await api("groupedAttendanceStats",day,day)).studySeconds===19*7200+4500,"individual correction");
 await click("详情与调课",".group-attendance tbody tr button");
 await profileShot("batch7b-registration.png");
 await click("时长统计",".group-attendance button");
 await wait(()=>ui('Boolean(document.querySelector(".group-totals"))'),"aggregate statistics view");
 await profileShot("batch7b-statistics.png");
 await main('(()=>{const dialog='+E+'.dialog;dialog.showOpenDialog=async()=>({canceled:false,filePaths:['+JSON.stringify(output)+']});return true;})()');
 const backup=ok(await api("exportProtection"));
 const packed=validateProtection(require("node:fs").readFileSync(backup.location));
 assert.equal(packed.summary.m1Version,17);
 const preview=ok(await api("prepareBusinessExport",{includeSourceText:false}));
 assert.equal(preview.tables.length,47);
 ok(await api("cancelBusinessExport",preview.token));
 await reopen();
 const after=ok(await api("groupedAttendanceStats",day,day));
 assert.equal(after.count,20);
 assert.equal(after.studySeconds,19*7200+4500);
 assert.equal(after.missing,0);
 const isolated=ok(await api("activationStatus"));
 assert.equal(ok(await api("workspaceInfo")).mode,"synthetic");
 assert(isolated.location.startsWith("D:\\Codex-Development\\Temp\\sw-student-services-profiles\\sw-services-v17-batch7b-"));
 const stage=join(isolated.location,"group-attendance-batch-v2.stage");
 fs.writeFileSync(stage,"{ incomplete",{flag:"wx"});
 const rejected=async()=>{
  for(const [method,args] of [["exportProtection",[]],["prepareBusinessExport",[{includeSourceText:false}]],["activateRecovery",[]]]){
   const failure=await api(method,...args);
   assert.equal(failure.code,"recovery",method);
  }
 };
 const picker=path=>main('(()=>{const d='+E+'.dialog;d.showOpenDialog=async()=>({canceled:false,filePaths:['+JSON.stringify(path)+']});d.showMessageBox=async()=>({response:1});return true;})()');
 assert.equal(ok(await api("groupedAttendancePending")).kind,"unpublished");
 await rejected();
 ok(await api("recoverGroupedAttendance","archive-unpublished"));
 assert(!fs.existsSync(stage));
 assert(fs.readdirSync(isolated.location).some(x=>x.startsWith("group-attendance-evidence-unpublished-")));
 const actual=ok(await api("groupedAttendance",monday)).visits.filter(v=>v.date===day&&v.slot===slot&&v.status==="attended");
 const batch=actual.slice(0,2).map(v=>({kind:"visit",requestId:randomUUID(),studentId:v.studentId,date:day,slot,
   expectedRevision:v.revision,note:"合成恢复核对"}));
 await changes(batch.slice(0,1));
 const payload=JSON.stringify(batch), sha256=createHash("sha256").update(payload).digest("hex")+"\n";
 const journal=join(isolated.location,"group-attendance-batch-v2.json");
 fs.writeFileSync(journal,JSON.stringify({payload,sha256}),{flag:"wx"});
 await reopen();
 assert.deepEqual(ok(await api("groupedAttendancePending")).receipts,["committed","uncommitted"]);
 await wait(()=>ui('document.querySelector(".group-attendance").innerText.includes("已提交 1 项 · 未提交 1 项")'),"receipt recovery status");
 await profileShot("batch7b-journal-recovery.png");
 await rejected();
 await changes(batch);
 assert.equal(ok(await api("groupedAttendancePending")).kind,"empty");
 const legacyGuard=join(isolated.location,"group-attendance-request.guard");
 fs.writeFileSync(legacyGuard,sha256,{flag:"wx"});
 await reopen();
 assert.deepEqual(ok(await api("groupedAttendancePending")),{kind:"damaged",canVerifyOriginal:true});
 await rejected();
 const original=join(output,"synthetic-original-batch.json");
 fs.writeFileSync(original,payload,{flag:"wx"});await picker(original);
 ok(await api("recoverGroupedAttendance","verify-original"));
 assert.deepEqual(ok(await api("groupedAttendancePending")).receipts,["committed","committed"]);
 const saved=ok(await api("groupedAttendance",monday)).visits;
 await changes(batch);
 assert.deepEqual(ok(await api("groupedAttendance",monday)).visits,saved);
 assert.equal(ok(await api("groupedAttendancePending")).kind,"empty");
 assert(fs.readdirSync(isolated.location).some(x=>x.startsWith("group-attendance-evidence-legacy-guard-")));
 await reopen();
 await picker(output);
 const recoveredBackup=ok(await api("exportProtection"));
 const recoveredExport=ok(await api("prepareBusinessExport",{includeSourceText:false}));
 assert.equal(recoveredExport.tables.length,47);
 ok(await api("cancelBusinessExport",recoveredExport.token));
 await picker(recoveredBackup.location);
 const restored=ok(await api("restoreProtection"));
 await activateSyntheticRecovery(join(restored.location,"restore.ready"));
 const switched=ok(await api("activationStatus"));
 assert.notEqual(switched.location,isolated.location);
 assert.deepEqual(ok(await api("groupedAttendance",monday)).visits,saved);
 assert.equal(ok(await api("groupedAttendanceStats",day,day)).studySeconds,after.studySeconds);
 return {students:20,date:day,version:17,ops:4,unknownVisible:20,batchHoursSaved:20,individualSeconds:4500,expectedSeconds:after.studySeconds,
  reviewRecovery:{unpublishedPreserved:true,partCommittedAfterRestart:true,legacyGuardVerified:true,replayExact:true,blockedAndResumed:["backup","export","switch"],isolatedActivationPassed:true},
  reopened:true,backupSchema:packed.summary.m1Version,exportTables:preview.tables.length,screenshots:["batch7b-duration-pending.png","batch7b-registration.png","batch7b-statistics.png","batch7b-journal-recovery.png"]};
};

