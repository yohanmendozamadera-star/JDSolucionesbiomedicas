import { getSessionUser } from "../../app-auth";
import { accountKeyFor, getSubscription, markLocalCharge, saveSubscriptionConfig, type RestrictedModule } from "../../../db/subscription";

export const runtime="nodejs";

export async function GET(){
  const user=await getSessionUser();if(!user)return Response.json({error:"No autorizado"},{status:401});
  try{const subscription=await getSubscription(accountKeyFor(user.company));return Response.json({subscription,canManage:user.role==="superowner",canPay:["superowner","owner"].includes(String(user.role))})}
  catch(error){console.error("Subscription GET",error);return Response.json({error:"La suscripción todavía no está configurada para esta cuenta."},{status:404})}
}

export async function PATCH(request:Request){
  const user=await getSessionUser();if(!user||user.role!=="superowner")return Response.json({error:"Solo el superadministrador puede modificar la suscripción."},{status:403});
  const body=await request.json(),restrictedModules=["companies","invoices","agenda","assistant"].filter(module=>body.restrictedModules?.includes(module)) as RestrictedModule[];
  const changes={planName:String(body.planName||"").trim(),monthlyValue:Math.max(0,Number(body.monthlyValue||0)),paymentDay:Math.min(28,Math.max(1,Number(body.paymentDay||20))),graceDays:Math.min(30,Math.max(0,Number(body.graceDays||10))),startDate:String(body.startDate||""),billingEmail:String(body.billingEmail||"").trim(),concept:String(body.concept||"").trim(),restrictedModules,exceptionUntil:String(body.exceptionUntil||""),discountValue:Math.max(0,Number(body.discountValue||0)),statusOverride:["automatic","active","grace","restricted"].includes(body.statusOverride)?body.statusOverride:"automatic"};
  if(!changes.planName||!changes.startDate||!changes.billingEmail||!changes.concept)return Response.json({error:"Completa plan, fecha inicial, correo y concepto."},{status:400});
  try{return Response.json({subscription:await saveSubscriptionConfig(accountKeyFor(user.company),changes,String(user.email||user.name))})}catch(error){console.error("Subscription PATCH",error);return Response.json({error:"No fue posible guardar la configuración."},{status:500})}
}

export async function POST(request:Request){
  const user=await getSessionUser();if(!user||user.role!=="superowner")return Response.json({error:"Acceso exclusivo del superadministrador."},{status:403});
  const body=await request.json();if(!["markPaidLocal","resetPendingLocal"].includes(body.action))return Response.json({error:"La conexión con Bold se realizará en la siguiente etapa."},{status:409});
  try{return Response.json({subscription:await markLocalCharge(accountKeyFor(user.company),String(body.chargeId||""),body.action==="markPaidLocal"?"paid":"pending",String(user.email||user.name))})}catch(error){console.error("Subscription POST",error);return Response.json({error:"La simulación solo está disponible en localhost."},{status:409})}
}
