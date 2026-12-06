const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {join}=require("node:path");
const {mondayOf,shiftDate,shanghaiMinute,shanghaiParts}=require("../build/schedule-calendar.js");

module.exports=async({main,ui,api,ok,wait,click,choose,E,output,reopen})=>{
  const week=mondayOf(shanghaiParts(Date.now()).date),next=shiftDate(week,7);
  const date=shiftDate(next,1);
  const setClock=async(now=shanghaiMinute(week,"09:00"))=>{
    await main("Date.now=()=>"+now+";true");await ui("Date.now=()=>"+now+";window.confirm=()=>true;true");
  };
  const result=async(name,...args)=>ok(await api(name,...args));
  const create=alias=>result("createStudent",{id:randomUUID(),alias,grade:"七年级",subjects:"数学",goal:"",notes:""});
  const fill=(selector,value)=>ui(`(()=>{const x=document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(x,${JSON.stringify(value)});
    x.dispatchEvent(new Event("input",{bubbles:true}));return true;})()`);
  const setDate=(selector,date)=>ui(`(()=>{const x=document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,${JSON.stringify(date)});
    x.dispatchEvent(new Event('input',{bubbles:true}));x.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  const shot=async(name,selector)=>{
    const window=E+".BrowserWindow.getAllWindows()[0]";
    await main(window+".setSize(1440,980);true");
    await ui("document.querySelector("+JSON.stringify(selector)+").scrollIntoView({block:'start'});window.scrollBy(0,-120);true");
    await main(window+'.capturePage().then(i=>process.mainModule.require("node:fs").writeFileSync('+
      JSON.stringify(join(output,name))+',i.toPNG())).then(()=>true)');
  };
  await setClock();
  assert.equal((await result("workspaceInfo")).mode,"synthetic");
  const a=await create("合成排课甲"),b=await create("合成排课乙");
  const setup=await result("changeGroupedAttendance",[{kind:"template",requestId:randomUUID(),expectedRevision:0,effectiveWeek:week,
    roster:{tue:[a.id],wed:[],thu:[],fri:[],"sat-am":[],"sat-pm":[],"sun-am":[],"sun-pm":[]}}]);
  ok(setup[0]);
  await reopen();
  await setClock();
  await click("今日到课",".workspace-primary button");
  await click("统一排课",".group-attendance-head button");
  const panel=".unified-planning";
  await click("下一周",".group-filter button");
  const field=panel+' textarea[aria-label="'+b.alias+' 周二"]';
  await wait(()=>ui("Boolean(document.querySelector("+JSON.stringify(field)+"))"),"weekly grid");
  await fill(field,"09:00–10:00、10:30–11:30");
  await click("保存预计排课",panel+" button");
  await wait(async()=>(await result("planningWeek",next)).plans.filter(row=>row.studentId===b.id&&row.status==="planned").length===2,"two exact sessions");
  await wait(()=>ui("document.querySelector('.unified-planning [role=status]')?.textContent.includes('已保存')"),"planning confirmation");
  await shot("weekly-planning.png",panel);
  await click("到课登记",".group-attendance-head button");
  await setDate(".group-filter input[type=date]",date);
  await wait(()=>ui("Array.from(document.querySelectorAll('.course-table tbody th')).some(x=>x.textContent.includes('合成排课甲')&&x.textContent.includes('预计'))"),"ungenerated fixed roster on Today");
  await wait(()=>ui("Array.from(document.querySelectorAll('.course-table tbody th')).some(x=>x.textContent.includes('合成排课乙')&&x.textContent.includes('预计'))"),"precise-only student on Today");
  await click("学生档案",".workspace-primary button");
  await choose(b.alias);
  await click("移出我的跟进名单");
  const handover='[aria-label="跟进状态"]';
  await click("预览交接影响",handover+" button");
  await wait(()=>ui("document.querySelector('.planning-handover-list')?.textContent.includes('未来精确安排 2')"),"handover preview");
  await shot("student-handover.png",".planning-handover-list");
  const choices=handover+' input[type="checkbox"]';
  await ui("document.querySelector("+JSON.stringify(choices)+").click();true");
  await ui(`(()=>{const x=document.querySelector('${handover} select');x.value='transfer';x.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await ui(`(()=>{const x=document.querySelector('${handover} textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(x,'合成交接');x.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
  await main(`(()=>{const ipc=${E}.ipcMain,key="planning:change",action=ipc._invokeHandlers.get(key);
    globalThis.handoverRequests=[];ipc.removeHandler(key);
    ipc.handle(key,async(event,input)=>{
      if(input.kind==="cancel")handoverRequests.push(input.requestId);
      const reply=await action(event,input);
      return input.kind==="cancel"&&handoverRequests.length===1&&reply.ok?
        {ok:false,code:"unknown",message:"合成交接回执待核对"}:reply;
    });return true;})()`);
  await click("保存跟进状态",handover+" button");
  await wait(()=>ui("document.querySelector('.student-records:not([hidden])')!==null&&document.body.textContent.includes('合成交接回执待核对')"),"handover unknown receipt");
  assert.equal((await result("studentLifecycle",b.id)).status,"active");
  await click("重试原交接请求",handover+" button");
  await wait(async()=>(await result("studentLifecycle",b.id)).status==="archived","selected handover completed");
  assert(await main("handoverRequests.length===2&&handoverRequests[0]===handoverRequests[1]"));
  const rows=(await result("planningWeek",next)).plans.filter(row=>row.studentId===b.id);
  assert.equal(rows.filter(row=>row.status==="cancelled").length,1);
  assert.equal(rows.filter(row=>row.status==="planned").length,1);
  assert.equal(shanghaiParts(rows[0].startAt).date,date);
  await reopen();
  await setClock();
  assert.equal((await result("studentLifecycle",b.id)).status,"archived");
  assert.equal((await result("planningWeek",next)).plans.filter(row=>row.studentId===b.id).length,2);
  const saturday=shiftDate(next,5);
  const c=await create("合成周末乙"),d=await create("合成周末丙");
  ok((await result("changeGroupedAttendance",[{kind:"template",requestId:randomUUID(),expectedRevision:1,effectiveWeek:next,
    roster:{tue:[a.id],wed:[],thu:[],fri:[],"sat-am":[a.id],"sat-pm":[],"sun-am":[],"sun-pm":[]}}]))[0]);
  for(const student of [c,d])await result("planningChange",{kind:"save",input:{id:randomUUID(),studentId:student.id,requestId:randomUUID(),
    expectedRevision:0,startAt:shanghaiMinute(saturday,"09:00"),endAt:shanghaiMinute(saturday,"11:00"),kind:"regular"}});
  await reopen();
  await setClock(shanghaiMinute(saturday,"19:00"));
  const names=[a,c,d].map(student=>student.alias);
  const allNames=(selector)=>ui("("+JSON.stringify(names)+").every(name=>Array.from(document.querySelectorAll("+
    JSON.stringify(selector)+")).some(x=>x.textContent.includes(name)))");
  await click("今日到课",".workspace-primary button");
  await setDate(".group-filter input[type=date]",saturday);
  await click("统一排课",".group-attendance-head button");
  await wait(()=>ui("document.querySelector('.planning-table tfoot td:nth-child(6)')?.textContent.includes('上午 3')"),"weekly Saturday expectation");
  await click("到课登记",".group-attendance-head button");
  await wait(()=>allNames(".group-work p"),"all three expected in Today roster");
  await click("集中补录",".group-attendance-head button");
  await wait(()=>allNames(".attendance-backfill tbody tr[data-backfill-row] th"),"all three expected in backfill");
  assert.equal(await ui("document.querySelectorAll('.attendance-backfill tbody tr[data-backfill-row]').length"),3);
  const before=(await result("reportFacts",saturday)).statistics;
  assert.equal(before.values.am.expected,"3");
  assert.equal(before.values.am.actual,"");
  for(const student of [a,c,d]){
    await result("attendanceClock",{kind:"correction",id:randomUUID(),studentId:student.id,date:saturday,requestId:randomUUID(),expectedRevision:0,
      inAt:shanghaiMinute(saturday,"09:00"),outAt:shanghaiMinute(saturday,"11:00"),reason:"合成真实时段登记"});
    assert.equal((await result("feeView",student.id)).entries.length,0);
  }
  assert.deepEqual((await result("reportFacts",saturday)).statistics.values.day,{expected:"3",actual:"3",rate:"100%"});
  await click("每日日报",".workspace-primary button");
  await setDate(".daily-report header input[type=date]",saturday);
  await wait(()=>ui("document.querySelector('.daily-report .report-basics select')?.value==='branch'"),"default campus weekend template");
  const reading="Array.from(document.querySelectorAll('.daily-report button')).find(x=>x.textContent.trim()==='刷新当天事实')";
  const visible="document.querySelector('.report-stat-grid')?.textContent.includes('应到 3 · 实到 3 · 100%')";
  await wait(()=>ui("Boolean("+visible+"||("+reading+"&&!"+reading+".disabled))"),"report facts ready to review");
  if(!await ui(visible))await click("刷新当天事实",".daily-report button");
  await wait(()=>ui(visible),"report attendance preview");
  await ui("document.querySelector('.report-stat-grid').closest('details').open=true;true");
  await shot("weekend-report.png",".report-stat-grid");
  return {twoSessions:true,todayExpected:true,handoverPreview:true,selectiveCancellation:true,restart:true,
    handoverUnknownKeepsRequest:true,sharedWeekendRoster:true,weekendExpected:3,weekendActual:3,weekendRate:"100%",automaticCharges:0};
};
