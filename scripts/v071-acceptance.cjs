const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {mondayOf,shanghaiParts,shiftDate}=require('../build/schedule-calendar.js');

module.exports=async function acceptFrequentWork({main,ui,api,ok,wait,click,select,profileShot,E,reopen}){
 assert.equal(ok(await api('workspaceInfo')).mode,'synthetic');
 assert.equal(await main(E+'.app.getVersion()'),require('../package.json').version);
 const today=shanghaiParts(Date.now()).date;
 const week=mondayOf(today);
 const dayIndex=Array.from({length:7},(_,i)=>shiftDate(week,i)).indexOf(today);
 const roster=[
  ['合成数学甲','初一','数学'],['合成数学乙','七年级','数学'],['合成英语甲','初中一年级','英语'],
  ['合成低年级','三年级','数学'],['合成其他年级','预备阶段','数学'],['合成暂停甲','六年级','数学'],
  ['合成归档甲','高一','数学'],
 ];
 const students=[];
 for(const [alias,grade,subjects] of roster){
  students.push(ok(await api('createStudent',{id:randomUUID(),alias,grade,subjects,goal:'',notes:''})));
 }
 const [target,,,,,paused,archived]=students;
 for(const [student,status] of [[paused,'paused'],[archived,'archived']]){
  const requestId=randomUUID();
  ok(await api('saveStudentLifecycle',{studentId:student.id,requestId,expectedRevision:0,status,reason:'合成状态调整'}));
  ok(await api('resolveStudentWrite','confirm',requestId));
 }
 const {emptyPlan}=require('../build/study-plan-model.js');
 const fields={...emptyPlan(),title:'合成分式规划',subjects:['数学'],entries:[
  {id:randomUUID(),subject:'数学',month:'',week:'',kind:'week',content:'合成分式预习与练习',estimated:'',
   from:today,to:today,sources:[]},
 ]};
 const planId=ok(await api('createManualPlan',{studentId:target.id,id:randomUUID(),fields}));
 ok(await api('savePlanVersion',{studentId:target.id,planId,requestId:randomUUID(),expectedRevision:0,
  effectiveOn:today,startsOn:week,endsOn:'',state:'active',reason:'合成启用',fields}));
 const lesson={id:randomUUID(),studentId:target.id,date:today,subject:'数学',content:'合成分式章节',
  completion:'partial',mastery:'unassessed',tags:[],problem:'合成符号观察',intervention:'',next:'',
  source:'other',attendanceId:null,taskId:null,priorTaskId:null,planning:null};
 ok(await api('addQuickLesson',lesson));
 const unit={id:randomUUID(),studentId:target.id,requestId:randomUUID(),date:today,expectedRevision:0,
  fields:{kind:'unit',subject:'数学',title:'合成分式单元',state:'learning',basis:'合成进度',planning:null}};
 ok(await api('saveLearningTracking',unit));
 ok(await api('saveLearningTracking',{...unit,id:randomUUID(),requestId:randomUUID(),
  fields:{kind:'check',unitId:unit.id,scope:'合成分式检测',due:shiftDate(today,2),state:'pending',result:null,next:'',reminderId:null}}));
 const saveSop=async input=>ok(await api('sopSave',{requestId:randomUUID(),...input}));
 await saveSop({kind:'template',expectedRevision:0,effectiveWeek:week,sourceSha256:null,tasks:[
  {id:randomUUID(),day:dayIndex,enabled:true,title:'合成签到核对',description:'检查预计到课名单',deliverable:'保留核对记录',
   start:'09:00',end:'10:00',timeLabel:'',link:'signin',metrics:[{label:'核对',unit:'份',requiredMin:1,requiredMax:2}]},
 ]});
 await saveSop({kind:'enable',week});
 const baseline=ok(await api('students'));
 const history=ok(await api('history',target.id));
 await reopen();
 assert.deepEqual(await ui('[...document.querySelectorAll(".workspace-primary button")].map(b=>b.textContent.trim())'),
  ['督学工作流 SOP','今日到课','教学办公','学生档案']);
 assert.equal(await ui('document.querySelector(".workspace-primary [aria-current=page]").textContent'),'督学工作流 SOP');
 assert(await ui('document.querySelector(".workspace-secondary").textContent.includes("精确排课")'));
 await wait(()=>ui('document.querySelector(".sop-task-list")?.innerText.includes("合成签到核对")'),'default SOP tasks');
 await profileShot('v071-home.png');
 await click('添加临时任务','.sop button');
 await ui(`(()=>{
  const input=document.querySelector(".sop-edit input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"合成未保存任务");
  input.dispatchEvent(new Event("input",{bubbles:true}));
  return true;
 })()`);
 await click('今日到课','.workspace-primary button');
 assert(await ui('document.querySelector(".sop").closest("[hidden]")!==null'));
 assert.equal(await ui('window.profileSwitchReady(false)'),false);
 const blocked=await api('activateRecovery');
 assert.equal(blocked.code,'busy');
 await click('督学工作流 SOP','.workspace-primary button');
 assert.equal(await ui('document.querySelector(".sop-edit input").value'),'合成未保存任务');
 await click('生成签到表','.sop-task-actions button');
 assert.equal(await ui('document.querySelector(".office-nav [aria-pressed=true]").textContent'),'生成签到表');
 assert.equal(await ui('document.querySelectorAll(".office-nav button").length'),3);
 assert.equal(await ui('window.profileSwitchReady(false)'),false);
 await click('督学工作流 SOP','.workspace-primary button');
 await click('放弃编辑','.sop-edit button');
 await click('学生档案','.workspace-primary button');
 const groups=()=>ui('[...document.querySelectorAll(".roster-grade-heading")].map(b=>[b.getAttribute("aria-controls"),b.textContent.trim()])');
 assert.deepEqual(await groups(),[['roster-grade-3','三年级1 人'],['roster-grade-7','七年级3 人'],['roster-grade-other','其他年级1 人']]);
 assert(await ui('document.getElementById("roster-grade-other").innerText.includes("预备阶段")'));
 await ui('document.querySelector("[aria-controls=roster-grade-7]").click();true');
 assert(await ui('document.getElementById("roster-grade-7").hidden'));
 await ui('document.querySelector("[aria-controls=roster-grade-7]").click();true');
 assert.equal(await ui('document.getElementById("roster-grade-7").hidden'),false);
 await profileShot('v071-roster.png');
 await select('.student-roster-filter select','paused');
 assert.deepEqual(await groups(),[['roster-grade-6','六年级1 人']]);
 await select('.student-roster-filter select','archived');
 assert.deepEqual(await groups(),[['roster-grade-10','高一1 人']]);
 await select('.student-roster-filter select','all');
 assert.equal((await groups()).length,5);

 await main('globalThis.copiedTeachingSummary="";'+E+'.clipboard.writeText=value=>{globalThis.copiedTeachingSummary=value;};true');
 const setCohort=async(page,selector,gradePos,subjectPos)=>{
  await click(page,'.workspace-secondary button');
  const fields=selector+' .schedule-fields select';
  const index=(position,value)=>ui(`(()=>{
   const select=document.querySelectorAll(${JSON.stringify(fields)})[${position}];
   return Boolean(select&&[...select.options].some(option=>option.value===${JSON.stringify(value)}));
  })()`);
  const set=async(position,value)=>{
   await wait(()=>index(position,value),page+' filter '+value);
   await ui(`(()=>{
    const select=document.querySelectorAll(${JSON.stringify(fields)})[${position}];
    select.value=${JSON.stringify(value)};
    select.dispatchEvent(new Event("change",{bubbles:true}));
    return true;
   })()`);
  };
  await set(gradePos,'7');
  await wait(()=>ui('!document.querySelector('+JSON.stringify(selector)+').innerText.includes("正在读取")'),page+' grade loaded');
  await set(subjectPos,'数学');
  await wait(()=>ui('document.querySelectorAll('+JSON.stringify(selector+' .study-board-rows > li')+').length===2'),page+' math cohort');
  assert.deepEqual((await ui('[...document.querySelectorAll('+JSON.stringify(selector+' .study-board-rows .schedule-form-heading h2')+')].map(row=>row.textContent)')).sort(),
   ['合成数学乙','合成数学甲'].sort());
  await click('复制年级教学任务摘要',selector+' button');
  await wait(()=>ui('document.querySelector('+JSON.stringify(selector)+').innerText.includes("已复制当前年级和学科的摘要")'),page+' local copy');
  const summary=await main('globalThis.copiedTeachingSummary');
  assert(summary.includes('七年级 · 数学'));
  assert(!summary.includes('合成英语甲')&&!summary.includes('合成低年级'));
  return summary;
 };
 const planSummary=await setCohort('学习规划总览','.study-plan-board',1,3);
 assert(planSummary.includes('合成分式预习与练习'));
 await profileShot('v071-plan.png');
 const summary=await setCohort('学习管理总览','.weekly-management',0,1);
 for(const value of ['合成分式章节','部分完成','合成符号观察','合成分式单元','合成分式检测'])assert(summary.includes(value));
 await profileShot('v071-cohort.png');
 assert.deepEqual(ok(await api('students')),baseline);
 assert.deepEqual(ok(await api('history',target.id)),history);
 return {defaultSop:true,draftAndProfileProtection:true,officeSigninLink:true,rosterGrouping:true,cohortFilters:2,
  clipboard:'synthetic in-process substitute',sourceRecordsUnchanged:true};
};
