const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {readFile}=require("node:fs/promises");
const {join}=require("node:path");
const {validateProtection}=require("../build/offline-protection.js");
const {mondayOf,shanghaiParts,shiftDate}=require("../build/schedule-calendar.js");

module.exports=async function acceptDailyReport({main,ui,api,ok,wait,click,select,profileShot,E,output,activateSyntheticRecovery,reopen}){
 assert.equal(ok(await api("workspaceInfo")).mode,"synthetic");
 assert.equal(ok(await api("studentRecordVersion")),19);
 const now=mondayOf(shanghaiParts(Date.now()).date);
 const friday=shiftDate(now,-3),saturday=shiftDate(now,-2),sunday=shiftDate(now,-1);
 const identity={campus:"合成校区",role:"合成岗位",teacher:"合成老师"};
 const students=[];
 for(const alias of ["合成日报甲","合成日报乙"]){
  students.push(ok(await api("createStudent",{id:randomUUID(),alias,grade:"六年级",subjects:"数学",goal:"",notes:""})));
 }
 const lesson={id:randomUUID(),studentId:students[0].id,date:friday,subject:"数学",content:"合成当日分式学习",completion:"partial",
  mastery:"unassessed",tags:[],problem:"合成分式问题",intervention:"合成步骤提醒",next:"",source:"other",attendanceId:null,taskId:null,priorTaskId:null,planning:null};
 ok(await api("addQuickLesson",lesson));
 const work=ok(await api("saveWorkItem",{id:randomUUID(),title:"合成日报工作日志",workDate:friday,studentId:null,startedAt:"",notes:"",nextStep:""}));
 ok(await api("setWorkItemStatus",work.id,"done"));
 await reopen();
 assert.deepEqual(await ui('[...document.querySelectorAll(".workspace-primary button")].map(b=>b.textContent.trim())'),
  ["督学工作流 SOP","今日到课","每日日报","教学办公","学生档案"]);
 assert.equal(await ui('document.querySelector(".workspace-primary [aria-current=page]").textContent'),"督学工作流 SOP");
 const open=()=>click("每日日报",".workspace-primary button");
 await open();
 await wait(()=>ui('Boolean(document.querySelector(".daily-report .report-basics"))'),"new report ready");

 async function set(selector,value){
  return ui(`(()=>{
   const el=document.querySelector(${JSON.stringify(selector)});
   const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
   Object.getOwnPropertyDescriptor(proto,"value").set.call(el,${JSON.stringify(value)});
   el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));
   return true;
  })()`);
 }
 async function disclosure(name){
  await ui(`(()=>{
   const node=[...document.querySelectorAll(".daily-report summary")].find(el=>el.textContent.trim()===${JSON.stringify(name)});
   if(!node.parentElement.open)node.click();
   return true;
  })()`);
 }
 const tab=name=>click(name,".report-tabs button");
 const press=label=>ui('document.querySelector('+JSON.stringify('[aria-label="'+label+'"]')+').click();true');
 const captureClipboard=()=>main("globalThis.reportClipboard='';"+E+".clipboard.writeText=value=>{globalThis.reportClipboard=value;};true");
 const entry=(date)=>okResult("reportDay",date);
 const okResult=async(name,...args)=>ok(await api(name,...args));
 const preview=()=>ui('document.querySelector(".report-preview pre")?.textContent');
 const date=async value=>{
  await set(".daily-report .schedule-heading input",value);
  await wait(()=>ui('document.querySelector(".daily-report .schedule-heading input").value==='+
    JSON.stringify(value)+'&&Boolean(document.querySelector(".report-preview"))'),"report date "+value);
 };

 await tab("本机设置");
 await set(".report-settings .report-fields label:nth-child(1) input",identity.campus);
 await set(".report-settings .report-fields label:nth-child(2) input",identity.role);
 await set(".report-settings .report-fields label:nth-child(3) input",identity.teacher);
 await click("新增常用事项",".report-settings button");
 await set(".report-library textarea","合成归档核对工作");
 await click("保存本机设置",".report-settings button");
 await wait(async()=> (await entry(friday)).settings.revision===1,"local settings");
 await tab("编辑日报");
 await date(friday);
 await wait(()=>ui('Boolean(document.querySelector(".report-basics select"))'),"weekday editor");
 assert.equal(await ui('document.querySelector(".report-basics select").value'),"weekday");
 await click("加入周内时段预设",".report-editor button");
 assert.equal(await ui('document.querySelectorAll(".report-time-slot").length'),3);
 await click("添加时间段",".report-editor button");
 assert.equal(await ui('document.querySelectorAll(".report-time-slot").length'),4);
 await press("删除时间段 4");
 assert.equal(await ui('document.querySelectorAll(".report-time-slot").length'),3);
 await disclosure("插入事实、句式和常用事项");
 await wait(()=>ui('document.querySelector(".report-references").innerText.includes("合成当日分式学习")'),"facts read");
 await click("选入",'.report-references section[aria-label="当天事实"] li:first-child button');
 await click("选入",'.report-references section[aria-label="当天事实"] li:first-child button');
 assert.equal(await ui('document.querySelectorAll(".report-time-slot textarea").length'),1);
 await click("插入待核对事项",'.report-references section[aria-label="可编辑常用事项"] button');
 assert.equal(await ui('Array.from(document.querySelectorAll(".report-save-actions button")).find(b=>b.textContent==="确认留档").disabled'),true);
 await click("核对并纳入正文",".report-items button");
 assert.match(await preview(),/2\.合成归档核对工作/);
 await press("事项 2上移");
 assert.match(await preview(),/1\.合成归档核对工作/);
 assert.match(await preview(),/2\.合成日报甲.*部分完成/);
 await press("时间段 2上移");
 assert((await preview()).indexOf("⏰13:00-15:00")<(await preview()).indexOf("⏰9:00-12:00"));
 await click("今日到课",".workspace-primary button");
 assert.equal(await ui("window.profileSwitchReady(false)"),false);
 assert.equal((await api("activateRecovery")).code,"busy");
 await open();
 assert.match(await preview(),/2\.合成日报甲/);
 await click("按已核对事项生成总结草稿",".report-reflection button");
 assert.match(await preview(),/今日总结：\n1\..+合成归档核对工作/);
 await profileShot("daily-report-weekday.png");
 await click("编辑最终全文",".report-preview button");
 const raw="合成人工正文 ⏰\n\n1. 保留空行和末尾空格  \n";
 await set(".report-preview textarea",raw);
 await set(".report-reflection label:first-of-type textarea","这段结构化编辑不能覆盖人工正文");
 await click("保存草稿",".report-save-actions button");
 await wait(async()=> (await entry(friday)).history[0]?.state==="draft","draft saved");
 await reopen();
 await open();await date(friday);
 await wait(()=>ui('Boolean(document.querySelector(".report-preview textarea"))'),"saved manual draft recovered");
 assert.equal(await ui('document.querySelector(".report-preview textarea").value'),raw);
 await click("确认留档",".report-save-actions button");
 await wait(async()=> (await entry(friday)).history[0]?.state==="confirmed","confirmed");
 assert.equal((await entry(friday)).history[0].body,raw);
 await captureClipboard();
 await click("复制全文",".report-preview button");
 assert.equal(await main("globalThis.reportClipboard"),raw);
 await click("修订已确认日报",".report-status button");
 const revised="合成修订版\n"+raw+"1.合成日报甲 · 数学 · 合成当日分式学习（部分完成）";
 await set(".report-preview textarea",revised);
 await click("确认留档",".report-save-actions button");
 await wait(async()=> (await entry(friday)).history[0]?.revision===3,"new confirmed revision");
 assert.equal((await entry(friday)).history[1].body,raw);

 await date(saturday);
 await wait(()=>ui('Boolean(document.querySelector(".report-basics select"))'),"weekend editor");
 assert.equal(await ui('document.querySelector(".report-basics select").value'),"branch");
 assert.match(await preview(),/^合成校区 合成岗位  合成老师\n日期：\d+月\d+号  周六\n/);
 assert.match(await preview(),/⏰08:00—10:00\n应出勤：\n实际出勤：/);
 await set('.report-slot-heads input[aria-label="时段 1 应出勤"]',"7");
 await click("填入明日休息",".report-reflection button");
 assert.match(await preview(),/明日计划：\n1\.休息\n今日课消：\n出勤率：\n截止目前课消总计：/);
 await set('.report-editor [aria-label="课消与出勤率"] label:nth-of-type(3) input',"合成校区累计");
 assert.match(await preview(),/截止目前课消总计：合成校区累计$/);
 await click("添加工作事项",".report-time-slot:first-of-type button");
 await set(".report-time-slot:first-of-type textarea","合成通用开场事项");
 await click("保存通用事项为组合",".report-time-slot:first-of-type button");
 await click("保存本机设置",".report-settings button");
 await wait(async()=> (await entry(saturday)).settings.combinations?.length===1,"saved time combo");
 await tab("编辑日报");
 await profileShot("daily-report-weekend-campus.png");
 await select(".report-basics select","weekend");
 assert.doesNotMatch(await preview(),/合成校区累计/);
 assert.match(await preview(),/应出勤人数\n实际出勤人数\n出勤率：/);
 assert.match(await preview(),/今日课消：\n当月总课消:/);
 assert.equal(await ui('document.querySelectorAll(".report-time-slot").length'),4);
 await profileShot("daily-report-weekend-full.png");
 await select(".report-basics select","brief");
 assert.doesNotMatch(await preview(),/出勤|课消|数据汇总/);
 await profileShot("daily-report-weekend-brief.png");
 await click("保存草稿",".report-save-actions button");
 await wait(async()=> (await entry(saturday)).history.length===1,"brief saved");

 await date(sunday);
 await wait(()=>ui('Boolean(document.querySelector(".report-basics select"))'),"Sunday editor");
 await disclosure("插入事实、句式和常用事项");
 await select('.report-references select[multiple]',students[0].id);
 assert.equal(await ui('document.querySelector(".report-references select[multiple] optgroup").label'),"六年级");
 await click("查看所选学生历史参考",".report-references button");
 await wait(()=>ui('document.querySelector(".report-references").innerText.includes("历史参考")&&'+
  'Array.from(document.querySelectorAll(".report-references button")).some(b=>b.textContent==="参考此项")'),"student-specific history");
 assert(await ui('document.querySelector(".report-references").innerText.includes("合成步骤提醒")'));
 await click("参考此项",".report-references button");
 assert.doesNotMatch(await preview(),/合成当日分式学习/);
 await click("核对并纳入正文",".report-items button");
 assert.match(await preview(),/合成当日分式学习/);
 await ui('[...document.querySelectorAll(".report-references select[multiple] option")].forEach(option=>option.selected=true);'+
  'document.querySelector(".report-references select[multiple]").dispatchEvent(new Event("change",{bubbles:true}));true');
 await set('section[aria-label="学生句式及历史参考"] input',"合成分式");
 await click("插入学生句式",".report-references button");
 assert.equal(await ui('[...document.querySelectorAll(".report-items textarea")].filter(row=>row.value.includes("讲解合成分式错题")).length'),2);
 assert.doesNotMatch(await preview(),/讲解合成分式错题/);
 await click("保存草稿",".report-save-actions button");
 await wait(async()=> (await entry(sunday)).history.length===1,"historical reference draft");
 await click("粘贴导入日报",".report-preview button");
 const pasted="  合成导入旧日报\r\n\r\n1.原样正文：⏰\r\n3．合成事项: 保留跳号  \r\n\r\n";
 await ui('(()=>{const data=new DataTransfer();data.setData("text/plain",'+JSON.stringify(pasted)+');'+
  'document.querySelector(".report-preview textarea").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));return true;})()');
 await click("确认留档",".report-save-actions button");
 await wait(async()=> (await entry(sunday)).history[0]?.origin==="pasted","imported confirmation");
 assert.equal((await entry(sunday)).history[0].body,pasted);
 await tab("日报历史");
 await set(".daily-report .report-fields.panel input:first-of-type",friday);
 await wait(()=>ui('document.querySelector(".report-history")?.innerText.includes('+JSON.stringify(friday)+')'),"date filter");
 const rowButton=`[...document.querySelectorAll(".report-history li")].find(li=>li.innerText.includes(${JSON.stringify(friday)})).querySelector("button").click();true`;
 await ui(rowButton);
 await wait(()=>ui('Boolean(document.querySelector(".report-history-body select"))'),"history body");
 await select(".report-history-body select","2");
 assert.equal(await ui('document.querySelector(".report-history-body pre").textContent'),raw);
 await click("复制历史全文",".report-history-body button");
 assert.equal(await main("globalThis.reportClipboard"),raw);
 await profileShot("daily-report-history.png");

 await tab("交接与公司参考");
 await click("粘贴新增参考",".report-reference-archive button");
 await set(".report-reference-archive fieldset input[maxlength='100']","合成交接日报");
 const handover="  合成交接资料\r\n\r\n2、供学生复核的观察内容:合成\r\n5.保留标点：和尾空格  ";
 await ui('(()=>{const data=new DataTransfer();data.setData("text/plain",'+JSON.stringify(handover)+');'+
  'document.querySelector(".report-reference-archive fieldset textarea").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));return true;})()');
 await click("保存参考原文",".report-reference-archive fieldset button");
 await wait(()=>ui('Boolean(document.querySelector(".report-reference-archive .report-history li"))'),"reference archived");
 await click("查看参考原文",".report-reference-archive .report-history li button");
 await wait(()=>ui('Boolean(document.querySelector(".report-reference-archive .report-history-body textarea"))'),"reference loaded");
 const [doc]=await okResult("reportReferenceList",friday,sunday);
 assert.equal((await okResult("reportReferenceRead",doc.id)).body,handover);
 assert.equal((await entry(sunday)).history.length,2,"reference is not a personal report");
 await profileShot("daily-report-handover.png");
 await select(".report-reference-archive .report-history-body select",students[0].id);
 await set(".report-reference-archive .report-history-body textarea[maxlength='800']","合成观察待核对");
 await click("作为学生观察线索",".report-reference-archive .report-history-body button");
 assert.equal(await ui('document.querySelector(".report-settings select").value'),students[0].id);
 await click("保存本机设置",".report-settings button");
 await wait(async()=> (await entry(sunday)).settings.items.some(row=>row.studentId===students[0].id&&row.source?.id===doc.id),"student clue saved");

 await reopen();
 await open();await date(sunday);
 await captureClipboard();
 await tab("日报历史");
 await set(".daily-report .report-fields.panel input[type=date]",sunday);
 await set(".daily-report .report-fields.panel label:nth-of-type(2) input",sunday);
 await wait(()=>ui('Boolean(document.querySelector(".report-history li button"))'),"pasted report after restart");
 await click("查看全文",".report-history li button");
 await wait(()=>ui('Boolean(document.querySelector(".report-history-body pre"))'),"pasted report history after restart");
 assert.equal(await ui('document.querySelector(".report-history-body pre").textContent'),pasted);
 await click("复制历史全文",".report-history-body button");
 assert.equal(await main("globalThis.reportClipboard"),pasted);
 await tab("交接与公司参考");
 await wait(()=>ui('Boolean(document.querySelector(".report-reference-archive .report-history li button"))'),"handover after restart");
 await click("查看参考原文",".report-reference-archive .report-history li button");
 await wait(()=>ui('Boolean(document.querySelector(".report-reference-archive .report-history-body textarea"))'),"handover read after restart");
 await click("复制参考原文",".report-reference-archive .report-history-body button");
 assert.equal(await main("globalThis.reportClipboard"),handover);

 await main(E+".dialog.showOpenDialog=async()=>({canceled:false,filePaths:["+JSON.stringify(output)+"]});true");
 const backup=await okResult("exportProtection");
 const backupPath=backup.location;
 const backupBytes=await readFile(backupPath);
 assert.equal(validateProtection(backupBytes).summary.m1Version,19);
 await main(E+".dialog.showOpenDialog=async()=>({canceled:false,filePaths:["+JSON.stringify(backupPath)+"]});true");
 await main(E+".dialog.showMessageBox=async()=>({response:1});true");
 const restored=await okResult("restoreProtection");
 await activateSyntheticRecovery(join(restored.location,"restore.ready"));
 assert.equal((await entry(friday)).history[0].body,revised);
 assert.equal((await entry(sunday)).history[0].body,pasted);
 assert.equal((await okResult("reportReferenceRead",doc.id)).body,handover);
 const exported=await okResult("prepareBusinessExport",{includeSourceText:false});
 assert.equal(exported.tables.length,50);
 assert.equal(exported.tables.find(item=>item.table==="daily_report_revisions").exportedRows,6);
 assert.equal(exported.tables.find(item=>item.table==="daily_report_references").exportedRows,1);
 return {schema:19,formats:4,versionsPreserved:true,sourceDedup:true,manualBodyPreserved:true,profileSwitchProtection:true,
  separateHandover:true,studentClueLinked:true,workCombinationSaved:true,historyCopySameText:true,originalTextExactAfterRestart:true,clipboard:"synthetic in-process substitute",
  nativeRestoreAndActivation:true,exportTables:50};
};
