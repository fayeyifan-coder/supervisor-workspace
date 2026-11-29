const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const {Workbook}=require('exceljs');
const {loadOfficeLayout,progressWorkbook}=require('../build/teaching-office-workbook.js');
const {prepareOffice,officeEdits}=require('../build/teaching-office.js');
const {exportFixture}=require('./export-fixture.cjs');

async function progressFixture(){
 const book=new Workbook(), ws=book.addWorksheet('Sheet1');
 book.addWorksheet('Sheet2');book.addWorksheet('Sheet3');
 for(let r=1;r<=30;r++)for(let c=1;c<=15;c++)ws.getCell(r,c).font={name:'Microsoft YaHei',size:10};
 for(const addr of ['A1:O1','G2:J2','B30:O30','A3:A9','A10:A18','A19:A22','A23:A25','A26:A29','M3:M5','N3:N5','O3:O5'])ws.mergeCells(addr);
 const headers={A2:'时间',B2:'学习章节',C2:'每章节用时',D2:'每章节学前正答率',E2:'每章节学后正答率',F2:'健康度',G2:'习惯评价',
  K2:'目标完成',L2:'当日整体进度完成率',M2:'学生签名',N2:'督学师签名',O2:'主管签名',A30:'问题/干预'};
 Object.entries(headers).forEach(([addr,value])=>{ws.getCell(addr).value=value;});
 ws.getColumn(2).width=29.78;
 ws.getRow(3).height=31;
 for(let c=1;c<=15;c++)if(c!==2)ws.getColumn(c).width=22;
 ws.pageSetup.printArea='A1:O30';
 ws.pageSetup.orientation='landscape';
 ws.getRow(17).addPageBreak();
 ws.getCell('A1').value='合成固定进度表';
 ws.getCell('G3').value='合成固定习惯提示';
 return Buffer.from(await book.xlsx.writeBuffer());
}

test('weekly progress changes mapped values only and refuses extra dates or overflow',async()=>{
 const template=await progressFixture(),layout=await loadOfficeLayout(template,'progress'),student=randomUUID(), first=randomUUID();
 const fact={id:first,date:'2026-11-16',subject:'数学',content:'=合成课内',topic:'',
  minutes:12,completion:'部分完成',tags:['审题需提醒'],issue:'',intervention:'',next:''};
 const item={id:student,alias:'合成甲',grade:'七年级',range:{from:'2026-11-16',to:'2026-11-22'},digest:'不打印来源摘要',reviewRevision:2,
  confirmedRevisions:[2],outdated:false,facts:[fact],evaluations:'合成确认评价',issues:'',next:'',checks:['合成固定训练引用'],plans:[]};
 const edits=officeEdits({items:[item]},[{id:student,evaluation:'合成人工评价',issues:'',next:'合成安排',
  metrics:[{factId:first,metric:'before',value:'81',unit:'%',source:'合成后台'}]}]);
 const buffer=await progressWorkbook(layout,item,edits.get(student));
 const book=new Workbook();await book.xlsx.load(buffer);
 assert.deepEqual(book.worksheets.map(s=>s.name),['Sheet1','Sheet2','Sheet3']);
 const ws=book.worksheets[0];
 assert.equal(ws.getCell('A1').value,'合成固定进度表');
 assert.equal(ws.getCell('G3').value,'合成固定习惯提示');
 assert.equal(ws.getCell('B3').value,'数学 · =合成课内');
 assert.equal(ws.getCell('D3').value,'81%');
 assert.equal(ws.getCell('M3').value,null);
 assert.equal(ws.getColumn(2).width,29.78);
 assert.equal(ws.getRow(3).height,31);
 assert.equal(ws.pageSetup.printArea,'A1:O30');
 await require('./template-diff.cjs').assertLayout(template,buffer,[new Set(['A3','B3','C3','D3','K3'])]);
 await assert.rejects(progressWorkbook(layout,{...item,facts:Array.from({length:6},(_,i)=>({...fact,date:'2026-11-'+(16+i)}))}),/日期块/);
 await assert.rejects(progressWorkbook(layout,{...item,facts:[{...fact,content:'中文过长'.repeat(300)}]}),/空间不足/);
});
test('preview selects only the requested students and a confirmed source never invents a snapshot',t=>{
 const f=exportFixture(t,20,16),students=f.m1.students(),stores={m1:f.m1.protectionConnection(),ops:f.operations.protectionConnection(),work:f.work.protectionConnection()};
 const request={kind:'progress',source:'live',range:{from:'2026-11-23',to:'2026-11-29'},studentIds:null};
 const raw=Buffer.from('synthetic fixture');
 const all=prepareOffice(stores,students,request,raw);
 assert.equal(all.items.length,20);
 const picked=prepareOffice(stores,students,{...request,studentIds:[students[3].id]},raw);
 assert.equal(picked.items[0].id,students[3].id);
 const empty=prepareOffice(stores,students,{...request,source:'confirmed'},raw);
 assert.equal(empty.skipped.length,20);assert.equal(empty.items.length,0);
 assert.throws(()=>prepareOffice(stores,students,{...request,studentIds:[randomUUID()]},raw),/所选学生/);
});
module.exports={progressFixture};

