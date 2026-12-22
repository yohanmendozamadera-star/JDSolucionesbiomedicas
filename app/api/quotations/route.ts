import { deleteRows, insertRow, selectRows, updateRows } from "../../../db/supabase";
import { getSessionUser } from "../../app-auth";

const key=(value:unknown)=>String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"");
async function catalogProduct(item:any){if(item.productId){const[found]=await selectRows<Record<string,any>>("products",`select=*&id=eq.${Number(item.productId)}&limit=1`);if(found)return found}const products=await selectRows<Record<string,any>>("products","select=*&order=id.asc"),found=products.find(product=>key(product.name)===key(item.productName));if(found)return found;const[last]=await selectRows<{id:number}>("products","select=id&order=id.desc&limit=1"),name=String(item.productName||"").trim(),service=/mantenimiento|servicio|calibraci[oó]n|diagn[oó]stico|vi[aá]tico/i.test(name);return insertRow<Record<string,any>>("products",{code:`PRD-${String((last?.id??0)+1).padStart(3,"0")}`,name,category:service?"Servicios":"Repuestos",description:name,price:item.unitPrice==null?null:Number(item.unitPrice),active:true,updatedAt:new Date()})}

export async function GET() {
  if (!await getSessionUser()) return Response.json({ error: "No autorizado" }, { status: 401 });
  const [quotations,items]=await Promise.all([selectRows<Record<string, any>>("quotations", "select=*&order=created_at.desc"),selectRows<Record<string,any>>("quotation_items","select=*&order=id.asc")]);
  return Response.json({ quotations: quotations.map(q=>({...q,items:items.filter(item=>item.quotationId===q.id)})) });
}

export async function POST(request: Request) {
  const user = await getSessionUser(), body = await request.json();
  if (!body.customerName) return Response.json({ error: "Indica el nombre del cliente." }, { status: 400 });
  if(!user&&(!body.companyName||!body.customerNit||!body.customerAddress||!body.email||!body.phone))return Response.json({error:"Completa empresa, NIT, dirección, correo y teléfono."},{status:400});
  const items = Array.isArray(body.items) ? body.items : [];
  const subtotal = items.reduce((sum: number, item: any) => sum + Number(item.quantity || 1) * Number(item.unitPrice || 0), 0);
  const [last] = await selectRows<{ id: number }>("quotations", "select=id&order=id.desc&limit=1");
  const quotation = await insertRow<Record<string, any>>("quotations", { code: `COT-${new Date().getFullYear()}-${String((last?.id ?? 0) + 1).padStart(4, "0")}`, source: user ? "owner" : "client", status: user ? "draft" : "pending", customerName: body.customerName, companyName: body.companyName, customerNit: body.customerNit, customerAddress: [body.customerAddress,body.city].filter(Boolean).join(", "), contactName: body.contactName||body.customerName, phone: body.phone, email: body.email, validDays:Number(body.validDays||10), serviceConditions:body.serviceConditions, notes: body.notes, subtotal, tax:Number(body.tax||0), total: subtotal+Number(body.tax||0), createdBy: user?.id ?? null });
  for (const item of items) {const product=await catalogProduct(item);await insertRow("quotation_items", { quotationId: quotation.id, productId: product.id, productName: product.name, quantity: Number(item.quantity || 1), unitPrice: item.unitPrice == null ? null : Number(item.unitPrice), lineTotal: Number(item.quantity || 1) * Number(item.unitPrice || 0) })}
  return Response.json({ quotation }, { status: 201 });
}

export async function PATCH(request:Request){
  if(!await getSessionUser())return Response.json({error:"No autorizado"},{status:401});
  try{const body=await request.json(),id=Number(body.id),items=Array.isArray(body.items)?body.items.filter((item:any)=>String(item.productName||"").trim()):[];if(!id||!items.length)return Response.json({error:"Agrega al menos un producto o servicio."},{status:400});const subtotal=items.reduce((sum:number,item:any)=>sum+Math.max(1,Number(item.quantity||1))*Math.max(0,Number(item.unitPrice||0)),0),tax=Math.max(0,Number(body.tax||0)),allowed=["draft","sent","interested","scheduling_requested","adjustment_requested","accepted","rejected","expired"],status=allowed.includes(String(body.status))?String(body.status):"draft";const [quotation]=await updateRows<Record<string,any>>("quotations",`id=eq.${id}`,{status,customerName:body.customerName,companyName:body.companyName,customerNit:body.customerNit,customerAddress:body.customerAddress,contactName:body.contactName,phone:body.phone,email:body.email,validDays:Math.max(1,Number(body.validDays||10)),serviceConditions:body.serviceConditions||null,notes:body.notes||null,subtotal,tax,total:subtotal+tax,updatedAt:new Date()});if(!quotation)return Response.json({error:"Cotización no encontrada."},{status:404});await deleteRows("quotation_items",`quotation_id=eq.${id}`);for(const item of items){const quantity=Math.max(1,Number(item.quantity||1)),unitPrice=Math.max(0,Number(item.unitPrice||0)),product=await catalogProduct(item);await insertRow("quotation_items",{quotationId:id,productId:product.id,productName:product.name,quantity,unitPrice,lineTotal:quantity*unitPrice})}return Response.json({quotation:{...quotation,items}})}catch(error){console.error("Quotation update failed",error);return Response.json({error:"No pudimos actualizar la cotización."},{status:500})}}
