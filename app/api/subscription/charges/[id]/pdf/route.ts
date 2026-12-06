import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getSessionUser } from "../../../../../app-auth";
import { accountKeyFor, getSubscription } from "../../../../../../db/subscription";

const money=(value:number)=>new Intl.NumberFormat("es-CO",{style:"currency",currency:"COP",maximumFractionDigits:0}).format(value);
const date=(value:string)=>new Intl.DateTimeFormat("es-CO",{timeZone:"America/Bogota",day:"2-digit",month:"long",year:"numeric"}).format(new Date(`${value.slice(0,10)}T12:00:00-05:00`));
const clean=(value:unknown)=>String(value??"").replace(/[–—]/g,"-");
const wrap=(text:string,size:number,width:number,font:any)=>{const words=clean(text).split(/\s+/),lines:string[]=[];let line="";for(const word of words){const next=line?`${line} ${word}`:word;if(font.widthOfTextAtSize(next,size)<=width)line=next;else{if(line)lines.push(line);line=word}}if(line)lines.push(line);return lines};

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  const user=await getSessionUser(),preview=new URL(request.url).searchParams.get("preview")==="1"&&process.env.NODE_ENV!=="production";if(!user&&!preview)return Response.json({error:"No autorizado"},{status:401});const{id}=await params;
  const subscription=await getSubscription(user?accountKeyFor(user.company):"jd-soluciones-biomedicas"),charge=subscription.charges.find(item=>item.id===id);if(!charge)return Response.json({error:"Cobro no encontrado"},{status:404});
  const pdf=await PDFDocument.create(),page=pdf.addPage([612,792]),regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold),red=rgb(.71,.13,.22),gold=rgb(.95,.58,.13),ink=rgb(.16,.16,.18),muted=rgb(.42,.4,.4);
  try{const logoBytes=await readFile(path.join(process.cwd(),"public","brand","jd-soluciones-logo.png")),logo=await pdf.embedPng(logoBytes),scaled=logo.scale(.26);page.drawImage(logo,{x:46,y:704,width:scaled.width,height:scaled.height})}catch{}
  page.drawRectangle({x:0,y:778,width:612,height:14,color:ink});page.drawRectangle({x:46,y:662,width:520,height:3,color:gold});
  page.drawText("DETALLE DE COBRO DE SUSCRIPCION",{x:46,y:632,size:18,font:bold,color:ink});page.drawText("Documento informativo - no constituye factura electronica ni orden de compra",{x:46,y:612,size:9,font:regular,color:muted});
  const rows:[[string,string],[string,string],[string,string],[string,string],[string,string],[string,string],[string,string],[string,string]]=[
    ["Referencia",charge.reference],["Cuenta",subscription.config.accountName],["Plan",subscription.config.planName],["Periodo",`${date(charge.periodFrom)} al ${date(charge.periodTo)}`],["Fecha de generacion",date(charge.generatedAt)],["Fecha de vencimiento",date(charge.dueDate)],["Estado",charge.status.toUpperCase()],["Valor",money(charge.value)]
  ];let y=568;for(const[label,value]of rows){page.drawRectangle({x:46,y:y-7,width:155,height:32,color:rgb(.96,.95,.94)});page.drawRectangle({x:201,y:y-7,width:365,height:32,borderColor:rgb(.87,.85,.83),borderWidth:.7});page.drawText(label.toUpperCase(),{x:57,y:y+5,size:7,font:bold,color:red});page.drawText(clean(value),{x:214,y:y+4,size:10,font:label==="Valor"?bold:regular,color:ink});y-=38}
  page.drawText("CONCEPTO",{x:46,y:245,size:8,font:bold,color:red});const lines=wrap(charge.concept,10,510,regular);lines.forEach((line,index)=>page.drawText(line,{x:46,y:226-index*15,size:10,font:regular,color:ink}));
  page.drawRectangle({x:46,y:125,width:520,height:62,color:rgb(.98,.96,.93),borderColor:gold,borderWidth:1});page.drawText("IMPORTANTE",{x:58,y:166,size:8,font:bold,color:red});page.drawText("El pago se confirmara unicamente mediante la notificacion segura de Bold.",{x:58,y:149,size:9,font:regular,color:ink});page.drawText("El regreso a la aplicacion no cambia por si solo el estado de este cobro.",{x:58,y:134,size:9,font:regular,color:ink});
  page.drawLine({start:{x:46,y:76},end:{x:566,y:76},thickness:.7,color:rgb(.8,.78,.76)});page.drawText("JD Soluciones Biomedicas",{x:46,y:58,size:8,font:bold,color:ink});page.drawText("Documento generado por la plataforma - Zona horaria America/Bogota",{x:46,y:44,size:7,font:regular,color:muted});page.drawText("Pagina 1 de 1",{x:500,y:44,size:7,font:regular,color:muted});
  const bytes=await pdf.save();return new Response(bytes as BodyInit,{headers:{"content-type":"application/pdf","content-disposition":`inline; filename=Detalle-${charge.reference}.pdf`,"cache-control":"no-store"}})
}
