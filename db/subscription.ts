import { promises as fs } from "node:fs";
import path from "node:path";
import { filterValue, insertRow, selectRows, updateRows } from "./supabase";

export type ChargeStatus = "scheduled"|"pending"|"paid"|"overdue"|"failed"|"cancelled";
export type SubscriptionState = "active"|"grace"|"restricted";
export type RestrictedModule = "companies"|"invoices"|"agenda"|"assistant";
export type SubscriptionConfig = {
  subscriptionId?:number;
  accountKey:string;accountName:string;planName:string;monthlyValue:number;paymentDay:number;graceDays:number;
  startDate:string;billingEmail:string;concept:string;restrictedModules:RestrictedModule[];exceptionUntil:string;
  discountValue:number;statusOverride:"automatic"|SubscriptionState;
};
export type SubscriptionCharge = {
  id:string;reference:string;periodFrom:string;periodTo:string;generatedAt:string;dueDate:string;restrictionDate:string;
  concept:string;value:number;status:ChargeStatus;boldPaymentId?:string;boldReference?:string;paymentMethod?:string;
  approvedAt?:string;receiptUrl?:string;createdAt:string;
};
type AuditEntry={id:string;event:string;detail:string;createdAt:string};
type AccountData={config:SubscriptionConfig;charges:SubscriptionCharge[];audit:AuditEntry[]};
type LocalData={accounts:Record<string,AccountData>};

