const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {mondayOf,shanghaiMinute,shiftDate}=require("../build/schedule-calendar.js");

module.exports=async function({main,ui,api,ok,wait,click,select,profileShot,E,reopen}){
 const realNow=Date.now();
 const on=shiftDate(mondayOf(new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(realNow)),5),cutoff=shiftDate(on,-1),fourHours=14400000;
 const time=shanghaiMinute(on,"19:00");
 const fixNow="Date.now=()=>"+time+";true";
 await main(fixNow);
 const result=async(name,...args)=>ok(await api(name,...args));
 assert.equal((await result("workspaceInfo")).mode,"synthetic");
 assert.equal(await result("studentRecordVersion"),21);
 const add=alias=>result("createStudent",{id:randomUUID(),alias,grade:"六年级",subjects:"数学",goal:"",notes:""});
 const card=await add("合成分场甲"),bulkCard=await add("合成分场乙"),payer=await add("合成矛盾课包"),draft=await add("合成草稿课包");
 for(const s of [card,bulkCard,payer,draft]){
  const type=[card.id,bulkCard.id].includes(s.id)?"annual":"package";
  await result("feeSave",{kind:"term",type,studentId:s.id,expectedRevision:0,requestId:randomUUID(),effectiveOn:cutoff,expiresOn:null,note:"合成验收",
   ...(type==="package"?{opening:{date:cutoff,quantityMs:360000000}}:{})});
 }
 const group=async input=>ok((await result("changeGroupedAttendance",[{requestId:randomUUID(),...input}]))[0]);
 const week=mondayOf(on);
 await group({kind:"template",expectedRevision:0,effectiveWeek:week,roster:{tue:[],wed:[],thu:[],fri:[],
  "sat-am":[card.id,bulkCard.id,payer.id],"sat-pm":[card.id,bulkCard.id],"sun-am":[],"sun-pm":[]}});
 await group({kind:"enable",week});
 const groupRow=async(s,slot)=>(await result("groupedAttendance",week)).visits.find(v=>v.studentId===s.id&&v.date===on&&v.slot===slot);
 const setStatus=async(s,slot,status)=>{
  const v=await groupRow(s,slot);
  return group({kind:"visit",studentId:s.id,date:on,slot,expectedRevision:v.revision,status});
 };
 for(const s of [card,bulkCard])await setStatus(s,"am","attended");
 await setStatus(payer,"am","absent");
 const correction=(s,inTime,outTime)=>result("attendanceClock",{kind:"correction",id:randomUUID(),requestId:randomUUID(),studentId:s.id,
  date:on,expectedRevision:0,inAt:shanghaiMinute(on,inTime),outAt:shanghaiMinute(on,outTime),reason:"合成到课"});
 const conflicted=await correction(payer,"08:00","12:00");
 const clean=await correction(draft,"09:00","13:00");
 await reopen();
 await main(fixNow);
 await ui(fixNow);
 await ui("window.confirm=()=>true;true");
 const panel='[aria-label="课包到离校"]';
 const half='[aria-label="半日分组"] button';
 const row=student=>panel+' tr:has(input[aria-label="选中 '+student.alias+'"])';
 const field=panel+" fieldset";
 const button=(scope,label)=>"(Array.from(document.querySelectorAll("+JSON.stringify(scope)+")).find(b=>b.textContent.trim()==="+JSON.stringify(label)+"))";
 const has=(scope,label)=>ui("Boolean("+button(scope,label)+")");
 const enabled=(scope,label)=>ui("Boolean("+button(scope,label)+"&&!"+button(scope,label)+".disabled)");
 const set=(selector,value)=>ui('(()=>{const input=document.querySelector('+JSON.stringify(selector)+');'+
  'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,'+JSON.stringify(value)+');'+
  'input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));return true;})()');
 const scene=()=>ui('document.querySelector("[aria-label=\\"半日分组\\"] [aria-pressed=true]")?.textContent');
 await click("今日到课",".workspace-primary button");
 await set(".group-filter input[type=date]",on);
 await wait(()=>has(half,"下午"),"weekend slots");
 await wait(()=>ui('Boolean(document.querySelector('+JSON.stringify(row(card))+'))'),"confirmed weekend roster");
 const issues=[];
 async function check(name,test){try{await test();}catch(e){issues.push(name+": "+e.message);}}
 await check("P1-01",async()=>{
  await click("下午",half);
  await select(panel+" label:nth-child(3) select","notHere");
  assert(await enabled(row(card)+" button","确认到课"),"morning attendance hid the pending afternoon confirmation");
  await click("确认到课",row(card)+" button");
  await wait(async()=>(await groupRow(card,"pm")).status==="attended","single afternoon");
  await wait(()=>ui('Boolean(document.querySelector('+JSON.stringify(row(bulkCard))+'))'),"pending afternoon row");
  await ui("document.querySelector("+JSON.stringify(row(bulkCard)+" input")+").click();true");
  await click("批量确认非课包到课",panel+" button");
  await wait(async()=>(await groupRow(bulkCard,"pm")).status==="attended","bulk afternoon");
  const counts=await result("groupedAttendanceStats",on,on,card.id);
  assert.deepEqual([counts.students,counts.halfDayVisits],[1,2]);
  assert.equal((await result("feeView",card.id)).entries.length,0);
  assert.equal((await result("feeView",bulkCard.id)).entries.length,0);
  await select(panel+" label:nth-child(3) select","present");
  assert(await ui('Boolean(document.querySelector('+JSON.stringify(row(card))+'))'));
 });
 if(await scene()==="下午")await click("上午",half);
 await check("P1-02",async()=>{
  await wait(()=>ui('Boolean(document.querySelector('+JSON.stringify(row(payer))+'))'),"contested payer row");
  const charge={kind:"charge",requestId:randomUUID(),studentId:payer.id,date:on,
   basis:{id:conflicted.id,kind:"clock",revision:conflicted.revision},quantityMs:fourHours,nonBillableMs:0,reason:""};
  const rejected=await api("feeSave",charge);
  assert.equal(rejected.ok,false,"server accepted charge for contradictory attendance");
  assert.equal(rejected.code,"conflict");
  assert.equal((await result("feeView",payer.id)).remainingMs,360000000);
  assert.equal(await has(row(payer)+" button","核对课消"),false);
  assert(await ui("document.querySelector("+JSON.stringify(row(payer))+").textContent.includes('考勤矛盾')"));
  await setStatus(payer,"am","pending");
  await click("下午",half);await click("上午",half);
  await wait(()=>enabled(row(payer)+" button","核对课消"),"resolved charge available in the same slot");
  await click("核对课消",row(payer)+" button");
  await click("确认入账",field+" button");
  await wait(async()=>(await result("feeView",payer.id)).remainingMs===345600000,"corrected charge");
  await setStatus(payer,"am","leave");
  const day=await result("feeDay",on);
  assert(day.reviews.some(e=>e.basis?.id===conflicted.id),"paid charge was not marked for review");
  assert.equal((await result("feeView",payer.id)).remainingMs,345600000);
 });
 await check("P1-03",async()=>{
  await select(panel+" label:nth-child(3) select", "");
 await wait(()=>enabled(row(draft)+" button","补录"),"draft student eligible");
  async function mustStay(){
   await ui(button(half,"下午")+".click();"+button(half,"下午")+".click();true");
   assert.equal(await scene(),"上午","switch unloaded the editor");
   assert.equal(await enabled(half,"下午"),false);
   assert.equal(await enabled(".group-attendance-head button","课包课时"),false);
  }
  await click("补录",row(draft)+" button");
  await set(field+" input[type=time]","15:00");
  await mustStay();
  assert.equal(await ui("document.querySelector("+JSON.stringify(field+" input[type=time]")+").value"),"15:00");
  await click("取消",field+" button");
  await ui("document.querySelector("+JSON.stringify(row(draft)+" input")+").click();true");
  await click("批量补录统一时间",panel+" button");
  await mustStay();
  await click("取消",field+" button");
  await click("核对课消",row(draft)+" button");
  await mustStay();
  await main('(()=>{const ipc='+E+'.ipcMain;const key="course-hours:fee-save",save=ipc._invokeHandlers.get(key);globalThis.feeAttempts=[];ipc.removeHandler(key);ipc.handle(key,async(e,input)=>{globalThis.feeAttempts.push(input.requestId);const reply=await save(e,input);if(globalThis.feeAttempts.length===1){await new Promise(resolve=>{globalThis.releaseFeeReply=resolve});return {ok:false,code:"unknown",message:"合成未知保存结果"};}return reply;});return true;})()');
  await ui(button(field+" button","确认入账")+".click();"+button(field+" button","确认入账")+".click();true");
  await wait(()=>main("Boolean(globalThis.releaseFeeReply)"),"held commit reply");
  await mustStay();
  await main("globalThis.releaseFeeReply();true");
  await wait(()=>enabled(panel+" button","重试同一请求"),"unknown result safeguard");
  await mustStay();
  await click("重试同一请求",panel+" button");
  await wait(()=>enabled(row(draft)+" button","撤销课消"),"retry readback");
  assert.equal(await main("globalThis.feeAttempts.length===2&&globalThis.feeAttempts[0]===globalThis.feeAttempts[1]"),true);
  assert.equal((await result("feeView",draft.id)).remainingMs,345600000);
  const continuousCounts=await result("groupedAttendanceStats",on,on,draft.id);
  assert.deepEqual([continuousCounts.students,continuousCounts.halfDayVisits,continuousCounts.timedVisits,continuousCounts.onsiteMs],[1,2,1,fourHours]);
  await click("撤销课消",row(draft)+" button");
  await mustStay();
  await click("取消",field+" button");
  await click("下午",half);
  await wait(()=>scene().then(v=>v==="下午"),"switch unblocked");
  assert.equal((await result("feeDay",on)).visits.find(v=>v.id===clean.id).status,"confirmed");
  await result("feeSave",{kind:"term",type:"package",studentId:draft.id,expectedRevision:1,requestId:randomUUID(),
   effectiveOn:on,expiresOn:null,note:"合成新期初",opening:{date:on,quantityMs:345600000}});
  await click("上午",half);
  await wait(()=>enabled(row(draft)+" button","撤销课消"),"existing charge read after new cutoff");
  await click("撤销课消",row(draft)+" button");
  assert(await ui("document.querySelector("+JSON.stringify(field)+").textContent.includes('已计入期初余额的课时不会自动恢复')"));
  await click("取消",field+" button");
 });
 assert.deepEqual(issues,[]);
 await profileShot("attendance-closeout.png");
 return {sceneRegistration:true,chargeControversy:true,pendingRetryIdentity:true};
};
