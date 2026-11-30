const assert=require("node:assert/strict");
const {readFile}=require("node:fs/promises");
const {join}=require("node:path");
const {shanghaiMinute,shanghaiParts}=require("../build/schedule-calendar.js");
const {validateProtection}=require("../build/offline-protection.js");

module.exports=async function acceptPersonalWork({main,ui,api,ok,wait,click,select,profileShot,E,output,activateSyntheticRecovery,reopen}){
 assert.equal(ok(await api("workspaceInfo")).mode,"synthetic");
 assert.equal(ok(await api("studentRecordVersion")),20);
 const tuesday="2026-11-24",wednesday="2026-11-25",thursday="2026-11-26",saturday="2026-11-28";
 const fixed=shanghaiMinute(wednesday,"16:50");
 await main("Date.now=()=>"+fixed+";true");
 await ui("Date.now=()=>"+fixed+";window.confirm=()=>true;true");
 const read=async(date)=>ok(await api("personalDay",date));
 const slots=()=>ui('[...document.querySelectorAll(".report-slot-header input")].map(input=>input.value)');
 const preview=()=>ui('document.querySelector(".report-preview pre")?.textContent');
 const personal=".personal-work button";
 const punchThree=".personal-punches > li:nth-child(3) button";
 async function set(selector,value){
  await ui('(()=>{ const el=document.querySelector('+JSON.stringify(selector)+');'+
   'const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;'+
   'Object.getOwnPropertyDescriptor(proto,"value").set.call(el,'+JSON.stringify(value)+');'+
   'el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));return true;})()');
 }
 async function locate(date){
  await set('[aria-label="定位机构周"]',date);
  await wait(()=>ui('document.querySelector(".personal-work-heading p")?.innerText.startsWith('+JSON.stringify(date)+')&&'+
   'Boolean(document.querySelector(".personal-shift-actions"))'),"SOP date "+date);
 }
 await locate(tuesday);
 assert.equal((await read(tuesday)).shift,"late");
 assert.equal(await ui('document.querySelector(".personal-work-count strong").textContent'),"0 / 4");
 await locate(wednesday);
 assert.equal((await read(wednesday)).shift,"early");
 assert.equal(await ui('document.querySelectorAll(".personal-punches [data-due]").length'),3);
 assert.equal((await read(wednesday)).slots[2].history.length,0);
 await click("确认当前时间",punchThree);
 await wait(async()=> (await read(wednesday)).slots[2].history[0]?.mode==="now","manually confirmed");
 await click("该日临时调班",personal);
 assert.equal(await ui("window.profileSwitchReady(false)"),false);
 await select(".personal-shift-editor select","late");
 await click("保存班次",personal);
 await wait(async()=> (await read(wednesday)).shift==="late","today override saved");
 await wait(()=>ui('document.querySelector(".personal-work-heading p").innerText.includes("临时调班")'),"temporary shift visible");
 const planned=(await read(wednesday)).slots.map(slot=>shanghaiParts(slot.plannedAt).time);
 assert.deepEqual(planned,["09:00","12:00","14:00","21:00"]);
 await click("撤销确认",punchThree);
 await wait(async()=> (await read(wednesday)).slots[2].history[0]?.mode==="revoke","revocation");
 await click("补记",punchThree);
 await set(".personal-shift-editor input[type=time]","15:30");
 await click("保存补记",personal);
 await wait(async()=> (await read(wednesday)).slots[2].history[0]?.mode==="backfill","backfill");
 await wait(()=>ui('document.querySelector(".personal-punches > li:nth-child(3)").innerText.includes("15:30")'),"backfill visible");
 assert.equal(await ui('document.querySelector(".personal-work-count strong").textContent'),"1 / 4");
 await profileShot("personal-punches.png");
 await click("设置每周班次",personal);
 await select(".personal-shift-grid label:nth-child(4) select","early");
 await click("保存班次",personal);
 await wait(async()=> (await read(thursday)).shift==="early","next-day weekly default");
 assert.equal((await read(tuesday)).shift,"late");
 assert.equal((await read(saturday)).slots.length,0);

 await click("每日日报",".workspace-primary button");
 await wait(()=>ui('Boolean(document.querySelector(".daily-report .report-preview"))'),"daily report initially loaded");
 await set(".daily-report .schedule-heading input",wednesday);
 await wait(async()=> (await slots()).join("/")===["09:00—12:00","16:00—18:00","18:00—21:00"].join("/"),"auto late preset");
 await click("添加工作事项",".report-time-slot:first-of-type button");
 await set(".report-time-slot:first-of-type textarea","合成保留工作事项");
 await click("拆分时段",".report-time-slot:first-of-type button");
 await set(".report-time-slot:first-of-type input[type=time]","10:00");
 await click("确认拆分",".report-time-slot:first-of-type button");
 assert.deepEqual((await slots()).slice(0,2),["09:00—10:00","10:00—12:00"]);
 await click("与下一段合并",".report-time-slot:first-of-type button");
 assert.equal(await ui('document.querySelector(".report-time-slot:first-of-type textarea").value'),"合成保留工作事项");
 assert.equal((await slots())[0],"09:00—12:00");
 await ui('document.querySelector(".report-references").open=true;true');
 await wait(()=>ui('document.querySelector(".report-references").innerText.includes("下午上班打卡 15:30")'),"optional punch reference");
 assert.doesNotMatch(await preview(),/个人打卡/);
 await click("选入",".report-references section[aria-label='当天事实'] li button");
 assert.match(await preview(),/个人打卡：下午上班打卡 15:30/);
 await profileShot("shift-linked-report.png");
 await click("编辑最终全文",".report-preview button");
 const raw="合成已编辑正文\n原时段和人工正文保持一致。";
 await set(".report-preview textarea",raw);
 await select(".report-shift-row select","early");
 assert.equal(await ui('document.querySelector(".report-preview textarea").value'),raw);
 assert((await slots()).includes("09:00—12:00"));
 assert((await slots()).includes("14:00—16:00"));
 await click("保存草稿",".report-save-actions button");
 const readReport=async()=>ok(await api("reportDay",wednesday));
 await wait(async()=> (await readReport()).history[0]?.body===raw,"manual body persisted");
 const prior=await read(wednesday),report=(await readReport()).history[0];
 assert.equal(report.draft.shiftPreset,"early");
 assert.equal(report.draft.slots.flatMap(slot=>slot.items).find(item=>item.ref?.kind==="punch").ref.revision,"3");
 await reopen();
 assert.deepEqual(await read(wednesday),prior);
 assert.deepEqual((await readReport()).history[0],report);

 await main(E+".dialog.showOpenDialog=async()=>({canceled:false,filePaths:["+JSON.stringify(output)+"]});true");
 const backup=ok(await api("exportProtection"));
 assert.equal(validateProtection(await readFile(backup.location)).summary.m1Version,20);
 await main(E+".dialog.showOpenDialog=async()=>({canceled:false,filePaths:["+JSON.stringify(backup.location)+"]});true");
 await main(E+".dialog.showMessageBox=async()=>({response:1});true");
 const restored=ok(await api("restoreProtection"));
 await activateSyntheticRecovery(join(restored.location,"restore.ready"));
 assert.deepEqual(await read(wednesday),prior);
 assert.deepEqual((await readReport()).history[0],report);
 const exported=ok(await api("prepareBusinessExport",{includeSourceText:false}));
 assert.equal(exported.tables.length,52);
 assert.equal(exported.tables.find(row=>row.table==="personal_punch_revisions").exportedRows,3);
 return {schema:20,shanghaiClock:true,defaultShifts:true,manualPunchOnly:true,revocationHistory:true,preservedPlannedTime:true,
  reportPresets:true,splitMerge:true,preservedManualBody:true,optionalReference:true,nativeRestoreAndActivation:true,exportTables:52};
};
