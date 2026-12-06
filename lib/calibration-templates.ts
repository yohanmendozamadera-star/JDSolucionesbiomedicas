export type CalibrationColumn={key:string;label:string};
export type CalibrationTemplate={id:number;title:string;columns:CalibrationColumn[];rows:Record<string,string>[]};

const standardColumns:CalibrationColumn[]=[
 {key:"base",label:"Base"},{key:"up",label:"Lectura ↑"},{key:"down",label:"Lectura ↓"},{key:"error",label:"Error"},{key:"tol",label:"Tol."},{key:"check",label:"Verificación"},
 {key:"reference",label:"Referencia"},{key:"ref_up",label:"Lectura ↑"},{key:"ref_down",label:"Lectura ↓"},{key:"ref_error",label:"Error"},{key:"ref_tol",label:"Tol."},{key:"ref_check",label:"Verificación"},
];

const sphereColumns:CalibrationColumn[]=[
 {...standardColumns[0],label:"Referencia"},...standardColumns.slice(1,6),{...standardColumns[6],label:"Referencia"},...standardColumns.slice(7),
];

const keratometerColumns:CalibrationColumn[]=[
 {key:"base",label:"Referencia"},{key:"up",label:"H"},{key:"down",label:"V"},{key:"error",label:"Error"},{key:"tol",label:"Tol."},{key:"check",label:"Verificación"},
 {key:"reference",label:"Referencia"},{key:"ref_up",label:"H"},{key:"ref_down",label:"V"},{key:"ref_error",label:"Error"},{key:"ref_tol",label:"Tol."},{key:"ref_check",label:"Verificación"},
];

export const calibrationTemplates:Record<number,CalibrationTemplate>={
 1:{id:1,title:"Mediciones",columns:standardColumns,rows:[
  {base:"6",up:"6",down:"6",error:"0",tol:"0,25",check:"Pasa",reference:"2",ref_up:"2",ref_down:"2",ref_error:"0",ref_tol:"-0,25",ref_check:"Pasa"},
  {base:"5",up:"5",down:"5",error:"0",tol:"0,25",check:"Pasa",reference:"1",ref_up:"1",ref_down:"1",ref_error:"0",ref_tol:"-0,25",ref_check:"Pasa"},
  {base:"4",up:"4",down:"4",error:"0",tol:"0,25",check:"Pasa",reference:"0",ref_up:"0",ref_down:"0",ref_error:"0",ref_tol:"-0,25",ref_check:"Pasa"},
  {base:"3",up:"3",down:"3",error:"0",tol:"0,25",check:"Pasa",reference:"",ref_up:"",ref_down:"",ref_error:"",ref_tol:"",ref_check:""},
 ]},
 2:{id:2,title:"Medición de transmisión UV",columns:[
  {key:"base",label:"Tipo"},{key:"up",label:"Valor nm"},{key:"down",label:"Valor antes"},{key:"error",label:"Valor después"},{key:"tol",label:"Error absoluto"},{key:"check",label:"Error permitido"},
 ],rows:[
  {base:"Tx UV",up:"400 nm",down:"400",error:"400",tol:"0.00",check:"10"},
  {base:"Tx UV",up:"365nm",down:"365",error:"365",tol:"0.00",check:"10"},
  {base:"Tx UV",up:"0nm",down:"0",error:"0",tol:"0.00",check:"10"},
 ]},
 3:{id:3,title:"Esfera",columns:sphereColumns,rows:[
  {base:"+15 D",up:"15",down:"15",error:"0",tol:"0,25",check:"Pasa",reference:"-5 D",ref_up:"-5",ref_down:"-5",ref_error:"0",ref_tol:"-0,25",ref_check:"Pasa"},
  {base:"+10 D",up:"10",down:"10",error:"0",tol:"0,25",check:"Pasa",reference:"-10 D",ref_up:"-10",ref_down:"-10",ref_error:"0",ref_tol:"-0,25",ref_check:"Pasa"},
  {base:"+5 D",up:"5",down:"5",error:"0",tol:"0,25",check:"Pasa",reference:"-15 D",ref_up:"-15",ref_down:"-15",ref_error:"0",ref_tol:"-0,25",ref_check:"Pasa"},
  {base:"0 D",up:"0",down:"0",error:"0",tol:"0,25",check:"Pasa",reference:"",ref_up:"",ref_down:"",ref_error:"",ref_tol:"",ref_check:""},
 ]},
 4:{id:4,title:"Medición Queratometrias H y V",columns:keratometerColumns,rows:[
  {base:"40,50 D",up:"40,47",down:"40,48",error:"-0,025",tol:"0,25",check:"Pasa",reference:"40,50 D",ref_up:"40,48",ref_down:"40,49",ref_error:"-0,015",ref_tol:"0,25",ref_check:"Pasa"},
  {base:"42,50 D",up:"42,47",down:"42,47",error:"-0,03",tol:"0,25",check:"Pasa",reference:"42,50 D",ref_up:"42,49",ref_down:"42,47",ref_error:"-0,02",ref_tol:"0,25",ref_check:"Pasa"},
  {base:"44,70 D",up:"44,69",down:"44,69",error:"-0,01",tol:"0,25",check:"Pasa",reference:"44,70 D",ref_up:"44,7",ref_down:"44,8",ref_error:"0,05",ref_tol:"0,25",ref_check:"Pasa"},
 ]},
 5:{id:5,title:"Medición Queratometrias H y V",columns:keratometerColumns,rows:[
  {base:"40,50 D",up:"40,48",down:"40,48",error:"-0,02",tol:"0,25",check:"Pasa",reference:"40,50 D",ref_up:"40,5",ref_down:"40,49",ref_error:"-0,005",ref_tol:"0,25",ref_check:"Pasa"},
  {base:"42,50 D",up:"42,45",down:"42,45",error:"-0,05",tol:"0,25",check:"Pasa",reference:"42,50 D",ref_up:"42,5",ref_down:"42,49",ref_error:"-0,005",ref_tol:"0,25",ref_check:"Pasa"},
  {base:"44,70 D",up:"44,67",down:"44,68",error:"-0,025",tol:"0,25",check:"Pasa",reference:"44,70 D",ref_up:"44,7",ref_down:"44,68",ref_error:"-0,01",ref_tol:"0,25",ref_check:"Pasa"},
 ]},
};

function normalized(value:string){return value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"")}

export function calibrationTemplateForEquipment(name:unknown){
 const value=normalized(String(name||""));
 if(value.includes("esferometro"))return calibrationTemplates[1];
 if(value.includes("uveometro")||value.includes("uvometro"))return calibrationTemplates[2];
 if(value.includes("lensometro"))return calibrationTemplates[3];
 if(value.includes("autorefractometro")||value.includes("autorrefractometro"))return calibrationTemplates[4];
 if(value.includes("queratometro"))return calibrationTemplates[5];
 return null;
}