test('monthly communication preserves the original weeks and refuses extra blocks',async()=>{
 const {monthRanges,feedbackFrom}=require('../build/teaching-office-month.js');
 const {parentWorkbook}=require('../build/teaching-office-workbook.js');
 assert.equal(monthRanges('2027-02').length,4);
 assert.equal(monthRanges('2026-12').length,5);
 const ranges=monthRanges('2026-08');
 assert.equal(ranges.length,6);
 assert.deepEqual(ranges[0],{from:'2026-08-01',to:'2026-08-02'});
 assert.deepEqual(ranges.at(-1),{from:'2026-08-31',to:'2026-08-31'});
 assert.equal(monthRanges('2027-01')[0].from,'2027-01-01');
 const book=new Workbook(), ws=book.addWorksheet('合成旧表转换结构');
 for(let r=1;r<=32;r++)for(let c=1;c<=9;c++)ws.getCell(r,c).font={name:'Microsoft YaHei',size:10};
 for(const cell of ['A1:I1','A2:I2','A5:B5','A6:B6','A7:B9','A10:B11','A12:B12','A13:B13','A14:B16','A17:B18','A19:B19','A20:B20','A21:B23','A24:B25','A26:B26','A27:B27','A28:B30','A31:B32','C5:I6','C7:I9','C10:I11','C12:I13','C14:I16','C17:I18',
  'C19:I20','C21:I23','C24:I25','C26:I27','C28:I30','C31:I32'])ws.mergeCells(cell);
 ws.getCell('F4').value='合成旧名';
 ws.getColumn(6).width=26;
 ws.getCell('A1').value='合成固定家校沟通表';
 ws.getCell('A26').value='固定第四周';
 book.addWorksheet('原空白附表');
 const template=Buffer.from(await book.xlsx.writeBuffer()),src=await loadOfficeLayout(template,'parent');
 const weeks=ranges.map((range,i)=>({range,learning:[range.from+' · 合成事实'+i],results:[],contacts:[],concerns:[],
   statuses:[],review:null,sources:[]}));
 const draft=feedbackFrom(weeks);
 assert(draft.length>=50&&draft.length<=110);
 assert.equal(feedbackFrom([]),'');
 const item={id:randomUUID(),alias:'合成新生',grade:'七年级',range:{from:ranges[0].from,to:ranges.at(-1).to},digest:'synthetic',facts:[],weeks,feedback:draft};
 await assert.rejects(parentWorkbook(src,item,undefined),/四个周块/);
 const buffer=await parentWorkbook(src,{...item,weeks:weeks.slice(0,4)},{feedback:'合成待发送沟通初稿'});
 const output=new Workbook();await output.xlsx.load(buffer);
 assert.deepEqual(output.worksheets.map(s=>s.name),['合成旧表转换结构','原空白附表']);
 const sheet=output.worksheets[0];
 assert.equal(sheet.getCell('A1').value,'合成固定家校沟通表');
 assert.equal(sheet.getCell('F4').value,'合成新生');
 assert.equal(sheet.getCell('A26').value,'固定第四周');
 assert(sheet.getCell('C28').text.includes('合成事实3'));
 assert.equal(sheet.getCell('C31').value,null);
 assert(!sheet.getRows(1,32).some(row=>row.values.includes('合成待发送沟通初稿')));
 await require('./template-diff.cjs').assertLayout(template,buffer,[new Set(['C4','F4',...[5,12,19,26].flatMap(row=>['C'+row,'C'+(row+2),'C'+(row+5)])])]);
});