const localPath=path.join(process.cwd(),"data","subscription-local.json");
export const accountKeyFor=(company:unknown)=>String(company||"JD Soluciones Biomédicas").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/(^-|-$)/g,"")||"jd-soluciones-biomedicas";
const isoBogota=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Bogota",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const dateOnly=(value:string)=>new Date(`${value}T12:00:00-05:00`);
const addDays=(value:string,days:number)=>{const d=dateOnly(value);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
const formatDate=(value:string)=>new Intl.DateTimeFormat("es-CO",{timeZone:"America/Bogota",day:"numeric",month:"long",year:"numeric"}).format(dateOnly(value));
const localMode=()=>process.env.NODE_ENV!=="production"||process.env.SUBSCRIPTION_LOCAL_MODE==="true";

async function readLocal():Promise<LocalData>{return JSON.parse(await fs.readFile(localPath,"utf8")) as LocalData}
async function writeLocal(data:LocalData){await fs.writeFile(localPath,JSON.stringify(data,null,2)+"\n","utf8")}

function currentPeriod(config:SubscriptionConfig,today=isoBogota()){
  const d=dateOnly(today),generationDay=Math.max(1,config.paymentDay-3);let year=d.getUTCFullYear(),month=d.getUTCMonth();
  if(d.getUTCDate()<generationDay){month-=1;if(month<0){month=11;year-=1}}
  const from=`${year}-${String(month+1).padStart(2,"0")}-${String(Math.min(config.paymentDay,new Date(Date.UTC(year,month+1,0)).getUTCDate())).padStart(2,"0")}`;
  const next=new Date(Date.UTC(year,month+1,1)),nextPayment=Math.min(config.paymentDay,new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate());
  const nextFrom=`${next.getUTCFullYear()}-${String(next.getUTCMonth()+1).padStart(2,"0")}-${String(nextPayment).padStart(2,"0")}`;
  const to=addDays(nextFrom,-1),generatedAt=addDays(from,-3),dueDate=from,restrictionDate=addDays(dueDate,config.graceDays);
  return{from,to,generatedAt,dueDate,restrictionDate};
}

function ensureCharge(account:AccountData){
  const period=currentPeriod(account.config);if(isoBogota()<period.generatedAt||account.charges.some(c=>c.periodFrom===period.from))return false;
  const value=Math.max(0,account.config.monthlyValue-account.config.discountValue),number=account.charges.length+1;
  account.charges.unshift({id:`sub-${period.from.slice(0,7)}`,reference:`SUB-${period.from.slice(0,4)}-${String(number).padStart(4,"0")}`,periodFrom:period.from,periodTo:period.to,generatedAt:period.generatedAt,dueDate:period.dueDate,restrictionDate:period.restrictionDate,concept:`${account.config.concept} — periodo del ${formatDate(period.from)} al ${formatDate(period.to)}.`,value,status:"pending",createdAt:new Date().toISOString()});
  account.audit.unshift({id:crypto.randomUUID(),event:"charge_created",detail:`Cobro ${period.from} generado sin duplicados.`,createdAt:new Date().toISOString()});return true;
}

export function evaluateSubscription(account:AccountData,today=isoBogota()){
  const charge=account.charges.find(c=>!["paid","cancelled"].includes(c.status));let state:SubscriptionState="active";
  if(account.config.statusOverride!=="automatic")state=account.config.statusOverride;
  else if(charge){if(account.config.exceptionUntil&&today<=account.config.exceptionUntil)state="grace";else if(today>=charge.restrictionDate)state="restricted";else if(today>charge.dueDate)state="grace"}
  const normalized=account.charges.map(c=>({...c,status:c.status==="pending"&&today>c.dueDate?"overdue" as const:c.status}));
  return{state,charge:normalized.find(c=>c.id===charge?.id)||null,charges:normalized};
}

async function readRemote(accountKey:string):Promise<AccountData>{
  const [config]=await selectRows<any>("subscription_accounts",`select=*&account_key=eq.${filterValue(accountKey)}&limit=1`);if(!config)throw new Error("SUBSCRIPTION_NOT_CONFIGURED");
  const charges=await selectRows<any>("subscription_charges",`select=*&subscription_id=eq.${config.id}&order=period_from.desc&limit=12`),audit=await selectRows<any>("subscription_audit",`select=*&subscription_id=eq.${config.id}&order=created_at.desc&limit=50`);
  return{config:{subscriptionId:Number(config.id),accountKey:config.accountKey,accountName:config.accountName,planName:config.planName,monthlyValue:Number(config.monthlyValue),paymentDay:Number(config.paymentDay),graceDays:Number(config.graceDays),startDate:config.startDate,billingEmail:config.billingEmail,concept:config.concept,restrictedModules:config.restrictedModules||[],exceptionUntil:config.exceptionUntil||"",discountValue:Number(config.discountValue||0),statusOverride:config.statusOverride||"automatic"},charges,audit};
}

export async function getSubscription(accountKey:string){
  if(localMode()){const data=await readLocal(),account=data.accounts[accountKey]||data.accounts["jd-soluciones-biomedicas"];if(!account)throw new Error("SUBSCRIPTION_NOT_CONFIGURED");if(ensureCharge(account))await writeLocal(data);return{...account,...evaluateSubscription(account),localMode:true}}
  let account=await readRemote(accountKey);const period=currentPeriod(account.config);
  if(isoBogota()>=period.generatedAt&&!account.charges.some(c=>c.periodFrom===period.from)){
    const value=Math.max(0,account.config.monthlyValue-account.config.discountValue),number=account.charges.length+1;
    try{
      await insertRow("subscription_charges",{id:`sub-${account.config.subscriptionId}-${period.from.slice(0,7)}`,subscriptionId:account.config.subscriptionId,reference:`SUB-${period.from.slice(0,4)}-${String(number).padStart(4,"0")}`,periodFrom:period.from,periodTo:period.to,generatedAt:period.generatedAt,dueDate:period.dueDate,restrictionDate:period.restrictionDate,concept:`${account.config.concept} — periodo del ${formatDate(period.from)} al ${formatDate(period.to)}.`,value,status:"pending"});
      await insertRow("subscription_audit",{subscriptionId:account.config.subscriptionId,event:"charge_created",detail:`Cobro ${period.from} generado automáticamente.`,actor:"subscription_job"});
    }catch(error){if(!String(error).includes("23505")&&!String(error).toLowerCase().includes("duplicate"))throw error}
    account=await readRemote(accountKey);
  }
  return{...account,...evaluateSubscription(account),localMode:false};
}

export const subscriptionToday=isoBogota;
export const subscriptionAddDays=addDays;

export async function saveSubscriptionConfig(accountKey:string,changes:Partial<SubscriptionConfig>,actor:string){
  if(localMode()){const data=await readLocal(),account=data.accounts[accountKey]||data.accounts["jd-soluciones-biomedicas"];account.config={...account.config,...changes,accountKey:account.config.accountKey};account.audit.unshift({id:crypto.randomUUID(),event:"configuration_updated",detail:`Configuración actualizada por ${actor}.`,createdAt:new Date().toISOString()});await writeLocal(data);return getSubscription(account.config.accountKey)}
  const current=await readRemote(accountKey);await updateRows("subscription_accounts",`account_key=eq.${filterValue(accountKey)}`,{...changes,updatedAt:new Date()});await insertRow("subscription_audit",{subscriptionId:current.config.subscriptionId,event:"configuration_updated",detail:`Configuración actualizada por ${actor}.`,actor});return getSubscription(accountKey);
}

export async function markLocalCharge(accountKey:string,chargeId:string,status:"pending"|"paid",actor:string){
  if(!localMode())throw new Error("LOCAL_ONLY");const data=await readLocal(),account=data.accounts[accountKey]||data.accounts["jd-soluciones-biomedicas"],charge=account.charges.find(c=>c.id===chargeId);if(!charge)throw new Error("CHARGE_NOT_FOUND");charge.status=status;if(status==="paid"){charge.approvedAt=new Date().toISOString();charge.paymentMethod="Simulación local"}else{delete charge.approvedAt;delete charge.paymentMethod}account.audit.unshift({id:crypto.randomUUID(),event:status==="paid"?"payment_approved":"payment_reset",detail:`Estado local actualizado por ${actor}.`,createdAt:new Date().toISOString()});await writeLocal(data);return getSubscription(account.config.accountKey);
}

export async function subscriptionWriteAllowed(user:Record<string,unknown>,module:RestrictedModule){
  if(String(user.role)==="superowner")return{allowed:true,state:"active" as SubscriptionState};const subscription=await getSubscription(accountKeyFor(user.company));const blocked=subscription.state==="restricted"&&subscription.config.restrictedModules.includes(module);return{allowed:!blocked,state:subscription.state};
}

export async function requireSubscriptionWrite(user:Record<string,unknown>,module:RestrictedModule){const result=await subscriptionWriteAllowed(user,module);if(!result.allowed)throw new Error("SUBSCRIPTION_RESTRICTED");return result}
export const subscriptionErrorResponse=()=>Response.json({error:"Servicio temporalmente restringido por pago pendiente. Puedes consultar la información existente y gestionar el pago desde Mi suscripción.",code:"SUBSCRIPTION_RESTRICTED"},{status:402});
