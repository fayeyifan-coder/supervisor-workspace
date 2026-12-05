const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {join}=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {mondayOf,shiftDate,shanghaiMinute,shanghaiParts}=require("../build/schedule-calendar.js");

module.exports=async function({main,ui,api,ok,wait,click,E,output,reopen}){
 const on=shiftDate(mondayOf(shanghaiParts(Date.now()).date),5),opening=shiftDate(on,-1),now=shanghaiMinute(on,"19:00");
 const fix=async()=>{await main("Date.now=()=>"+now+";true");await ui("Date.now=()=>"+now+";true");};
 const result=async(name,...args)=>ok(await api(name,...args));
 await fix();
 assert.equal((await result("workspaceInfo")).mode,"synthetic");
 const add=(alias,grade)=>result("createStudent",{id:randomUUID(),alias,grade,subjects:"数学",goal:"",notes:""});
 const a=await add("合成补录甲","六年级"),b=await add("合成补录乙","初一"),c=await add("合成补录丙","初一");
 await result("feeSave",{kind:"term",requestId:randomUUID(),studentId:a.id,expectedRevision:0,type:"package",
  effectiveOn:opening,expiresOn:null,note:"合成余额",opening:{date:opening,quantityMs:100*3600000}});
 await result("feeSave",{kind:"term",requestId:randomUUID(),studentId:b.id,expectedRevision:0,type:"annual",
  effectiveOn:opening,expiresOn:null,note:"合成期限卡"});
 const group=async input=>ok((await result("changeGroupedAttendance",[{requestId:randomUUID(),...input}]))[0]);
 await group({kind:"template",expectedRevision:0,effectiveWeek:mondayOf(on),
  roster:{tue:[],wed:[],thu:[],fri:[],"sat-am":[a.id],"sat-pm":[a.id,b.id],"sun-am":[],"sun-pm":[]}});
 await group({kind:"enable",week:mondayOf(on)});
 await reopen();await fix();
 const panel=".attendance-backfill", tabs=".group-attendance-head button", slots='[aria-label="半日分组"] button', W=E+".BrowserWindow.getAllWindows()[0]";
 const button=label=>"Array.from(document.querySelectorAll("+JSON.stringify(panel+" button")+")).find(x=>x.textContent.trim()==="+JSON.stringify(label)+")";
 const inputs=(alias,label)=>panel+' [aria-label="'+alias+" "+label+'"]';
 const set=(selector,value)=>ui(`(()=>{const x=document.querySelector(${JSON.stringify(selector)});
  Object.getOwnPropertyDescriptor(x instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(x,${JSON.stringify(value)});
  x.dispatchEvent(new Event("input",{bubbles:true}));x.dispatchEvent(new Event("change",{bubbles:true}));return true;})()`);
 const found=(selector)=>ui("Boolean(document.querySelector("+JSON.stringify(selector)+"))");
 const checkedButtons=alias=>ui("for(const x of document.querySelectorAll("+JSON.stringify(inputs(alias,"确认原文及时间"))+")){if(!x.checked)x.click();}true");
 const history=()=>result("feeDay",on);
 const isReady=label=>ui("Boolean("+button(label)+"&&!"+button(label)+".disabled)");
 const open=async()=>{
  await click("今日到课",".workspace-primary button");
  await set('.group-filter input[type=date]',on);
  await click("集中补录",tabs);
  await click("全天",slots);
  await wait(()=>found(inputs(a.alias,"到校")),"expected sheet rows");
 };
 await open();
 const sheet=[
  ["姓名","到校","离校","在校时长","学习时长","不计费时长","学习内容"],
  [a.alias,"08:20","10:00","","","10分钟",""],
  [a.alias,"","16:40","2小时","80分钟","","合成说明：比例应用题"],
  [b.alias,"15:20","17:00","","","",""],
  [c.alias,"","18:00","","","",""],
 ].map(x=>x.join("\t")).join("\n");
 await ui("document.querySelector('.backfill-paste').open=true;true");
 await set(panel+' textarea[aria-label="粘贴原文"]',sheet);
 await click("解析并预览",panel+" button");
 await wait(()=>ui("document.querySelector('.attendance-backfill').textContent.includes('推算 14:40')"),"visible inference");
 const repeatRows=await ui("document.querySelectorAll('.attendance-backfill tbody tr').length");
 await set(panel+' textarea[aria-label="粘贴原文"]',sheet);await click("解析并预览",panel+" button");
 assert.equal(await ui("document.querySelectorAll('.attendance-backfill tbody tr').length"),repeatRows);
 for(const s of [a,b,c])await checkedButtons(s.alias);
 assert.equal(await isReady("保存有效考勤"),true);
 await main(`(()=>{const ipc=${E}.ipcMain,key="course-hours:clock",original=ipc._invokeHandlers.get(key);globalThis.swBackfillAttempts=[];
  ipc.removeHandler(key);ipc.handle(key,async(e,input)=>{swBackfillAttempts.push(input.requestId);
  if(input.studentId===${JSON.stringify(b.id)}&&!globalThis.swRejectedOnce){globalThis.swRejectedOnce=true;return {ok:false,code:"conflict",message:"合成并发冲突"};}
  const reply=await original(e,input);
  if(input.studentId===${JSON.stringify(b.id)}&&!globalThis.swUnknownOnce){globalThis.swUnknownOnce=true;return {ok:false,code:"unknown",message:"合成回执未知"};}
  return reply;});return true;})()`);
 await click("保存有效考勤",panel+" button");
 await wait(async()=>(await history()).visits.length===2,"first two rows committed");
 await wait(()=>ui("document.querySelector('.attendance-backfill').textContent.includes('合成并发冲突')"),"partial failure remains visible");
 await wait(()=>isReady("保存有效考勤"),"remaining valid row available");
 await click("保存有效考勤",panel+" button");
 await wait(async()=>(await history()).visits.length===3,"independent retry completed");
  await wait(()=>isReady("重试原请求"),"unknown result preserved");
  await click("重试原请求",panel+" button");
  await wait(()=>isReady("重试原请求").then(v=>!v),"unknown result reconciled");
  assert(await main("swBackfillAttempts.at(-1)===swBackfillAttempts.at(-2)"));
  assert.equal((await history()).visits.length,3);
 const visit=(await history()).visits.find(v=>v.studentId===a.id&&v.inAt===shanghaiMinute(on,"14:40"));
 assert.equal(visit.outAt,shanghaiMinute(on,"16:40"));
 assert.equal(visit.studySeconds,4800);
 assert.equal((await result("feeView",a.id)).remainingMs,100*3600000);
 assert.equal((await result("feeView",b.id)).entries.length,0);
 await ui(`(()=>{const x=Array.from(document.querySelectorAll(${JSON.stringify(inputs(a.alias,"学科"))})).at(-1);x.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(x,"数学");x.dispatchEvent(new Event("input",{bubbles:true}));return true;})()`);
 await wait(()=>isReady("确认登记学习内容"),"learning confirmation ready");
 await main(W+".webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});"+W+".webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'});true");
 await wait(()=>ui("document.activeElement?.getAttribute('aria-label')==="+JSON.stringify(a.alias+" 学习内容及督学事项")),"native Tab moves to the next field");
 await click("确认登记学习内容",panel+" button");
 await wait(async()=>(await result("reportFacts",on)).candidates.some(x=>x.ref.kind==="learning"&&x.text.includes("比例应用题")),"saved report candidate");
 const screenshot=async(w,h,name)=>{
  await main(W+".setSize("+w+","+h+");true");
  await ui("document.querySelector('.backfill-scroll').scrollLeft=0;window.scrollTo(0,0);true");
  await delay(140);
  await main(W+'.capturePage().then(i=>process.mainModule.require("node:fs").writeFileSync('+JSON.stringify(join(output,name))+',i.toPNG())).then(()=>true)');
 };
 await screenshot(1440,980,"attendance-backfill.png");
 await screenshot(1100,960,"attendance-backfill-standard.png");
 await screenshot(640,900,"attendance-backfill-narrow.png");
 await click("清空未保存草稿",panel+" button");
 await reopen();await fix();
 assert.equal((await history()).visits.length,3);
 assert.equal((await result("reportFacts",on)).candidates.filter(x=>x.ref.kind==="learning"&&x.text.includes("比例应用题")).length,1);
 assert.deepEqual((await history()).visits.find(v=>v.id===visit.id).backfill,visit.backfill);
 return {pasteDeduplicated:true,halfDayVisits:true,batchPartialFailure:true,unknownUsesOriginalRequest:true,chargeBalanceUnchanged:true,
  nativeTab:true,learningReportSource:true,restartDataEqual:true};
};
