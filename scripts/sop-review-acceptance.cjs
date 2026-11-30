const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {join}=require("node:path");
const fs=require("node:fs/promises");
const {mondayOf,shanghaiParts,shiftDate}=require("../build/schedule-calendar.js");
const {emptySopDefinition,newSopTask}=require("../build/sop-model.js");

module.exports=async function reviewSop({main,ui,api,ok,wait,click,profileShot,E,output,reopen}) {
  const baseline=process.env.SOP_REVIEW_BASELINE==="1";
  const today=shanghaiParts(Date.now()).date, week=mondayOf(today);
  const preceding=shiftDate(week,-7), next=shiftDate(week,7);
  const view=async (start=week)=>ok(await api("sopWeek",start));
  const source=async ()=>ok(await api("sopDraft",week));
  const save=async (fields)=>ok(await api("sopSave",{requestId:randomUUID(),...fields}));
  const show=async()=>{await click("教学办公","nav button");await click("督学工作流 SOP",".office-nav button");};
  const textOf=label=>ui(`[...document.querySelectorAll(".sop-edit label")].find(label=>label.firstChild?.textContent.trim()===${JSON.stringify(label)})?.querySelector("textarea")?.value`);
  const fill=(label,value)=>ui(`(()=>{
    const t=[...document.querySelectorAll(".sop-edit label")].find(label=>label.firstChild?.textContent.trim()===${JSON.stringify(label)})?.querySelector("textarea");
    if(!t)throw Error("Unable to find field "+${JSON.stringify(label)});
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,${JSON.stringify(value)});
    t.dispatchEvent(new Event("input",{bubbles:true}));return true;
  })()`);
  const exists=(label,scope=".sop button")=>ui(`[...document.querySelectorAll(${JSON.stringify(scope)})].some(button=>button.textContent.trim()===${JSON.stringify(label)})`);
  await show();
  await wait(()=>exists("启用本周任务"),"empty week loaded");
  await ui('window.sopConfirms=[];window.confirm=value=>{window.sopConfirms.push(value);return false};true');
  await click("启用本周任务",".sop button");
  const warning=await ui("window.sopConfirms.length>0");
  if(warning)assert.equal((await view()).enabled,false);
  await ui('window.confirm=value=>{window.sopConfirms.push(value);return true};true');
  if(!(await view()).enabled)await click("启用本周任务",".sop button");
  await wait(async()=>(await view()).enabled,"empty week confirmed");
  await save({kind:"enable",week:preceding});
  const manualID=randomUUID();
  const metric={label:"材料",unit:"份",requiredMin:null,requiredMax:null};
  const spec={...emptySopDefinition(),title:"合成临时事项",metrics:[metric]};
  await save({kind:"task",week,id:manualID,expectedRevision:0,task:{...newSopTask(spec,today),
    state:"active",notes:"合成人工过程",quantities:[{personal:4,completed:2}]}});
  const originalManual=(await view()).tasks.find(task=>task.id===manualID);
  const templatePath=join(output,"合成复核模板.json");
  await fs.writeFile(templatePath,JSON.stringify({kind:"supervisor-sop-template",schema:1,tasks:[
    {...emptySopDefinition(),id:randomUUID(),day:2,enabled:true,title:"合成固定事项"}
  ]}),{flag:"wx"});
  await click("固定模板",".sop button");
  await main(E+".dialog.showOpenDialog=async()=>("+JSON.stringify({canceled:false,filePaths:[templatePath]})+");true");
  await click("导入本机模板",".sop button");
  await wait(()=>exists("保存模板新版本"),"template imported");
  await click("保存模板新版本",".sop button");
  await wait(async()=>(await view()).template.revision===1,"template saved");
  await click("每日任务",".sop button");
  const offer=await exists("补入模板任务");
  if(offer){
    assert.deepEqual((await view()).tasks,[originalManual]);
    await click("补入模板任务",".sop button");
    await wait(async()=>(await view()).tasks.length===2,"template supplement delivered");
    const supplemented=await view();
    assert.equal(supplemented.templateRevision,1);
    assert.deepEqual(supplemented.tasks.find(task=>task.id===manualID),originalManual);
    await save({kind:"supplement",week,templateRevision:1});
    assert.deepEqual(await view(),supplemented);
    assert.equal((await api("sopSave",{kind:"supplement",week:preceding,templateRevision:1,requestId:randomUUID()})).code,"invalid");
    await wait(async()=>!(await exists("补入模板任务")),"supplement action retired");
  }
  assert.deepEqual((await view(preceding)).tasks,[]);
  assert.equal((await view(next)).enabled,false);
  await click("周工作总结",".sop button");
  await click("生成总结草稿",".sop button");
  await wait(()=>textOf("任务完成情况"),"initial summary");
  await fill("下周跟进","合成人工下周安排");
  await click("保存总结新版本",".sop-edit button");
  await wait(async()=>(await view()).summaries.length===1,"first summary preserved");
  const first=(await view()).summaries[0];
  await click("编辑最新总结",".sop button");
  await fill("学生反馈","手写反馈保留");
  await save({kind:"task",week,id:manualID,expectedRevision:originalManual.revision,task:{...originalManual,
    state:"done",quantities:[{personal:4,completed:4}]}});
  ok(await api("saveWorkItem",{id:randomUUID(),title:"合成新增事项",workDate:today,studentId:null,startedAt:"",notes:"",nextStep:""}));
  const student=ok(await api("createStudent",{id:randomUUID(),alias:"合成来源学生",grade:"七年级",subjects:"数学",goal:"",notes:""}));
  async function concern(reportedOn) {
    const requestId=randomUUID();
    ok(await api("createParentConcern",{requestId,studentId:student.id,reportedOn,role:"guardian",category:"academic",concern:"合成诉求记录",nextOn:""}));
    ok(await api("resolveStudentWrite","confirm",requestId));
    return requestId;
  }
  async function follow(concernId,expectedRevision,followedOn,status) {
    const requestId=randomUUID();
    ok(await api("appendParentFollowUp",{requestId,studentId:student.id,concernId,expectedRevision,followedOn,status,
      note:"合成跟进记录",nextOn:""}));
    ok(await api("resolveStudentWrite","confirm",requestId));
    return requestId;
  }
  const historical=await concern(preceding), initial=await concern(week), standalone=await concern(week);
  const oldFollow=await follow(historical,0,preceding,"in_progress");
  const finalFollow=await follow(historical,1,week,"resolved");
  const currentFollow=await follow(initial,0,week,"resolved");
  const reopened=await follow(initial,1,week,"in_progress");
  const current=await source();
  const mergedWork=current.text.workload+"\n合成人工补充";
  const parentIDs=current.facts.sources.filter(item=>item.kind==="parent").map(item=>item.id).sort();
  const expectedIDs=[initial,standalone,finalFollow,currentFollow,reopened].sort();
  const parentComplete=JSON.stringify(parentIDs)===JSON.stringify(expectedIDs);
  assert(!parentIDs.includes(oldFollow));
  await click("更新事实引用",".sop button");
  await wait(()=>ui('!!document.querySelector(".sop-summary-comparison") || document.querySelector(".sop-edit .muted")?.textContent.includes("'+current.facts.sources.length+' 条已有业务记录")'),"updated fact response");
  const compared=await ui('!!document.querySelector(".sop-summary-comparison")');
  assert.equal(await textOf("学生反馈"),"手写反馈保留");
  if(compared){
    assert.equal(await ui('document.querySelector("form.sop-edit button[type=submit]").matches(":disabled")'),true);
    const contents=await ui('document.querySelector(".sop-summary-comparison").innerText');
    assert.match(contents,/已完成 1 项/);
    assert.match(contents,/材料 4 份/);
    assert.match(contents,/工作日志已登记 1 项/);
    await profileShot("sop-summary-comparison.png");
    await click("取消比较",".sop-summary-comparison button");
    assert.equal((await api("sopSave",{kind:"summary",week,expectedRevision:1,sourceDigest:first.sourceDigest,
      text:first.text,requestId:randomUUID()})).code,"conflict");
    await click("更新事实引用",".sop button");
    await wait(()=>ui('!!document.querySelector(".sop-summary-comparison")'),"comparison reopened");
    for(const label of ["采用最新任务完成情况","采用最新工作量","采用最新家长沟通"]){
      await ui(`document.querySelector("[aria-label="+CSS.escape(${JSON.stringify(label)})+"]").click();true`);
    }
    await ui(`(()=>{
      const field=document.querySelector("[aria-label=合并工作量]");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(field,${JSON.stringify(mergedWork)});
      field.dispatchEvent(new Event("input",{bubbles:true}));return true;
    })()`);
    await click("确认所选更新",".sop-summary-comparison button");
  }
  await click("保存总结新版本",".sop-edit button");
  await wait(async()=>(await view()).summaries.length===2,"second summary saved");
  const final=(await view()).summaries;
  assert.deepEqual(final[1],first);
  assert.equal(final[0].text.feedback,"手写反馈保留");
  assert.equal(final[0].text.next,"合成人工下周安排");
  assert.equal(final[0].sourceDigest,current.sourceDigest);
  const staleText=final[0].text.completion===first.text.completion&&final[0].text.workload===first.text.workload;
  const observed={baseline,warning,offer,compared,staleText,parentComplete,parentSources:parentIDs.length,historicalSnapshotRetained:true};
  await fs.writeFile(join(output,"review-outcomes.json"),JSON.stringify(observed,null,2),{flag:"wx"});
  if(baseline){
    assert.deepEqual({warning,offer,compared,staleText,parentComplete},{warning:true,offer:true,compared:true,staleText:false,parentComplete:true},
      "Three original review counterexamples");
  }else{
    assert.deepEqual({warning,offer,compared,staleText,parentComplete},{warning:true,offer:true,compared:true,staleText:false,parentComplete:true});
    assert.equal(final[0].text.completion,current.text.completion);
    assert.equal(final[0].text.workload,mergedWork);
    assert.match(final[0].text.parents,/首次诉求 2 项.*后续跟进 3 条.*涉及 2 项.*已解决 1 项/);
    assert.doesNotMatch(final[0].text.parents,/电话.*次/);
    await reopen();
    assert.deepEqual((await view()).summaries,final);
  }
  return observed;
};
