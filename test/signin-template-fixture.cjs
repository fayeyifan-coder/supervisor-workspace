const Excel = require("exceljs");

async function fakeSigninTemplate(kind, {singlePage=false}={}) {
  const book = new Excel.Workbook();
  book.creator = "SYNTHETIC original layout";
  for (let index = 0; index < (kind === "weekday" ? 1 : 4); index++) {
    const width = kind === "weekday" || index % 2 ? 7 : 6;
    const last = String.fromCharCode(64 + width);
    const titles={weekday:["Sheet2"],saturday:["周六8-10","周六10-12","2-4","4-6"],sunday:["8-10","2-4","10-12","4-6"]};
    const ends={weekday:[30],saturday:[33,33,34,32],sunday:[32,31,32,33]};
    const sheet = book.addWorksheet(titles[kind][index], {pageSetup: {paperSize: 9, orientation: "portrait"}});
    for (const merge of ["A1:" + last + "1", "A2:" + last + "2", "A3:A4", "B3:B4", "C3:" + last + "3"]) sheet.mergeCells(merge);
    for (let column = 1; column <= width; column++) sheet.getColumn(column).width = column <= 2 ? 24 : 12;
    for (let row = 5; row <= ends[kind][index]; row++) {
      sheet.getRow(row).height = 17;
      if(row===5){sheet.getCell(row,1).value="合成旧名单";sheet.getCell(row,2).value="01000000000";}
      for (let column = 1; column <= width; column++) {
        sheet.getCell(row, column).border = {bottom: {style:"thin", color: {argb:"FF929FA6"}}};
      }
    }
        sheet.getCell("A1").value="合成固定标题";
    const order=kind==="sunday"?[0,2,1,3]:[0,1,2,3];
    const time=kind==="weekday"?"":(["8：00--10：00","10：00--12：00","14：00--16：00","16：00--18：00"][order[index]]+" ");
    sheet.getCell("A2").value="固定时段 "+time+"   负责老师： 合成旧教师    固定电话： 0100";
    sheet.getCell("A3").value="学生姓名";
    sheet.getCell("B3").value="联系电话";
    sheet.getCell("C3").value="原签名区";
    for(let column=3;column<=width;column++)sheet.getCell(4,column).value="原日期"+column;
    sheet.pageSetup.printArea="A1:"+last+"30";
    sheet.pageSetup.printTitlesRow="1:4";
    sheet.pageSetup.margins={left:0.3,right:0.5,top:0.7,bottom:0.6,header:0.15,footer:0.2};
    if(singlePage)Object.assign(sheet.pageSetup,{fitToPage:true,fitToWidth:1,fitToHeight:1});
    else sheet.getRow(18).addPageBreak();
    sheet.getCell("A"+(ends[kind][index]+1)).value="合成底部保留说明";
    sheet.getCell("A1").font = {name: "Microsoft YaHei", bold: true, size: 14};
    sheet.getCell("A1").alignment = {horizontal: "center"};
    sheet.headerFooter.oddHeader = "合成原固定页眉";
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
module.exports = { fakeSigninTemplate };
