const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {join}=require("node:path");
const {readFile,readdir,writeFile}=require("node:fs/promises");
const {fakeSigninTemplate}=require("../test/signin-template-fixture.cjs");
const {defaultSigninSlots}=require("../build/signin-calendar.js");
const {singleSigninPage}=require("../build/monthly-signin-output.js");
const {validateProtection}=require("../build/offline-protection.js");

module.exports=async function acceptMonthlySignin({main,ui,api,ok,wait,click,profileShot,E,output}){
 const kinds=["weekday","saturday","sunday"], labels=["工作日周签到表","周六月签到表","周日月签到表"];
 const month="2027-01", teacher="合成负责", students=[], templates={};
 const pick=path=>main(E+".dialog.showOpenDialog=async()=>("+JSON.stringify({canceled:false,filePaths:[path]})+");true");
 const sendValue=(selector,value)=>ui("(()=>{const e=document.querySelector("+JSON.stringify(selector)+");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,"+JSON.stringify(value)+");e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
 const slot=(day,start,end)=>({id:randomUUID(),day,start,end});
 for(let i=0;i<20;i++){
  const student=ok(await api("createStudent",{id:randomUUID(),alias:"合成"+String(i+1).padStart(2,"0"),grade:"七年级",subjects:"数学",goal:"",notes:""}));
  students.push(student);
  const rule=(kind,slots)=>api("changeCycleSchedule",{action:"rule",id:randomUUID(),requestId:randomUUID(),studentId:student.id,expectedRevision:0,
   definition:{kind,startsOn:month+"-01",endsOn:null,paused:false,slots}});
  const {start,end}=defaultSigninSlots()[Math.floor(i/5)], weekend=[slot(6,start,end),slot(0,start,end)];
  if(i===0)weekend.push(slot(6,"10:00","12:00"),slot(6,"14:00","16:00"));
  ok(await rule(i===0?"long_term":"fixed",weekend));
  ok(await rule(i%2?"flex":"fixed",[slot(2,i%2?"16:00":"09:00",i%2?"18:00":"10:00")]));
 }
 async function backup(){
  await pick(output);return validateProtection(await readFile(ok(await api("exportProtection")).location)).images;
 }
 const before=await backup();
 await click("教学办公","nav button");
 await click("生成签到表",".office-nav button");
 await click("生成签到表",".teaching-office .signin-panel button");
 await wait(()=>ui('Boolean(document.querySelector(".teaching-office .signin-panel input[type=month]"))'));
 await sendValue(".teaching-office .signin-panel input[type=month]",month);
 await sendValue("[data-signin-teacher]",teacher);
 for(const [i,kind] of kinds.entries()){
  const path=join(output,"合成登记模板-"+kind+".xlsx");
  const source=await fakeSigninTemplate(kind,{singlePage:true});
  await writeFile(path,source,{flag:"wx"});
  templates[kind]={path,source};
  await pick(path);
  await click("登记"+labels[i],".teaching-office .signin-panel button");
  await wait(()=>ui('document.querySelector(".teaching-office .signin-panel").innerText.includes("原件已登记")'));
 }
 const versions=Object.fromEntries(ok(await api("monthlySigninTemplates")).map(entry=>[entry.kind,entry.version]));
 assert.equal(Object.keys(versions).length,3);
 await click("预览月度预计名单",".teaching-office .signin-panel button");
 await wait(()=>ui('document.querySelector(".teaching-office .signin-panel").innerText.includes("生成所选 8 张打印件")'));
 await profileShot("monthly-signin-preview.png");
 const blocks=ok(await api("previewMonthlySignin",{month}));
 assert.deepEqual(blocks[4].preview.groups.map(group=>group.members.length),[10,11]);
 assert.equal(blocks[1].preview.groups[0].members.length,20);
 await pick(output);
 await click("生成所选 8 张打印件",".teaching-office .signin-panel button");
 await wait(()=>ui('document.querySelector(".teaching-office .signin-panel").innerText.includes("已生成 8 张单页打印件")'),"eight sheet files");
 const [folder]=(await readdir(output)).filter(name=>name.startsWith(month+"-签到表-"));
 const print=join(output,folder,"打印件"), files=await readdir(print);
 assert.equal(files.length,8);
 const perKind=keyword=>files.filter(name=>name.includes(keyword)).length;
 assert.deepEqual(["周内","周六","周日"].map(perKind),[4,2,2]);
 for(const file of files)assert(singleSigninPage(await readFile(join(print,file))));
 await profileShot("monthly-signin-output.png");
 const extraInput={month,supplements:kinds};
 const extra=ok(await api("previewMonthlySignin",extraInput)).filter(block=>block.extra);
 await pick(output);
 const extraResult=ok(await api("exportMonthlySignin",{input:extraInput,teacher,phones:{},versions,
  blocks:extra.map(block=>({id:block.id,key:block.key,changes:[]}))}));
 assert.equal(extraResult.pages,5);
 assert.equal((await readdir(extraResult.printFolder)).length,5);
 await pick(output);
 const saturday=blocks.find(block=>block.kind==="saturday");
 const single=ok(await api("exportMonthlySignin",{input:{month},teacher,phones:{},versions,
  blocks:[{id:saturday.id,key:saturday.key,changes:[],sheets:[saturday.sheets[1]]}]}));
 assert.equal(single.pages,1);
 assert.match((await readdir(single.printFolder))[0],/下午\.pdf$/u);
 const history=ok(await api("officeHistory")).entries;
 assert.equal(history.length,10);
 assert(history.every(item=>item.record.signinPrintSheets?.length&&(Object.values(versions).includes(item.record.templateVersion))));
 await pick(output);
 const archive=ok(await api("officeBackup"));
 await pick(archive.path);
 const restored=ok(await api("officeRestore"));
 assert.deepEqual(restored,{records:10,templates:3,excludedPending:0});
 for(const {path,source} of Object.values(templates))assert.deepEqual(await readFile(path),source);
 assert.deepEqual(await backup(),before);
 return {students:20,defaultPages:8,byType:[4,2,2],extraPages:5,individualPage:1,outputsVerified:true,backedUpTemplates:3,sourceDatabaseUnchanged:true};
};
