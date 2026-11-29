const assert=require("node:assert/strict");
const ZIP=require("jszip");

async function assertLayout(original,output,allowed){
 const [a,b]=await Promise.all([ZIP.loadAsync(original),ZIP.loadAsync(output)]);
 const count=z=>Object.keys(z.files).filter(name=>!z.files[name].dir).sort();
 assert.deepEqual(count(a),count(b),"package added or removed a part");
 for(const name of count(a)){
  const old=await a.file(name).async("nodebuffer"),next=await b.file(name).async("nodebuffer");
  const match=/^xl\/worksheets\/sheet(\d+)\.xml$/.exec(name);
  if(match){
   const coverage=allowed[Number(match[1])-1]??new Set();
   const normalize=buf=>buf.toString("utf8").replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,(all,attrs)=>{
    const address=/\br="([^"]+)"/.exec(attrs)?.[1];
    return coverage.has(address)?'<c'+attrs.replace(/\s+t="[^"]*"/,"").trimEnd()+'/>':all;
   });
   assert.equal(normalize(next),normalize(old),"unexpected sheet XML difference "+name);
  }else if(name!=="xl/sharedStrings.xml")assert(next.equals(old),"unexpected package part difference "+name);
 }
}
module.exports={assertLayout};