test('group review fills existing rows, retains original headers and refuses excess names',async()=>{
 const {teamWorkbook}=require('../build/teaching-office-workbook.js');
 const book=new Workbook(), ws=book.addWorksheet('合成复盘表');
 for(let row=5;row<=24;row++)for(let i=1;i<=15;i++)ws.getCell(row,i).font={name:'Microsoft YaHei',size:10};
 for(let i=1;i<=15;i++)ws.getColumn(i).width=26;
 for(const addr of ['A1:O1','A2:O2','A3:C3','G3:H3','J3:M3','D3:D4','E3:E4','F3:F4','I3:I4','N3:N4','O3:O4'])ws.mergeCells(addr);
 ws.getCell('A2').value='合成固定复盘标题';
 ws.pageSetup.printTitlesRow='1:4';
 const template=Buffer.from(await book.xlsx.writeBuffer()),layout=await loadOfficeLayout(template,'weekly');
 const rows=Array.from({length:20},(_,n)=>({id:randomUUID(),alias:'合成学员'+n,grade:'七年级',range:{from:'2026-11-23',to:'2026-11-29'},
  digest:'synthetic',facts:[],attendance:{count:n===0?2:0,minutes:n===0?89:null},plans:[],checks:[]}));
 const result=new Workbook(),buffer=await teamWorkbook(layout,rows,new Map());await result.xlsx.load(buffer);
 const main=result.worksheets[0];
 assert.equal(main.getCell('A2').value,'合成固定复盘标题');
 assert.equal(main.getCell('B24').value,'合成学员19');
 assert.equal(main.getCell('E5').value,null);
 assert.equal(main.pageSetup.printTitlesRow,'1:4');
 await require('./template-diff.cjs').assertLayout(template,buffer,[new Set(Array.from({length:20},(_,i)=>['A','B','C','D'].map(c=>c+(i+5))).flat())]);
 await assert.rejects(teamWorkbook(layout,[...rows,rows[0]],new Map()),/20 个可填写/);
});

