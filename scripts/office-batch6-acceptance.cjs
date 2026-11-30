const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {join}=require('node:path');
const {readFile,writeFile}=require('node:fs/promises');
const {performance}=require('node:perf_hooks');
const {Workbook}=require('exceljs');
const {shanghaiParts,mondayOf,shiftDate}=require('../build/schedule-calendar.js');
const {monthRanges}=require('../build/teaching-office-month.js');
const {validateProtection,ProtectionFiles}=require('../build/offline-protection.js');
const {emptyPlan}=require('../build/study-plan-model.js');

async function fixtures(output){
 const specs={
  progress:{rows:30,cols:15,merges:['A1:O1','G2:J2','B30:O30','A3:A9','A10:A18','A19:A22','A23:A25','A26:A29','M3:M5','N3:N5','O3:O5']},
  parent:{rows:32,cols:9,merges:['A1:I1','A2:I2','A5:B5','A6:B6','A7:B9','A10:B11','A12:B12','A13:B13','A14:B16','A17:B18','A19:B19','A20:B20','A21:B23','A24:B25','A26:B26','A27:B27','A28:B30','A31:B32','C5:I6','C7:I9','C10:I11','C12:I13','C14:I16','C17:I18','C19:I20','C21:I23','C24:I25','C26:I27','C28:I30','C31:I32']},
  weekly:{rows:24,cols:15,merges:['A1:O1','A2:O2','A3:C3','G3:H3','J3:M3','D3:D4','E3:E4','F3:F4','I3:I4','N3:N4','O3:O4']},
 };
 const locations={};
 for(const [kind,spec] of Object.entries(specs)){
  const workbook=new Workbook(),sheet=workbook.addWorksheet(kind==='progress'?'Sheet1':'合成机构模板');
  if(kind==='progress'){workbook.addWorksheet('Sheet2');workbook.addWorksheet('Sheet3');}
  for(let row=1;row<=spec.rows;row++){
   sheet.getRow(row).height=kind==="weekly"&&row>=5?70:24;
   for(let col=1;col<=spec.cols;col++){
    const cell=sheet.getCell(row,col);
    if(kind==="weekly"&&row>=5)cell.alignment={wrapText:true};
    cell.font={name:'Microsoft YaHei',size:10};
    cell.border={bottom:{style:'thin',color:{argb:'FF889388'}}};
    sheet.getColumn(col).width=kind==="progress"?(col===1?16:col===2?30:9):kind==="weekly"?(col===7||col===8||col===14?35:22):(col===6?23:12);
   }
  }
  for(const merge of spec.merges)sheet.mergeCells(merge);
  sheet.pageSetup.paperSize=9;sheet.pageSetup.orientation=kind==='weekly'?'landscape':'portrait';
  if(kind==='progress'){
   const headers={A2:'时间',B2:'学习章节',C2:'每章节用时',D2:'每章节学前正答率',E2:'每章节学后正答率',F2:'健康度',G2:'习惯评价',
    K2:'目标完成',L2:'当日整体进度完成率',M2:'学生签名',N2:'督学师签名',O2:'主管签名',A30:'问题/干预'};
   for(const [cell,text] of Object.entries(headers))sheet.getCell(cell).value=text;
   sheet.getCell('A1').value='合成固定周进度表';
  }
  const file=join(output,'合成版式-'+kind+'.xlsx');await workbook.xlsx.writeFile(file);locations[kind]=file;
 }
 return locations;
}

