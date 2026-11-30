const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {join,basename}=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {fixtures}=require('./office-batch6-acceptance.cjs');
const {shanghaiParts,mondayOf,shiftDate}=require('../build/schedule-calendar.js');
const sha=b=>createHash('sha256').update(b).digest('hex');

module.exports=async function accept({main,ui,api,ok,wait,click,profileShot,E,output}){
 assert.equal(await main(E+'.app.getVersion()'),require('../package.json').version);
 assert.equal(ok(await api('workspaceInfo')).mode,'synthetic');
 assert.equal(ok(await api('studentRecordVersion')),16);
 const paths=await fixtures(output),students=[];
 for(const label of ['合成复核甲','合成复核乙']){
  students.push(ok(await api('createStudent',{id:randomUUID(),alias:label,grade:'七年级',subjects:'数学',goal:'',notes:''})));
 }
 const monday=mondayOf(shanghaiParts(Date.now()).date),range={from:monday,to:shiftDate(monday,6)};
 const initial=await fs.mkdir(join(output,'合成输出'));
 const dest=join(output,'合成输出');
 const pick=async path=>main(E+'.dialog.showOpenDialog=async()=>('+JSON.stringify({canceled:false,filePaths:[path]})+');true');
 await main('(()=>{const p=process.mainModule.require("node:fs/promises"), real=p.link;globalThis.breakOfficeOutput=false;const root='+JSON.stringify(dest+'\\sw-teaching-')+';p.link=async(a,b)=>{if(globalThis.breakOfficeOutput&&b.startsWith(root)&&!b.includes(".pending-")){globalThis.breakOfficeOutput=false;const e=Error("synthetic external output failure");e.code="EACCES";throw e;}return real(a,b);};return true;})()');
 const edit=(id,evaluation)=>({id,evaluation,issues:'',next:'',metrics:[]});
 async function evaluate(value){
  await ui('(()=>{const el=document.querySelector("[data-office-evaluation]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("input",{bubbles:true}));return true;})()');
  assert.equal(await ui('document.querySelector("[data-office-evaluation]").value'),value);
 }

 await click('教学办公','nav button');
 await pick(paths.progress);
 await click('选择本机模板并预览','.teaching-office button');
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("2 份可生成")'));
 await evaluate('合成旧评价');
 await main('globalThis.breakOfficeOutput=true;true');await pick(dest);
 await click('确认批量生成','.teaching-office button');
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("已确认归档，外部输出待重试")'));
 assert(await ui('document.querySelector("[data-office-evaluation]").matches(":disabled")'));
 await profileShot('office-locked-output-pending.png');
 let archive=ok(await api('officeHistory'));
 assert.equal(archive.entries.length,2);
 const older=archive.entries.find(r=>r.record.manual[0]?.evaluation==='合成旧评价');
 assert(older);
 const bytes=await fs.readFile(older.path);
 await click('重试待输出文档','.teaching-office button');
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("已确认归档并输出")'));
 assert.equal(ok(await api('officeHistory')).entries.length,2);
 await click('修改并创建新版本','.teaching-office button');
 assert(!await ui('document.querySelector("[data-office-evaluation]").matches(":disabled")'));
 await evaluate('合成新评价');
 await click('确认生成新版本','.teaching-office button');
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("已确认归档并输出")'));
 archive=ok(await api('officeHistory'));
 assert.equal(archive.entries.length,3);
 const newer=archive.entries.find(r=>r.record.previousId===older.record.id);
 assert.equal(newer.record.manual[0].evaluation,'合成新评价');
 assert.deepEqual(await fs.readFile(older.path),bytes);
 await profileShot('office-explicit-new-version.png');

 await pick(paths.weekly);
 const draft=ok(await api('prepareOffice',{kind:'weekly',source:'live',range,studentIds:students.map(s=>s.id)}));
 await pick(dest);
 await main('globalThis.breakOfficeOutput=true;true');
 const req={token:draft.token,edits:[edit(students[1].id,'合成汇总旧评价')]};
 const [group]=ok(await api('generateOffice',req));
 assert(group.archiveId&&!group.path);
 const changed={...req,edits:[edit(students[1].id,'合成汇总新评价')]};
 const refused=await api('generateOffice',changed);
 assert.equal(refused.code,'conflict');
 assert.equal(ok(await api('generateOffice',req))[0].archiveId,group.archiveId);
 const amended={...changed,newVersions:{[draft.items[0].id]:group.archiveId}};
 const next=ok(await api('generateOffice',amended))[0];
 assert(next.path&&next.archiveId!==group.archiveId);
 assert.equal(ok(await api('generateOffice',amended))[0].archiveId,next.archiveId);
 assert.equal(ok(await api('officeHistory')).entries.length,5);

 await fs.mkdir(join(archive.location,'.pending-closeout'));
 await pick(output);
 const backup=ok(await api('officeBackup'));
 assert.equal(backup.excludedPending,1);
 const manifest=await fs.readFile(join(backup.path,'office-backup.json'));
 const marker=join(backup.path,'office-backup.complete');
 assert.equal(sha(manifest),backup.sha256);
 assert.equal(await fs.readFile(marker,'utf8'),'sw-office-documents-v1\n'+backup.sha256+'\n');
 await fs.rename(marker,marker+'.interrupted');
 await pick(backup.path);
 assert.match((await api('officeRestore')).message,/完成标记/);
 await fs.rename(marker+'.interrupted',marker);
 const restored=ok(await api('officeRestore'));
 assert.deepEqual(restored,{records:5,templates:2,excludedPending:1});

 await main('(()=>{globalThis.officeOpened=[];'+E+'.shell.openPath=async p=>{globalThis.officeOpened.push(p);return "";};return true;})()');
 await click('文档归档与备份','.teaching-office button');
 await wait(()=>ui('document.querySelector(".teaching-office").innerText.includes("打开归档文件")'));
 await profileShot('office-archive-open.png');
 assert.equal(ok(await api('officeOpenArchive',newer.record.id)),null);
 await fs.appendFile(newer.path,'synthetic changed byte');
 assert.match((await api('officeOpenArchive',newer.record.id)).message,/摘要不符/);
 assert.equal(await main('globalThis.officeOpened.length'),1);
 return {individualArchiveLocked:true,partialBatchPreserved:true,unchangedRetry:true,explicitRevision:true,
  groupLock:true,idempotent:true,backupCompleteDigest:backup.sha256,excludedPending:backup.excludedPending,
  incompleteRejected:true,restoreVerified:restored.records,authorizedNativeOpen:basename(newer.path),mismatchRejectedBeforeOpen:true};
};