test('linked Word export keeps all package parts and style markup, refuses overflow and leaves original immutable',async()=>{
 const {fillWordPlan}=require('../build/teaching-office-word.js');
 const {parseStudyPlan,studyPlanWordSlots}=require('../build/study-plan-docx.js');
 const ZIP=require('jszip');
 const z=new ZIP(), p=value=>'<w:p><w:pPr><w:spacing w:after="60"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>'+value+'</w:t></w:r></w:p>';
 const table=rows=>'<w:tbl>'+rows.map(row=>'<w:tr>'+row.map(value=>'<w:tc>'+p(value)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
 const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
 z.file('[Content_Types].xml','<Types/>');
 z.file('word/header1.xml','<w:hdr xmlns:w="'+ns+'">'+p('合成固定页眉')+'</w:hdr>');
 z.file('word/footer1.xml','<w:ftr xmlns:w="'+ns+'">'+p('合成固定页脚')+'</w:ftr>');
 z.file('word/document.xml','<w:document xmlns:w="'+ns+'"><w:body>'+p('合成学习规划')+p('姓名：合成学生')
  +table([['姓名','合成学生','年级','六年级','学科','数学']])+p('学习目标：合成每周教学目标')+table([['固定栏目','合成固定文字']])
  +table([['十一月','第1周'],['数学','合成周计划任务']])+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>');
 const original=await z.generateAsync({type:'nodebuffer'}),originalCopy=Buffer.from(original);
 const initial=parseStudyPlan(original).fields,current=structuredClone(initial);
 current.entries[0].content='仿写周计划任务';
 current.goals='更新每周教学目标';
 current.learner='合成学员';
 const source={bytes:original,initial,sha256:'synthetic'};
 const output=await fillWordPlan(source,current),before=await ZIP.loadAsync(original),after=await ZIP.loadAsync(output);
 assert.deepEqual(original,originalCopy);
 assert.deepEqual(await fillWordPlan(source,initial),original);
 for(const name of ['[Content_Types].xml','word/header1.xml','word/footer1.xml'])assert.equal(await before.file(name).async('string'),await after.file(name).async('string'));
 const redact=value=>value.replace(/(<w:t>)[^<]*(<\/w:t>)/gu,'$1$2');
 assert.equal(redact(await before.file('word/document.xml').async('string')),redact(await after.file('word/document.xml').async('string')));
 const readback=studyPlanWordSlots(output);
 assert(readback.cells.some(c=>c.text==='仿写周计划任务'));
 assert(readback.cells.some(c=>c.text==='姓名：合成学员'));
 assert(readback.cells.some(c=>c.text==='学习目标：更新每周教学目标'));
 await assert.rejects(fillWordPlan(source,{...current,goals:'合成超出原版式'.repeat(40)}),/容量/);
 await assert.rejects(fillWordPlan(source,{...current,entries:[...current.entries,current.entries[0]]}),/增删/);
});

test('clean weekly sheets fill in original order and refuse templates with historic bodies',async()=>{
 const {teamWorkbook}=require('../build/teaching-office-workbook.js');
 const book=new Workbook();
 for(const name of ['合成教师','合成教师 2']){
  const sheet=book.addWorksheet(name);
  for(let c=1;c<=15;c++){sheet.getColumn(c).width=20;sheet.getCell(5,c).font={name:'微软雅黑',size:10};}
  for(const m of ['A1:O1','A2:O2','A3:C3','G3:H3','J3:M3'])sheet.mergeCells(m);
  sheet.getCell('A2').value='合成固定励志文字';
 }
 const template=Buffer.from(await book.xlsx.writeBuffer()),layout=await loadOfficeLayout(template,'weekly');
 const make=alias=>({id:randomUUID(),alias,grade:'六年级',range:{from:'2027-02-01',to:'2027-02-07'},digest:'synthetic',facts:[],plans:[],checks:[]});
 const output=await teamWorkbook(layout,[make('合成甲'),make('合成乙')],new Map()),checked=new Workbook();
 await checked.xlsx.load(output);
 assert.deepEqual(checked.worksheets.map(s=>s.name),['合成教师','合成教师 2']);
 assert.deepEqual(checked.worksheets.map(s=>s.getCell('B5').text),['合成甲','合成乙']);
 assert.deepEqual(checked.worksheets.map(s=>s.getCell('A2').text),[...Array(2)].map(()=> '合成固定励志文字'));
 await require('./template-diff.cjs').assertLayout(template,output,[new Set(['A5','B5','C5']),new Set(['A5','B5','C5'])]);
 book.worksheets[1].getCell('B5').value='合成旧名单';
 await assert.rejects(loadOfficeLayout(Buffer.from(await book.xlsx.writeBuffer()),'weekly'),/历史正文/);
});
test('draft batch retries partial archive failure without duplicating successful records',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),p=require('node:path'),{OfficeArchive}=require('../build/teaching-office-archive.js');
 const {OfficeFiles}=require('../build/teaching-office-files.js');
 const dir=await fs.mkdtemp(p.join(os.tmpdir(),'office-retry-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const f=exportFixture(t,20,16),students=f.m1.students(),stores={m1:f.m1.protectionConnection(),ops:f.operations.protectionConnection(),work:f.work.protectionConnection()};
 const {validateProtection}=require('../build/offline-protection.js');
 const before=validateProtection(f.capture()).images;
 const template=await progressFixture(),layout=await loadOfficeLayout(template,'progress');
 const preview=prepareOffice(stores,students,{kind:'progress',source:'live',range:{from:'2026-11-23',to:'2026-11-29'},studentIds:null},template);
 const archive=new OfficeArchive(p.join(dir,'归档')),files=new OfficeFiles(archive);
 const original=archive.save.bind(archive);
 let injected=false;
 archive.save=async (entry,...args)=>{
  if(!injected&&entry.sources[0].studentId===preview.items[1].id){injected=true;throw Error('synthetic transient write failure');}
  return original(entry,...args);
 };
 files.set(preview,layout,template);
 const first=await files.generate({token:preview.token,edits:[]},dir,[]);
 assert.equal(first.filter(row=>row.path).length,19);
 const again=await files.generate({token:preview.token,edits:[]},undefined,[]);
 assert.equal(again.filter(row=>row.path).length,20);
 assert.equal(again[0].sha256,first[0].sha256);
 assert.equal((await archive.list()).entries.length,20);
 await files.generate({token:preview.token,edits:[]},undefined,[]);
 assert.equal((await archive.list()).entries.length,20);
 assert.deepEqual(validateProtection(f.capture()).images,before);
 await assert.rejects(files.generate({token:randomUUID(),edits:[]},dir,[]),/预览已变化/);
});

test('archive retains final versions and detects missing, tampered and unrelated backups',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),p=require('node:path'),{OfficeArchive}=require('../build/teaching-office-archive.js');
 const {officeDigest}=require('../build/teaching-office.js');
 const dir=await fs.mkdtemp(p.join(os.tmpdir(),'office-restore-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const source=new OfficeArchive(p.join(dir,'文档')),template=await progressFixture(),student=randomUUID();
 const original=await source.save({status:'generated',kind:'progress',format:'xlsx',displayName:'合成验收表.xlsx',
  range:{from:'2026-11-23',to:'2026-11-29'},templateVersion:'合成模板',templateSha256:officeDigest(template),createdAt:'2026-11-29T00:00:00Z',
  sources:[{studentId:student,digest:'synthetic',reviewRevision:2}],manual:[]},template,template);
 const path=(await source.list()).entries[0].path;
 const amended=p.join(dir,'独立人工校对.xlsx');await fs.writeFile(amended,Buffer.concat([template,Buffer.from('synthetic final bytes')]));
 const final=await source.attachFinal(original.id,amended);
 assert.equal(final.previousId,original.id);
 assert.notEqual(final.sha256,original.sha256);
 await fs.unlink(path);
 assert.equal((await source.list()).entries.find(row=>row.record.id===original.id).integrity,'missing');
 await assert.rejects(source.backup(dir,[]),/缺失/);
 await assert.rejects(source.relink(original.id,amended),/摘要不同/);
 const originalCopy=p.join(dir,'同一摘要.xlsx');await fs.writeFile(originalCopy,template);
 await source.relink(original.id,originalCopy);
 const backup=await source.backup(dir,[]);
 assert.equal(backup.files,5);
 const dest=new OfficeArchive(p.join(dir,'独立恢复'));
 await assert.rejects(dest.restore(backup.path,new Set()),/学生身份/);
 assert.deepEqual(await dest.restore(backup.path,new Set([student])),{records:2,templates:1,excludedPending:0});
 assert.deepEqual(await dest.restore(backup.path,new Set([student])),{records:2,templates:1,excludedPending:0});
 assert.equal((await dest.list()).entries.length,2);
 await fs.appendFile(p.join(backup.path,'doc-'+final.id,'document.xlsx'),'synthetic changed byte');
 await assert.rejects(dest.restore(backup.path,new Set([student])),/摘要/);
});

test('monthly detection keeps the fixed older score while office notes retain open follow-ups',t=>{
 const f=exportFixture(t,1,16),studentId=f.studentId;
 const stores={m1:f.m1.protectionConnection(),ops:f.operations.protectionConnection(),work:f.work.protectionConnection()};
 const unit={id:randomUUID(),studentId,date:'2026-11-26',requestId:randomUUID(),expectedRevision:0,
  fields:{kind:'unit',subject:'数学',title:'合成复习单元',state:'learned',basis:'合成学习过程',planning:null}};
 f.m1.saveLearningTracking(stores.work,unit);
 f.m1.saveLearningTracking(stores.work,{...unit,id:randomUUID(),requestId:randomUUID(),fields:{kind:'check',unitId:unit.id,scope:'合成检测范围',
  due:'2026-11-26',state:'tested',result:{kind:'score',id:f.scoreId,revision:1},next:'',reminderId:null}});
 const result=prepareOffice(stores,f.m1.students(),{kind:'parent',source:'live',range:{from:'2026-11-01',to:'2026-11-30'},studentIds:[studentId]},Buffer.from('synthetic'));
 const record=result.items[0].weeks.flatMap(week=>week.results).find(x=>x.includes('合成检测范围'));
 assert(record.includes('第 1 版'));
 assert(record.includes('90.25/150.50'));
 assert(Array.isArray(result.items[0].followUps));
});

for(const kind of ['progress','weekly'])test(kind+' locks archived edits after an output conflict and uses explicit version identity',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),p=require('node:path');
 const {OfficeArchive}=require('../build/teaching-office-archive.js'),{OfficeFiles}=require('../build/teaching-office-files.js');
 const {officeDigest}=require('../build/teaching-office.js');
 const dir=await fs.mkdtemp(p.join(os.tmpdir(),'office-output-conflict-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const template=kind==='weekly'?await fs.readFile((await require('../scripts/office-batch6-acceptance.cjs').fixtures(dir)).weekly):await progressFixture();
 const layout=await loadOfficeLayout(template,kind);
 const f=exportFixture(t,2,16), stores={m1:f.m1.protectionConnection(),ops:f.operations.protectionConnection(),work:f.work.protectionConnection()};
 const draft=prepareOffice(stores,f.m1.students(),{kind,source:'live',range:{from:'2026-11-23',to:'2026-11-29'},studentIds:null},template);
 const [target,second]=draft.items, editId=kind==='weekly'?second.id:target.id;
 const archive=new OfficeArchive(p.join(dir,'档案')), files=new OfficeFiles(archive);
 const save=archive.save.bind(archive);
 let conflictPath;
 archive.save=async(...args)=>{
  const saved=await save(...args);
  if(!conflictPath){
   conflictPath=p.join(dir,'sw-teaching-'+draft.token,saved.displayName);
   await fs.writeFile(conflictPath,'合成留存文件',{flag:'wx'});
  }
  return saved;
 };
 files.set(draft,layout,template);
 const edit=evaluation=>({id:editId,evaluation,issues:'',next:'',metrics:[]});
 const request={token:draft.token,edits:[edit('合成旧评价')]};
 const initial=await files.generate(request,dir,[]), old=initial[0];
 assert(old.archiveId&&!old.path,old.message);
 assert.match(old.message,/外部输出待重试/);
 assert.equal(initial.length,kind==='weekly'?1:2);
 if(kind==='progress')assert(initial[1].path);
 assert.equal(await fs.readFile(conflictPath,'utf8'),'合成留存文件');
 await assert.rejects(files.generate({...request,edits:[edit('合成新评价')]},undefined,[]),/创建新版本/);
 const freshDir=p.join(dir,'新输出目录');await fs.mkdir(freshDir);
 const [retry]=await files.generate({...request,selectDestination:true},freshDir,[]);
 assert(retry.path&&retry.archiveId===old.archiveId);
 assert.equal(retry.sha256,old.sha256);
 const previousBytes=await fs.readFile(retry.path);
 const changed={...request,edits:[edit('合成新评价')],newVersions:{[target.id]:old.archiveId}};
 const replaced=await files.generate(changed,undefined,[]), next=replaced[0];
 assert(next.path&&next.path!==retry.path);
 assert.notEqual(next.archiveId,old.archiveId);
 assert.equal((await files.generate(changed,undefined,[]))[0].archiveId,next.archiveId);
 await assert.rejects(files.generate({...request,newVersions:{[target.id]:old.archiveId}},undefined,[]),/创建新版本/);
 if(kind==='progress')assert.deepEqual(replaced[1],initial[1]);
 const listed=(await archive.list()).entries;
 assert.equal(listed.length,kind==='weekly'?2:3);
 const prior=listed.find(x=>x.record.id===old.archiveId).record;
 const current=listed.find(x=>x.record.id===next.archiveId).record;
 assert.equal(prior.manual[0].evaluation,'合成旧评价');
 assert.equal(current.manual[0].evaluation,'合成新评价');
 assert.equal(current.previousId,prior.id);
 assert.deepEqual(await fs.readFile(retry.path),previousBytes);
 assert.deepEqual(await fs.readFile((await archive.document(prior.id)).path),previousBytes);
});

test('sealed backup rejects incomplete output and resumes a verified partial restore',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),p=require('node:path');
 const {OfficeArchive}=require('../build/teaching-office-archive.js'),{officeDigest}=require('../build/teaching-office.js');
 const dir=await fs.mkdtemp(p.join(os.tmpdir(),'office-seal-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const root=p.join(dir,'归档'), source=new OfficeArchive(root),template=await progressFixture(),student=randomUUID();
 const old=await source.save({status:'generated',kind:'progress',format:'xlsx',displayName:'合成入口.xlsx',
  range:{from:'2026-11-23',to:'2026-11-29'},templateVersion:'合成模板',templateSha256:officeDigest(template),createdAt:'2026-11-29T00:00:00Z',
  sources:[{studentId:student,digest:'synthetic',reviewRevision:2}],manual:[]},template,template);
 const first=(await source.document(old.id)).path;
 const signed=p.join(dir,'合成签字件.xlsx');await fs.writeFile(signed,Buffer.concat([template,Buffer.from('synthetic signature')]));
 const final=await source.attachFinal(old.id,signed);
 const pending=p.join(root,'.pending-synthetic');await fs.mkdir(pending);
 await fs.writeFile(p.join(pending,'document.xlsx'),'synthetic partial');
 const b=await source.backup(dir,[]);
 assert.equal(b.excludedPending,1);
 const manifestPath=p.join(b.path,'office-backup.json'),markerPath=p.join(b.path,'office-backup.complete');
 const manifest=await fs.readFile(manifestPath),marker=await fs.readFile(markerPath);
 assert.equal(officeDigest(manifest),b.sha256);
 assert.equal(marker.toString(),'sw-office-documents-v1\n'+b.sha256+'\n');
 assert(!JSON.parse(manifest).files.some(x=>x.path.includes('pending')));
 const destPath=p.join(dir,'恢复库'),dest=new OfficeArchive(destPath),students=new Set([student]);
 await fs.rename(markerPath,markerPath+'.partial');
 await assert.rejects(dest.restore(b.path,students),/完成标记/);
 await fs.rename(markerPath+'.partial',markerPath);
 await fs.appendFile(manifestPath,' ');
 await assert.rejects(dest.restore(b.path,students),/清单摘要不符/);
 assert(!(await fs.stat(destPath).catch(()=>undefined)));
 await fs.writeFile(manifestPath,manifest);
 await fs.mkdir(destPath);
 const tname='template-'+old.templateSha256+'.xlsx';
 await fs.writeFile(p.join(destPath,tname),'synthetic conflict');
 await assert.rejects(dest.restore(b.path,students),/冲突/);
 assert.equal(await fs.readFile(p.join(destPath,tname),'utf8'),'synthetic conflict');
 assert.equal((await dest.list()).entries.length,0);
 await fs.unlink(p.join(destPath,tname));
 const stage=p.join(destPath,'.pending-file-'+tname);
 await fs.writeFile(stage,template);await fs.link(stage,p.join(destPath,tname));
 assert.deepEqual(await dest.restore(b.path,students),{records:2,templates:1,excludedPending:1});
 assert(!(await fs.stat(stage).catch(()=>undefined)));
 assert.deepEqual(await dest.restore(b.path,students),{records:2,templates:1,excludedPending:1});
 assert.deepEqual((await dest.document(old.id)).data,await fs.readFile(first));
 assert.deepEqual((await dest.document(final.id)).data,await fs.readFile(signed));
 assert.deepEqual(await fs.readFile(p.join(destPath,tname)),template);
 const archived=(await dest.document(final.id)).path;
 await fs.appendFile(archived,'synthetic mismatch');
 await assert.rejects(dest.document(final.id),/摘要不符/);
 await fs.unlink(archived);
 await assert.rejects(dest.document(final.id),/缺失/);
 await dest.relink(final.id,signed);
 assert.deepEqual((await dest.document(final.id)).data,await fs.readFile(signed));
});

test('office completion preserves teacher assessment and skipped workflow together',()=>{
 const {officeCompletion}=require('../build/teaching-office-model.js');
 assert.equal(officeCompletion('complete',{teaching:'complete',skipped:true}),'明确完成（流程跳过）');
 assert.equal(officeCompletion('partial',{teaching:'partial',skipped:true}),'部分完成（流程跳过）');
 assert.equal(officeCompletion('skipped',{teaching:'unassessed',skipped:true}),'跳过');
 assert.equal(officeCompletion('done',{teaching:'unassessed',skipped:false}),'完成程度未评估');
});

test('native XLS archive and independent backup preserve both original template and document bytes',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),p=require('node:path');
 const {OfficeArchive}=require('../build/teaching-office-archive.js'),{officeDigest}=require('../build/teaching-office.js');
 const dir=await fs.mkdtemp(p.join(os.tmpdir(),'office-synthetic-xls-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const archive=new OfficeArchive(p.join(dir,'original')),source=Buffer.from('synthetic original binary XLS bytes');
 const printed=Buffer.from('synthetic filled binary XLS bytes'),student=randomUUID();
 const record=await archive.save({status:'generated',kind:'parent',format:'xls',displayName:'合成.xls',
  range:{from:'2027-02-01',to:'2027-02-28'},templateVersion:'合成',templateSha256:officeDigest(source),
  createdAt:'2027-02-28T00:00:00Z',sources:[{studentId:student,digest:'synthetic',reviewRevision:null}],manual:[]},printed,source);
 const result=await archive.backup(dir,[]);
 const restoredRoot=p.join(dir,'restore'),destination=new OfficeArchive(restoredRoot);
 assert.deepEqual(await destination.restore(result.path,new Set([student])),{records:1,templates:1,excludedPending:0});
 const restored=await destination.document(record.id);
 assert(restored.path.endsWith('.xls'));assert.deepEqual(restored.data,printed);
 assert.deepEqual(await fs.readFile(p.join(restoredRoot,'template-'+record.templateSha256+'.xls')),source);
});
