const schoolGrades=["一年级","二年级","三年级","四年级","五年级","六年级","七年级","八年级","九年级","十年级","十一年级","十二年级"] as const;
const chineseNumbers=["一","二","三","四","五","六","七","八","九","十","十一","十二"];
const aliases=new Map<string,number>();
schoolGrades.forEach((label,index)=>{
  const grade=index+1;
  aliases.set(label,grade).set(String(grade),grade).set(grade+"年级",grade);
  if(grade<=6)aliases.set("小"+chineseNumbers[index],grade).set("小学"+label,grade).set("小学"+grade+"年级",grade);
  if(grade>=7&&grade<=9)aliases.set("初"+chineseNumbers[grade-7],grade).set("初中"+label,grade).set("初"+(grade-6),grade)
    .set("初中"+chineseNumbers[grade-7]+"年级",grade).set("初中"+(grade-6)+"年级",grade);
  if(grade>=10)aliases.set("高"+chineseNumbers[grade-10],grade).set("高中"+label,grade).set("高"+(grade-9),grade)
    .set("高中"+chineseNumbers[grade-10]+"年级",grade).set("高中"+(grade-9)+"年级",grade);
});

export type GradeKey="other"| `${1|2|3|4|5|6|7|8|9|10|11|12}`;
export type GradeOption={key:GradeKey;label:string};
const collator=new Intl.Collator("zh-CN",{numeric:true});

export function gradeKey(value:string):GradeKey{
  const normalized=value.normalize("NFKC").replace(/\s+/gu,"");
  return (aliases.get(normalized)?.toString()??"other") as GradeKey;
}
export function isGradeKey(value:unknown):value is GradeKey{
  return value==="other"||typeof value==="string"&&/^(?:[1-9]|1[0-2])$/.test(value);
}
export function gradeLabel(key:GradeKey):string{
  if(key==="other")return "其他年级";
  if(Number(key)>=10)return ["高一","高二","高三"][Number(key)-10];
  return schoolGrades[Number(key)-1];
}
function compareGrade(a:GradeKey,b:GradeKey){
  return (a==="other"?13:Number(a))-(b==="other"?13:Number(b));
}
export function gradeOptions(rows:readonly {grade:string}[]):GradeOption[]{
  return [...new Set(rows.map(row=>gradeKey(row.grade)))].sort(compareGrade).map(key=>({key,label:gradeLabel(key)}));
}
export function groupByGrade<T extends {id:string;alias:string;grade:string}>(students:readonly T[]){
  const groups=new Map<GradeKey,T[]>();
  for(const student of students){
    const key=gradeKey(student.grade);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(student);
  }
  return [...groups].sort(([a],[b])=>compareGrade(a,b)).map(([key,rows])=>({key,label:gradeLabel(key),
    students:rows.sort((a,b)=>collator.compare(a.alias,b.alias)||a.id.localeCompare(b.id))}));
}