module.exports=async function accept({main,ui,api,ok,wait,click,profileShot,E,output}){
 assert.equal(await main(E+'.app.getVersion()'),require('../package.json').version);
 assert.equal(ok(await api('studentRecordVersion')),16);
 assert.equal(ok(await api('workspaceInfo')).mode,'synthetic');
 const paths=await fixtures(output),students=[];
 for(let n=1;n<=20;n++){
  students.push(ok(await api('createStudent',{id:randomUUID(),alias:'合成办公学生'+n,grade:'七年级',subjects:'数学、英语',goal:'',notes:''})));
 }
 const first=students[0],today=shanghaiParts(Date.now()).date;
 const monday=mondayOf(today),week={from:monday,to:shiftDate(monday,6)};
 for(const [index,subject] of ['数学','英语','数学'].entries()){
  ok(await api('addQuickLesson',{id:randomUUID(),studentId:first.id,date:today,subject,content:'合成课内事实'+index,
   completion:index===1?'partial':'complete',mastery:'unassessed',tags:['审题需提醒'],problem:'合成观察',intervention:'',
   next:'合成下周计划',source:'other',attendanceId:null,taskId:null,priorTaskId:null,planning:null}));
 }
 const fields={...emptyPlan(),title:'合成执行规划',subjects:['数学'],context:'合成计划依据',goals:'合成阶段目标',
  entries:[{id:randomUUID(),subject:'数学',month:'11月',week:'第5周',kind:'week',content:'合成规划条目',estimated:'30分钟',from:today,to:'',sources:[]}]};
 const planId=ok(await api('createManualPlan',{studentId:first.id,id:randomUUID(),fields}));
 ok(await api('savePlanVersion',{studentId:first.id,planId,requestId:randomUUID(),expectedRevision:0,
  effectiveOn:today,startsOn:today,endsOn:'',state:'active',reason:'合成执行',fields}));
 async function picker(path,canceled=false){
  await main(E+'.dialog.showOpenDialog=async()=>('+JSON.stringify({canceled,filePaths:path?[path]:[]})+');true');
 }
 await picker(output);
 const before=validateProtection(await readFile(ok(await api('exportProtection')).location));
 await click('教学办公','nav button');
 await wait(()=>ui('document.querySelector(".teaching-office h1")?.textContent==="教学办公中心"'));
 await picker(paths.progress);
 const pre=performance.now();
 await click('选择本机模板并预览','.teaching-office button');
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("20 份可生成")'),'20 preview');
 const previewMs=Math.round(performance.now()-pre);
 const select="[data-office-review-student]";
 await ui('(()=>{const el=document.querySelector('+JSON.stringify(select)+');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(el,'+JSON.stringify(first.id)+');el.dispatchEvent(new Event("change",{bubbles:true}));return true;})()');
 await wait(()=>ui('document.querySelector(".office-facts")?.innerText.includes("合成课内事实1")'));
 await ui('(()=>{const el=document.querySelector("[data-office-evaluation]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,"合成逐份人工校对");el.dispatchEvent(new Event("input",{bubbles:true}));return true;})()');
 await profileShot('office-preview.png');
 await picker(null,true);
 await click('确认批量生成','.teaching-office button');
 await wait(async()=>ok(await api('officeHistory')).entries.length===0);
 await picker(output);
 const start=performance.now();
 await click('确认批量生成','.teaching-office button');
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("生成结果")'),'batch generation results');
 const generationMs=Math.round(performance.now()-start);
 let history=ok(await api('officeHistory'));
 assert.equal(history.entries.length,20);assert(history.entries.every(x=>x.integrity==='ok'));
 await profileShot('office-batch-result.png');
 const withFacts=history.entries.find(x=>x.record.sources[0].studentId===first.id);
 assert.equal(withFacts.record.manual[0].evaluation,"合成逐份人工校对");
 const book=new Workbook();await book.xlsx.readFile(withFacts.path);
 assert.equal(book.worksheets[0].getCell('M3').value,null);
 assert.equal(book.worksheets[0].getCell('F3').value,null);
 async function generate(kind,range,extra={}){
  if(kind!=='plan')await picker(paths[kind]);
  const draft=ok(await api('prepareOffice',{kind,source:'live',range,studentIds:kind==='weekly'?null:[first.id],...extra}));
  await picker(output);
  const [file]=ok(await api('generateOffice',{token:draft.token,edits:[]}));
  assert(file.path,file.message);
  return file.path;
 }
 const month=monthRanges('2027-02'), range={from:month[0].from,to:month.at(-1).to};
 const parent=await generate('parent',range);
 const team=await generate('weekly',week);
 const plan=ok(await api('prepareOffice',{kind:'plan',source:'live',range:week,studentIds:[first.id],plans:{[first.id]:{planId,revision:1}}}));
 await picker(output);
 const [unlinked]=ok(await api('generateOffice',{token:plan.token,edits:[]}));
 assert.match(unlinked.message,/绑定了原件/);
 await click('文档归档与备份','.teaching-office button');
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("独立备份文档")'));
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("摘要一致")'));
 await profileShot('office-archive.png');
 await picker(output);
 const backup=ok(await api('officeBackup'));
 assert(backup.files>=46);
 await picker(backup.path);
 assert.equal(ok(await api('officeRestore')).records,22);
 const {fakeSigninTemplate}=require('../test/signin-template-fixture.cjs');
 const {assertLayout}=require('../test/template-diff.cjs');
 const {defaultSigninSlots}=require('../build/signin-calendar.js');
 for(const [kind,period] of [['weekday','2027-02-01'],['saturday','2027-02'],['sunday','2027-02']]){
  const template=await fakeSigninTemplate(kind), source=join(output,'合成签到原件-'+kind+'.xlsx'), destination=join(output,'合成签到填写-'+kind+'.xlsx');
  await writeFile(source,template,{flag:'wx'});
  await picker(source);
  await main(E+'.dialog.showSaveDialog=async()=>('+JSON.stringify({canceled:false,filePath:destination})+');true');
  const input={kind,period,slots:kind==='weekday'?[]:defaultSigninSlots()};
  const {preview,key}=ok(await api('previewSignin',input));
  const changes=[{group:0,studentId:first.id,date:preview.dates[0],include:true}];
  const saved=ok(await api('exportSignin',{input,key,changes,teacher:'合成负责',phones:{[first.id]:'010 12345678'}}));
  assert.equal(saved.names,1);
  const bytes=await readFile(saved.location), checked=new Workbook();await checked.xlsx.load(bytes);
  assert.equal(checked.worksheets[0].getCell('A5').value,first.alias);
  assert.equal(checked.worksheets[0].getCell('B5').value,'010 12345678');
  assert.match(checked.worksheets[0].getCell('A2').text,/负责老师： 合成负责/);
  await assertLayout(template,bytes,preview.groups.map(()=>new Set(['A2',...Array.from({length:26},(_,i)=>['A'+(i+5),'B'+(i+5)]).flat()])));
 }
 await picker(output);
 const afterBytes=await readFile(ok(await api('exportProtection')).location), after=validateProtection(afterBytes);
 assert.deepEqual(after.images,before.images);
 const native=new ProtectionFiles(join(__dirname,'../build/recovery-io.exe'));
 const isolated=join(output,'same-v16-restore');require('node:fs').mkdirSync(isolated);
 const restored=await native.restore(isolated,afterBytes);
 assert((await native.inspect(isolated,restored.profileName,2,16)).bytes.equals(afterBytes));
 const evidence={students:20,previewMs,generationMs,steps:['教学办公','选择本机模板并预览','确认批量生成','选择仓库外目标文件夹'],
  records:22,templates:3,originalSigninVariants:3,businessDataUnchanged:true,firstBackupIndependentlyRestored:true,archivesBackup:backup.path,
  officeSamples:[withFacts.path,parent,team],syntheticTemplates:Object.values(paths)};
 await writeFile(join(output,'office-batch-timing.json'),JSON.stringify(evidence,null,2));
 return evidence;
};
module.exports.fixtures=fixtures;
