const assert=require('node:assert/strict');
const test=require('node:test');
const {gradeKey,gradeOptions,groupByGrade,isGradeKey}=require('../build/grade-groups.js');

test('roster groups aliases in school order and preserves unidentified grade text',()=>{
 const students=[
  {id:'5',alias:'合成五',grade:'七年级附近'},
  {id:'2',alias:'合成2',grade:'初中一年级'},
  {id:'1',alias:'合成一',grade:'６ 年级'},
  {id:'3',alias:'合成10',grade:'初一'},
  {id:'4',alias:'合成四',grade:'高中一年级'},
 ];
 const before=structuredClone(students);
 const groups=groupByGrade(students);
 assert.deepEqual(groups.map(group=>[group.key,group.students.map(row=>row.id)]),[
  ['6',['1']],['7',['2','3']],['10',['4']],['other',['5']],
 ]);
 assert.deepEqual(gradeOptions(students),groups.map(({key,label})=>({key,label})));
 assert.deepEqual(students,before);
 assert.equal(gradeKey('高一'),'10');
 assert.equal(gradeKey(''),'other');
 assert.equal(isGradeKey('07'),false);
});
