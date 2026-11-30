const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {join}=require("node:path");
const fs=require("node:fs/promises");
const {fakeSigninTemplate}=require("../test/signin-template-fixture.cjs");
const {mondayOf,shanghaiParts,shiftDate}=require("../build/schedule-calendar.js");
const {validateProtection}=require("../build/offline-protection.js");

module.exports=async function acceptSop({main,ui,api,ok,wait,click,profileShot,E,output,reopen,activateSyntheticRecovery}){
  assert.equal(await main(E+".app.getVersion()"),"0.7.0");
  assert.equal(ok(await api("workspaceInfo")).mode,"synthetic");
  const today=shanghaiParts(Date.now()).date, week=mondayOf(today), tuesday=shiftDate(week,1);
  const next=shiftDate(week,7);
  const show=async()=>{await click("教学办公","nav button");await click("督学工作流 SOP",".office-nav button");};
  const picker=(path,save=false)=>main(E+".dialog."+(save?"showSaveDialog":"showOpenDialog")+"=async()=>("+
    JSON.stringify({canceled:false,filePath:path,filePaths:[path]})+");true");
  const fill=(label,value)=>ui(`(()=>{
    const e=[...document.querySelectorAll(".sop label")].find(el=>el.textContent.trim()===${JSON.stringify(label)})?.querySelector("input,textarea");
    if(!e)throw Error("Missing field "+${JSON.stringify(label)});
    const proto=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto,"value").set.call(e,${JSON.stringify(value)});
    e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));
    return true;
  })()`);
  const view=async(start=week)=>ok(await api("sopWeek",start));
  const save=async(input)=>ok(await api("sopSave",{requestId:randomUUID(),...input}));
  const selectDay=async(index)=>ui('document.querySelectorAll(".sop-weekdays button")['+index+'].click();true');
  const templatePath=join(output,"合成工作模板.json");
  const template={kind:"supervisor-sop-template",schema:1,tasks:[
    {id:randomUUID(),day:1,enabled:true,title:"合成核对任务",description:"核对本周登记",deliverable:"保留核对记录",
      start:"09:00",end:"10:00",timeLabel:"",link:"work",metrics:[{label:"记录",unit:"份",requiredMin:2,requiredMax:4}]},
    {id:randomUUID(),day:1,enabled:true,title:"合成规划事项",description:"查看规划页面",deliverable:"",
      start:"10:00",end:"10:30",timeLabel:"",link:"plan",metrics:[]},
  ]};
  await fs.writeFile(templatePath,JSON.stringify(template),{flag:"wx"});
  const work=ok(await api("saveWorkItem",{id:randomUUID(),title:"合成工作日志",workDate:today,studentId:null,startedAt:"",
    notes:"归档检查",nextStep:""}));
  ok(await api("setWorkItemStatus",work.id,"done"));
  await show();
  assert.equal(await ui('document.querySelectorAll(".office-nav button").length'),4);
  await click("固定模板",".sop button");await selectDay(1);
  await picker(templatePath);
  await click("导入本机模板",".sop button");
  await wait(()=>ui('document.querySelector(".sop").innerText.includes("合成核对任务")'),"template preview");
  await click("保存模板新版本",".sop button");
  await wait(async()=>(await view()).template.revision===1,"template saved");
  const templateExport=join(output,"合成工作模板导出.json");
  await picker(templateExport,true);
  await click("导出已保存模板",".sop button");
  await wait(async()=>Boolean(await fs.stat(templateExport).catch(()=>undefined)),"template exported");
  assert.deepEqual(JSON.parse(await fs.readFile(templateExport,"utf8")).tasks,template.tasks);
  await profileShot("sop-template.png");
  await click("启用本周任务",".sop button");
  await wait(async()=>(await view()).enabled,"enabled week");
  await click("每日任务",".sop button");await selectDay(1);
  await wait(()=>ui('document.querySelectorAll(".sop-task-list li").length===2'),"two planned tasks");
  await click("登记执行",".sop-task-list li:first-of-type button");
  await fill("个人目标 · 份","3");await fill("实际完成量 · 份","2");
  await fill("执行备注","合成过程记录");await fill("实际成果","合成输出已核对");
  assert.equal(await ui("window.profileSwitchReady(false)"),false);
  await click("保存执行",".sop-edit button");
  await wait(async()=>(await view()).tasks[0].quantities[0].completed===2,"actual quantity saved");
  await click("标记完成",".sop-task-list li:first-of-type button");
  await wait(async()=>(await view()).tasks[0].state==="done","quick completion");
  await click("添加临时任务",".sop button");
  await fill("任务名称","合成临时事项");
  await click("保存执行",".sop-edit button");
  await wait(async()=>(await view()).tasks.length===3,"temporary task");
  await profileShot("sop-daily.png");
  await click("每日工作日志",".sop-task-list li:first-of-type button");
  await wait(()=>ui('!!document.querySelector("#worklog-heading")?.offsetParent'),"work-log navigation");
  await show();
  await click("学习规划",".sop-task-list li:nth-of-type(2) button");
  await wait(()=>ui('document.querySelector(".workspace-navigation [aria-current=page]")?.textContent==="学习规划总览"'),"plan navigation");
  await show();
  await click("下一周",".sop button");
  await wait(()=>ui('document.querySelector(".sop-heading p").innerText.startsWith('+JSON.stringify(next)+')'),"next week");
  assert.equal((await view(next)).enabled,false);
  await click("上一周",".sop button");
  await wait(()=>ui('document.querySelectorAll(".sop-task-list li").length===3'),"historical week retains tasks");
  await click("周工作总结",".sop button");
  await click("生成总结草稿",".sop button");
  await wait(()=>ui('document.querySelector(".sop-edit textarea")?.value.includes("已完成 1 项")'),"factual summary");
  await fill("下周跟进","合成跟进事项");
  await click("保存总结新版本",".sop-edit button");
  await wait(async()=>(await view()).summaries.length===1,"summary saved");
  const before=await view();
  assert(before.summaries[0].facts.sources.some(source=>source.kind==="work"&&source.id===work.id&&source.status==="done"));
  assert.equal(before.summaries[0].text.next,"合成跟进事项");
  await profileShot("sop-summary.png");
  await reopen();
  assert.deepEqual(await view(),before);
  const oldProfile=ok(await api("activationStatus")).location;
  const signinPath=join(output,"synthetic-office-template.xlsx");
  await fs.writeFile(signinPath,await fakeSigninTemplate("weekday",{singlePage:true}),{flag:"wx"});
  await picker(signinPath);
  const officeVersion=ok(await api("registerMonthlySigninTemplate","weekday"));
  await picker(output);
  const office=ok(await api("officeBackup"));
  assert(office.files>0);
  const backup=ok(await api("exportProtection"));
  assert.equal(validateProtection(await fs.readFile(backup.location)).summary.m1Version,17);
  const exportPlan=ok(await api("prepareBusinessExport",{includeSourceText:false}));
  assert.equal(exportPlan.tables.length,47);
  const exported=ok(await api("writeBusinessExport",exportPlan.token));
  const json=JSON.parse(await fs.readFile(join(exported.location,"business-data.json"),"utf8"));
  assert.equal(json.tables.find(row=>row.table==="sop_task_events").rows.length,3);
  assert.equal(json.tables.find(row=>row.table==="sop_week_summaries").rows.length,1);
  await picker(backup.location);
  await main(E+".dialog.showMessageBox=async()=>({response:1});true");
  const restored=ok(await api("restoreProtection"));
  await activateSyntheticRecovery(join(restored.location,"restore.ready"));
  assert.notEqual(ok(await api("activationStatus")).location,oldProfile);
  assert.deepEqual(await view(),before);
  assert.equal(ok(await api("monthlySigninTemplates")).length,0);
  await picker(office.path);
  assert.equal(ok(await api("officeRestore")).templates,1);
  assert.equal(ok(await api("monthlySigninTemplates"))[0].version,officeVersion.version);
  assert.deepEqual(await view(),before);
  return {schema:17,layout:"M1 v17 / Operations v4",templateImportExport:true,weekTasks:before.tasks.length,done:1,
    summarySourceCount:before.summaries[0].facts.sources.length,quantity:2,archiveRestoredSeparately:true,
    independentRestoreAndActivation:true,reopened:true,backupTables:exportPlan.tables.length,
    screenshots:["sop-template.png","sop-daily.png","sop-summary.png"]};
};
