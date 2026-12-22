import { selectRows } from "../../../../../db/supabase";
import { collectionAccountPdf } from "../../../../../db/formal-pdfs";
import { getSessionUser } from "../../../../app-auth";

export async function GET(_:Request,context:{params:Promise<{id:string}>}){
 if(!await getSessionUser())return Response.json({error:"No autorizado"},{status:401});const{id}=await context.params,[account]=await selectRows<Record<string,any>>("invoices",`select=*&id=eq.${Number(id)}&limit=1`);if(!account)return Response.json({error:"Documento no encontrado"},{status:404});const[company]=account.companyId?await selectRows<Record<string,any>>("companies",`select=*&id=eq.${Number(account.companyId)}&limit=1`):[];const pdf=await collectionAccountPdf(account,company);return new Response(pdf as Uint8Array<ArrayBuffer>,{headers:{"content-type":"application/pdf","content-disposition":`inline; filename="${account.code}.pdf"`,"cache-control":"no-store"}})
}
