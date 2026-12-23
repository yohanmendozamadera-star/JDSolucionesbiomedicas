import { sendTransactionalEmail } from "./email";
import { getSubscription, subscriptionToday } from "./subscription";
import { filterValue, insertRow, selectRows } from "./supabase";

const date=(value:string)=>new Intl.DateTimeFormat("es-CO",{timeZone:"America/Bogota",day:"numeric",month:"long",year:"numeric"}).format(new Date(`${value}T12:00:00-05:00`));
const money=(value:number)=>new Intl.NumberFormat("es-CO",{style:"currency",currency:"COP",maximumFractionDigits:0}).format(value);
const daysBetween=(from:string,to:string)=>Math.round((new Date(`${to}T12:00:00-05:00`).getTime()-new Date(`${from}T12:00:00-05:00`).getTime())/86400000);

export async function processSubscriptionNotifications(){
  const today=subscriptionToday(),accounts=await selectRows<Record<string,any>>("subscription_accounts","select=account_key&status_override=neq.active"),results:Array<Record<string,unknown>>=[];
  for(const row of accounts){
    try{
      const subscription=await getSubscription(row.accountKey),charge=subscription.charge;if(!charge||["paid","cancelled"].includes(charge.status)){results.push({account:row.accountKey,status:"current"});continue}
      const daysToDue=daysBetween(today,charge.dueDate),daysAfterDue=-daysToDue,isReminder=daysToDue<=3&&today<charge.restrictionDate;
      const isRestriction=today===charge.restrictionDate;
      if(!isReminder&&!isRestriction){results.push({account:row.accountKey,status:"not_due"});continue}
      const event=`${isRestriction?"restriction_notice":"payment_reminder"}_${charge.id}_${today}`;
      const existing=await selectRows("subscription_audit",`select=id&subscription_id=eq.${subscription.config.subscriptionId}&event=eq.${filterValue(event)}&limit=1`);if(existing.length){results.push({account:row.accountKey,status:"already_sent"});continue}
      const heading=isRestriction?"La cuenta fue suspendida temporalmente":daysToDue>0?`Tu suscripción vence en ${daysToDue} día${daysToDue===1?"":"s"}`:daysToDue===0?"Tu suscripción vence hoy":`Tu suscripción tiene ${daysAfterDue} día${daysAfterDue===1?"":"s"} de atraso`;
      const detail=isRestriction?"El módulo de Empresas y las funciones dependientes permanecerán ocultos hasta confirmar el pago.":`El pago vence el ${date(charge.dueDate)}. Si no se confirma antes del ${date(charge.restrictionDate)}, la cuenta será suspendida temporalmente.`;
      const paymentUrl=process.env.SUBSCRIPTION_PAYMENT_URL||"https://jdsolucionesbiomedicas.com/portal?tab=Mi%20suscripci%C3%B3n";
      const sent=await sendTransactionalEmail({to:subscription.config.billingEmail,subject:`${heading} · ${charge.reference}`,idempotencyKey:event,html:`<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#29292d"><div style="border-top:5px solid #c3293a;padding:28px;background:#fff"><p style="font-size:12px;color:#c3293a;font-weight:700;letter-spacing:.08em">JD SOLUCIONES BIOMÉDICAS</p><h1 style="font-size:25px">${heading}</h1><p>${detail}</p><table style="width:100%;border-collapse:collapse;margin:22px 0"><tr><td style="padding:10px;border:1px solid #eee">Referencia</td><td style="padding:10px;border:1px solid #eee"><b>${charge.reference}</b></td></tr><tr><td style="padding:10px;border:1px solid #eee">Valor</td><td style="padding:10px;border:1px solid #eee"><b>${money(charge.value)}</b></td></tr><tr><td style="padding:10px;border:1px solid #eee">Vencimiento</td><td style="padding:10px;border:1px solid #eee"><b>${date(charge.dueDate)}</b></td></tr></table><a href="${paymentUrl}" style="display:inline-block;background:#c3293a;color:white;padding:12px 18px;text-decoration:none;font-weight:700">Ver mi suscripción</a></div></div>`});
      await insertRow("subscription_audit",{subscriptionId:subscription.config.subscriptionId,event,detail:`Correo automático enviado a ${subscription.config.billingEmail}.`,actor:"subscription_job",payload:{emailId:sent.id,chargeId:charge.id,date:today}});results.push({account:row.accountKey,status:"sent",event});
    }catch(error){console.error("Subscription notification",row.accountKey,error);results.push({account:row.accountKey,status:"error",error:String(error)})}
  }
  return{date:today,processed:results.length,results};
}
