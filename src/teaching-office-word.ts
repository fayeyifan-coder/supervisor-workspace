import type { OfficeItem } from "./teaching-office-model";
import { shanghaiParts } from "./schedule-calendar";
import { WorkspaceFault } from "./workspace-fault";

const escape=(value:string)=>value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]!));
const ns="http://schemas.openxmlformats.org/";
function paragraph(text:string,heading=false){
 return text.split(/\r?\n/).map(line=>'<w:p><w:r><w:rPr><w:rFonts w:ascii="Microsoft YaHei" w:eastAsia="微软雅黑"/><w:sz w:val="'+(heading?30:21)+'"/>'+(heading?'<w:b/>':'')+'</w:rPr><w:t xml:space="preserve">'+escape(line)+'</w:t></w:r></w:p>').join("");
}
export async function executionPlanDocx(item:OfficeItem,generated:string):Promise<Buffer>{
 const plan=item.selectedPlan;
 if(!plan)throw new WorkspaceFault("invalid","请先选择该学生的执行计划版本。");
 const ZIP=require("./jszip.runtime.js") as typeof import("jszip"),zip=new ZIP();
 const {fields}=plan;
 const local=shanghaiParts(Date.parse(generated));
 const main=[paragraph("学习规划执行版本",true),paragraph(item.alias+" · "+item.grade),
  paragraph(fields.title,true),paragraph("第 "+plan.revision+" 版 · 生效 "+plan.effectiveOn+" · 生成 "+local.date+" "+local.time+"（北京时间）"),
  paragraph("执行范围 "+[plan.startsOn,plan.endsOn].filter(Boolean).join(" 至 ")),
  paragraph("生成件来源：已保存执行计划。机构 Word 原件在学习规划档案中。")];
 for(const [label,value] of [["学期",fields.term],["规划姓名",fields.learner],["规划年级",fields.grade],["学科",fields.subjects.join("、")],
  ["目标",fields.goals],["现状与规划依据",fields.context],["教学措施与学习习惯",fields.habits],["备注",fields.notes],["修订原因",plan.reason]]){
  if(value)main.push(paragraph(label,true),paragraph(String(value)));
 }
 for(const entry of fields.entries){
  main.push(paragraph([entry.month,entry.week,entry.subject].filter(Boolean).join(" · ")||"待核对日期的规划条目",true));
  main.push(paragraph(entry.kind==="month"?"月度目标":entry.kind==="week"?"每周学习任务":"规划备注",true),paragraph(entry.content));
  if(entry.estimated)main.push(paragraph("预计学习时间 "+entry.estimated));
  if(entry.from||entry.to)main.push(paragraph("实际执行范围 "+[entry.from,entry.to].filter(Boolean).join(" 至 ")));
 }
 zip.file("[Content_Types].xml",'<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
 zip.file("_rels/.rels",'<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+ns+'officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
 zip.file("word/document.xml",'<w:document xmlns:w="'+ns+'wordprocessingml/2006/main"><w:body>'+main.join("")+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>');
 return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
}
