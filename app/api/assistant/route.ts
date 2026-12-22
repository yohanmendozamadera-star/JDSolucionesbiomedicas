import { getSessionUser } from "../../app-auth";
import { insertRow, selectRows, updateRows } from "../../../db/supabase";
import { putFile } from "../../../db/file-storage";
import { actionSummary, cleanPayload, executeAdminAction, interpretAdmin, isAdminRequest, readAdminAction } from "./admin-actions";
import { subscriptionErrorResponse, subscriptionWriteAllowed } from "../../../db/subscription";
import { DEFAULT_SERVICE_TECHNICIAN } from "../../../lib/service-defaults";
import { calibrationTemplateForEquipment } from "../../../lib/calibration-templates";

const nullableString={type:["string","null"]},nullableInteger={type:["integer","null"]},nullableNumber={type:["number","null"]},nullableBoolean={type:["boolean","null"]};
const calibrationKeys=["base","up","down","error","tolerance","verification","reference","refUp","refDown","refError","refTolerance","refVerification"];
const purposeLabels={equipment:"equipo / hoja de vida",company:"empresa / RUT",calibration:"calibración"};
const calibrationRow={type:"object",additionalProperties:false,required:calibrationKeys,properties:Object.fromEntries(calibrationKeys.map(key=>[key,nullableString]))};
const draftKeys=["serviceType","serviceDate","startTime","endTime","clientPhone","summary","reportedFaultCode","foundFaultCode","serviceDetail","technician","serviceValue","calibrationVerified","calibrationRowCount","calibrationMeasurements","observations","receivedBy"];
const schema={type:"object",additionalProperties:false,required:["assistantReply","title","companyId","equipmentId","draft"],properties:{assistantReply:{type:"string"},title:{type:"string"},companyId:nullableInteger,equipmentId:nullableInteger,draft:{type:"object",additionalProperties:false,required:draftKeys,properties:{serviceType:nullableString,serviceDate:nullableString,startTime:nullableString,endTime:nullableString,clientPhone:nullableString,summary:nullableString,reportedFaultCode:nullableString,foundFaultCode:nullableString,serviceDetail:nullableString,technician:nullableString,serviceValue:nullableNumber,calibrationVerified:nullableBoolean,calibrationRowCount:nullableInteger,calibrationMeasurements:{type:["array","null"],items:calibrationRow,maxItems:4},observations:nullableString,receivedBy:nullableString}}}};
const imageSchema={type:"object",additionalProperties:false,required:["assistantReply","rowCount","measurements","uncertainFields"],properties:{assistantReply:{type:"string"},rowCount:{type:"integer"},measurements:{type:"array",items:calibrationRow,maxItems:4},uncertainFields:{type:"array",items:{type:"string"}}}};
const equipmentImageSchema={type:"object",additionalProperties:false,required:["assistantReply","equipmentName","brand","model","serialNumber","manufacturer","electricalInfo","requiresMetrology","confidence","uncertainFields"],properties:{assistantReply:{type:"string"},equipmentName:nullableString,brand:nullableString,model:nullableString,serialNumber:nullableString,manufacturer:nullableString,electricalInfo:nullableString,requiresMetrology:nullableBoolean,confidence:{type:"string",enum:["alta","media","baja"]},uncertainFields:{type:"array",items:{type:"string"}}}};
const companyImageSchema={type:"object",additionalProperties:false,required:["assistantReply","companyName","nit","representative","phone","email","department","municipality","address","confidence","uncertainFields"],properties:{assistantReply:{type:"string"},companyName:nullableString,nit:nullableString,representative:nullableString,phone:nullableString,email:nullableString,department:nullableString,municipality:nullableString,address:nullableString,confidence:{type:"string",enum:["alta","media","baja"]},uncertainFields:{type:"array",items:{type:"string"}}}};
const companyLookupSchema={type:"object",additionalProperties:false,required:["found","assistantReply","companyName","nit","representative","phone","email","department","municipality","status","sourceUrl"],properties:{found:{type:"boolean"},assistantReply:{type:"string"},companyName:nullableString,nit:nullableString,representative:nullableString,phone:nullableString,email:nullableString,department:nullableString,municipality:nullableString,status:nullableString,sourceUrl:nullableString}};

async function requireUser(){const user=await getSessionUser();if(!user)throw new Error("UNAUTHORIZED");return user}
const safe=(value:unknown)=>String(value??"").trim();
const safeOpenAIError=(value:unknown)=>safe(value).replace(/sk-[A-Za-z0-9_-]+/g,"[clave oculta]").slice(0,300);
const wantsDraftSave=(value:string)=>/\b(guardar?|guarda|guarde|guardalo|guárdalo)\b[\s\S]{0,35}\b(parcial|borrador)\b|\b(parcial|borrador)\b[\s\S]{0,35}\b(guardar?|guarda|guarde|guardalo|guárdalo)\b/i.test(value);
const wantsFinalize=(value:string)=>/\b(finaliza|finalizar|finalízalo|termina|terminar|completa|completar)\b[\s\S]{0,30}\b(reporte|informe)\b|\b(reporte|informe)\b[\s\S]{0,30}\b(finaliza|finalizar|finalízalo|termina|terminar)\b/i.test(value);
function requestedTitle(value:string){
  const match=value.match(/(?:cambia(?:r)?|pon(?:er)?|coloca(?:r)?|renombra(?:r)?)[\s\S]{0,25}?(?:nombre|t[ií]tulo)(?:\s+del\s+chat)?\s+(?:a|como|por)\s+["“']?(.+?)["”']?[.!?]*$/i)
    ||value.match(/(?:ponle|col[oó]cale)\s+(?:al\s+chat\s+)?(?:el\s+nombre\s+)?["“']?(.+?)["”']?[.!?]*$/i);
  return match?safe(match[1]).slice(0,100):"";
}
function reportDate(value:unknown){
  const text=safe(value),today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Bogota",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  if(!text||/^hoy$/i.test(text))return today;
  if(/^\d{4}-\d{2}-\d{2}$/.test(text))return text;
  const parts=text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);return parts?`${parts[3]}-${parts[2].padStart(2,"0")}-${parts[1].padStart(2,"0")}`:today;
}
function calibrationJson(value:unknown){
  if(!Array.isArray(value))return "{}";
  const suffixes=["base","up","down","error","tol","check","reference","ref_up","ref_down","ref_error","ref_tol","ref_check"],result:Record<string,string>={};
  value.slice(0,4).forEach((row:any,index)=>calibrationKeys.forEach((key,column)=>{const entry=safe(row?.[key]);if(entry)result[`cal_${index}_${suffixes[column]}`]=entry}));
  return JSON.stringify(result);
}
function templateMeasurements(rows:Record<string,string>[]){return rows.map(row=>({base:row.base||null,up:row.up||null,down:row.down||null,error:row.error||null,tolerance:row.tol||null,verification:row.check||null,reference:row.reference||null,refUp:row.ref_up||null,refDown:row.ref_down||null,refError:row.ref_error||null,refTolerance:row.ref_tol||null,refVerification:row.ref_check||null}))}
function fileInput(bytes:ArrayBuffer,type:string,fileName:string){
  const data=`data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  return type==="application/pdf"?{type:"input_file",filename:fileName,file_data:data}:{type:"input_image",image_url:data,detail:"high"};
}
function enqueueAdminDraft(draft:any,next:any){
  const current=draft.pendingAdminDraft;
  if(!current||current.intent===next.intent){draft.pendingAdminDraft={intent:next.intent,payload:{...(current?.payload||{}),...cleanPayload(next.payload)}};return}
  const queue=Array.isArray(draft.pendingAdminQueue)?[...draft.pendingAdminQueue]:[],index=queue.findIndex((item:any)=>item.intent===next.intent);
  if(index>=0)queue[index]={intent:next.intent,payload:{...(queue[index]?.payload||{}),...cleanPayload(next.payload)}};else queue.push(next);
  draft.pendingAdminQueue=queue;
}
function missingAdminFields(intent:string,p:any){
  const required=intent==="create_company"?[["companyName","nombre de la empresa"],["nit","NIT"],["representative","representante"],["phone","teléfono"],["email","correo"],["department","departamento"],["municipality","municipio"]]:intent==="create_equipment"?[["companyId","empresa"],["equipmentName","nombre del equipo"],["ownerName","propietario"],["location","ubicación"]]:intent==="create_expense"?[["expenseDate","fecha"],["category","categoría"],["description","descripción"],["amount","valor"]]:intent==="create_quotation"?[["companyName","empresa o cliente"],["customerNit","NIT"],["customerAddress","ubicación"],["contactName","contacto"],["phone","teléfono"],["email","correo"]]:intent==="create_collection_account"?[["companyId","empresa registrada"],["companyName","nombre de la empresa"]]:[];
  const missing=required.filter(([key])=>!p?.[key]).map(([,label])=>label);if(["create_quotation","create_collection_account"].includes(intent)&&(!Array.isArray(p?.quotationItems)||!p.quotationItems.length))missing.push("servicios o repuestos con cantidad y precio");return missing;
}
function companyTokens(value:unknown){return safe(value).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/optico|optica/g,"optica").replace(/[^a-z0-9]+/g," ").split(" ").filter(token=>token.length>2&&!['para','empresa','group','grupo'].includes(token))}
async function enrichEquipmentCompany(payload:any,content:string){
  const companies=await selectRows<Record<string,any>>("companies","select=id,name,representative,department,municipality,city&order=name.asc");
  let company=payload.companyId?companies.find(item=>Number(item.id)===Number(payload.companyId)):null;
  if(!company){const wanted=companyTokens(payload.companyName||content);if(!wanted.length)return payload;const ranked=companies.map(item=>{const tokens=companyTokens(item.name),score=wanted.filter(token=>tokens.includes(token)).length;return{company:item,score}}).sort((a,b)=>b.score-a.score),best=ranked[0];if(!best||best.score<1||best.score===(ranked[1]?.score||0))return payload;company=best.company}
  const location=[company.municipality||company.city,company.department].filter(Boolean).join(", ");return{...payload,companyId:company.id,companyName:company.name,ownerName:payload.ownerName||company.representative||company.name,location:payload.location||location};
}
async function enrichQuotationCustomer(payload:any,content:string){
  const companies=await selectRows<Record<string,any>>("companies","select=id,name,nit,representative,phone,representative_email,department,municipality,city&order=name.asc");let company=payload.companyId?companies.find(item=>Number(item.id)===Number(payload.companyId)):null;
  if(!company){const wanted=companyTokens(payload.companyName||content),ranked=companies.map(item=>{const tokens=companyTokens(item.name),score=wanted.filter(token=>tokens.includes(token)).length;return{company:item,score}}).sort((a,b)=>b.score-a.score),best=ranked[0];if(best&&best.score>0&&best.score!==(ranked[1]?.score||0))company=best.company}
  if(!company)return payload;return{...payload,companyId:company.id,companyName:company.name,customerName:payload.customerName||company.representative||company.name,customerNit:payload.customerNit||company.nit,customerAddress:payload.customerAddress||[company.municipality||company.city,company.department].filter(Boolean).join(", "),contactName:payload.contactName||company.representative||company.name,phone:payload.phone||company.phone,email:payload.email||company.representativeEmail,validDays:payload.validDays||10,tax:payload.tax??0};
}
function normalizedEquipmentName(value:unknown){return safe(value).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"")}
async function existingEquipment(payload:any){
  if(!payload.companyId||!payload.equipmentName)return null;const rows=await selectRows<Record<string,any>>("equipment",`select=*&company_id=eq.${Number(payload.companyId)}&status=neq.inactive&order=id.asc`),name=normalizedEquipmentName(payload.equipmentName),serial=normalizedEquipmentName(payload.serialNumber);
  const matches=rows.filter(item=>normalizedEquipmentName(item.name)===name&&(!serial||!normalizedEquipmentName(item.serialNumber)||normalizedEquipmentName(item.serialNumber)===serial));return matches.length===1?matches[0]:null;
}
function completedActions(draft:any){return Array.isArray(draft?.completedActions)?draft.completedActions:[]}
function rememberCompleted(draft:any,intent:string,executed:any){
  const entry={intent,id:executed.record?.id||null,code:executed.record?.code||null,name:executed.record?.name||null,message:executed.message,link:executed.link||null,completedAt:new Date().toISOString()};
  draft.completedActions=[...completedActions(draft),entry].slice(-20);return entry;
}
function completedSummary(draft:any){
  const actions=completedActions(draft);if(!actions.length)return "Todavía no he ejecutado ninguna creación o modificación en este chat.";
  return `Acciones realizadas en este chat:\n${actions.map((item:any)=>`• ${item.message}${item.link?` · Resultado: ${item.link}`:""}`).join("\n")}${draft?.workflow?.reportRequested?"\n• El reporte de servicio NO ha sido creado todavía. La solicitud y las observaciones están guardadas, pero faltan datos para poder guardarlo o finalizarlo.":""}`;
}
function asksAboutCompletedWork(content:string){
  const historyWords=/\b(?:hiciste|hicistes|creaste|registraste|ejecutaste|realizaste|acciones realizadas|acciones ejecutadas|qu[eé] hiciste|qu[eé] falta|resumen)\b/i.test(content);
  const confirmation=/[?¿]|\b(?:dime|cu[eé]ntame|confirma|confirmar|as[ií] es|es correcto|por lo que veo|nuevamente|resumen)\b/i.test(content);
  return historyWords&&confirmation;
}

async function details(id:number,user:any){
  const [conversation]=await selectRows<Record<string,any>>("assistant_conversations",`select=*&id=eq.${id}&created_by=eq.${Number(user.id)}&limit=1`);
  if(!conversation)return null;
  const messages=await selectRows<Record<string,any>>("assistant_messages",`select=*&conversation_id=eq.${id}&order=created_at.asc`);
  return{conversation,messages};
}

export async function GET(request:Request){
  try{
    const user=await requireUser(),url=new URL(request.url),id=Number(url.searchParams.get("id")||0);
    if(id){const result=await details(id,user);return result?Response.json(result):Response.json({error:"Conversación no encontrada."},{status:404})}
    const search=safe(url.searchParams.get("search")).toLowerCase();
    let conversations=await selectRows<Record<string,any>>("assistant_conversations",`select=*&created_by=eq.${Number(user.id)}&order=updated_at.desc`);
    if(search)conversations=conversations.filter(item=>[item.title,item.code,item.status].some(v=>safe(v).toLowerCase().includes(search)));
    return Response.json({conversations});
  }catch(error){return Response.json({error:error instanceof Error&&error.message==="UNAUTHORIZED"?"No autorizado":"No fue posible consultar los chats."},{status:error instanceof Error&&error.message==="UNAUTHORIZED"?401:500})}
}

async function askOpenAI(conversation:any,messages:any[],catalog:any[]){
  const key=process.env.OPENAI_API_KEY;if(!key)throw new Error("OPENAI_MISSING");
  const instructions=`Eres el asistente técnico interno de JD Soluciones Biomédicas. Tu objetivo es completar un reporte de servicio mediante una conversación natural en español colombiano. Haz una sola pregunta clara por turno cuando falten datos. Nunca inventes empresas, equipos, mediciones, fechas, horas, valores ni diagnósticos. Nunca afirmes que un equipo existe si no aparece con un ID real en el catálogo autorizado. Conserva en draft cualquier dato ya confirmado. Devuelve serviceDate siempre en formato AAAA-MM-DD; hoy en Colombia es ${reportDate("hoy")}. Si el usuario indica día y mes sin año, usa el año actual en Colombia. Los tipos permitidos son Correctivo, Preventivo, Instalación, Garantía o Diagnóstico. Respeta literalmente el tipo indicado por el usuario: si dice preventivo, nunca lo cambies a Instalación. Para finalizar son obligatorios: equipmentId, serviceType, serviceDate, startTime, endTime, technician, summary y serviceDetail. Si falta hora de inicio o de finalización debes preguntarla antes de finalizar. Las tablas de calibración de equipos parametrizados las asigna automáticamente el sistema; no preguntes cuántas filas ni solicites sus valores predeterminados. Nunca afirmes que guardaste, finalizaste o creaste un reporte: esas acciones las confirma exclusivamente el sistema. Catálogo autorizado: ${JSON.stringify(catalog)}. Borrador actual: ${JSON.stringify(conversation.draft||{})}. Devuelve únicamente el esquema solicitado.`;
  const input=messages.slice(-20).map(m=>({role:m.role==="assistant"?"assistant":"user",content:m.content}));
  const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},body:JSON.stringify({model:process.env.OPENAI_MODEL||"gpt-4o-mini",instructions,input,text:{format:{type:"json_schema",name:"service_report_turn",strict:true,schema}},max_output_tokens:1200})});
  if(!response.ok){
    const failure=await response.json().catch(()=>null);
    const code=safe(failure?.error?.code)||safe(failure?.error?.type)||`http_${response.status}`;
    const detail=safeOpenAIError(failure?.error?.message)||"Sin detalle adicional";
    console.error("OpenAI request failed",response.status,code,detail);
    throw new Error(`OPENAI_${code}|${detail}`);
  }
  const data=await response.json();const raw=data.output_text||data.output?.flatMap((item:any)=>item.content||[]).find((item:any)=>item.type==="output_text")?.text;
  if(!raw)throw new Error("OPENAI_EMPTY");return JSON.parse(raw);
}

async function readCalibrationFile(bytes:ArrayBuffer,type:string,fileName:string){
  const key=process.env.OPENAI_API_KEY;if(!key)throw new Error("OPENAI_MISSING");
  const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},body:JSON.stringify({model:process.env.OPENAI_VISION_MODEL||process.env.OPENAI_MODEL||"gpt-4o-mini",instructions:"Lee exclusivamente la tabla de verificación de calibración del archivo. Puede contener máximo 4 filas y estas 12 columnas en orden: Base, Lectura arriba, Lectura abajo, Error, Tolerancia, Verificación, Referencia, Lectura arriba de referencia, Lectura abajo de referencia, Error de referencia, Tolerancia de referencia y Verificación de referencia. Transcribe literalmente; no calcules, corrijas ni inventes. Usa null cuando una celda esté vacía o no sea legible. Indica en uncertainFields cada celda dudosa usando el formato fila N - nombre de columna. En assistantReply presenta un resumen claro y pide confirmación antes de guardar.",input:[{role:"user",content:[{type:"input_text",text:"Extrae las mediciones visibles de este archivo técnico."},fileInput(bytes,type,fileName)]}],text:{format:{type:"json_schema",name:"calibration_image_reading",strict:true,schema:imageSchema}},max_output_tokens:1600})});
  if(!response.ok){const failure=await response.json().catch(()=>null),code=safe(failure?.error?.code)||safe(failure?.error?.type)||`http_${response.status}`,detail=safeOpenAIError(failure?.error?.message)||"Sin detalle adicional";throw new Error(`OPENAI_${code}|${detail}`)}
  const data=await response.json(),raw=data.output_text||data.output?.flatMap((item:any)=>item.content||[]).find((item:any)=>item.type==="output_text")?.text;if(!raw)throw new Error("OPENAI_EMPTY");return JSON.parse(raw);
}

async function readRecordFile(bytes:ArrayBuffer,type:string,fileName:string,purpose:"equipment"|"company"){
  const key=process.env.OPENAI_API_KEY;if(!key)throw new Error("OPENAI_MISSING");
  const equipment=purpose==="equipment";
  const instructions=equipment?"Analiza exclusivamente la placa de identificación del equipo biomédico u óptico. Transcribe literalmente nombre/tipo, marca, modelo, serial, fabricante y datos eléctricos visibles. No deduzcas un serial ni inventes campos. Indica si por el tipo de equipo parece requerir control metrológico, pero usa null si no es claro. Marca los campos dudosos y resume lo encontrado para confirmación humana.":"Analiza el RUT, certificado o documento empresarial colombiano de la imagen. Extrae literalmente razón social, NIT, representante, teléfono, correo, departamento, municipio y dirección solo cuando sean visibles. No inventes ni completes información desde conocimiento general. Marca los campos dudosos y solicita los faltantes.";
  const schemaForImage=equipment?equipmentImageSchema:companyImageSchema,name=equipment?"equipment_plate_reading":"company_document_reading";
  const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},body:JSON.stringify({model:process.env.OPENAI_VISION_MODEL||process.env.OPENAI_MODEL||"gpt-4o-mini",instructions,input:[{role:"user",content:[{type:"input_text",text:equipment?"Extrae los datos de identificación de este equipo.":"Extrae los datos empresariales de este documento."},fileInput(bytes,type,fileName)]}],text:{format:{type:"json_schema",name,strict:true,schema:schemaForImage}},max_output_tokens:1400})});
  if(!response.ok){const failure=await response.json().catch(()=>null),code=safe(failure?.error?.code)||safe(failure?.error?.type)||`http_${response.status}`,detail=safeOpenAIError(failure?.error?.message)||"Sin detalle adicional";throw new Error(`OPENAI_${code}|${detail}`)}
  const data=await response.json(),raw=data.output_text||data.output?.flatMap((item:any)=>item.content||[]).find((item:any)=>item.type==="output_text")?.text;if(!raw)throw new Error("OPENAI_EMPTY");return JSON.parse(raw);
}

async function lookupCompanyByNit(nit:string){
  const key=process.env.OPENAI_API_KEY;if(!key)throw new Error("OPENAI_MISSING");
  const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},body:JSON.stringify({model:process.env.OPENAI_LOOKUP_MODEL||process.env.OPENAI_MODEL||"gpt-4o-mini",instructions:"Consulta únicamente fuentes oficiales colombianas de RUES/Confecámaras o DIAN. Busca la empresa por el NIT indicado sin inventar datos. Si una fuente no muestra un campo, devuelve null. Incluye la URL oficial principal usada. La información es una propuesta que requiere confirmación humana.",input:`Consulta el NIT ${nit} en Colombia.`,tools:[{type:"web_search"}],text:{format:{type:"json_schema",name:"company_nit_lookup",strict:true,schema:companyLookupSchema}},max_output_tokens:1200})});
  if(!response.ok){const failure=await response.json().catch(()=>null),code=safe(failure?.error?.code)||safe(failure?.error?.type)||`http_${response.status}`,detail=safeOpenAIError(failure?.error?.message)||"Sin detalle adicional";throw new Error(`OPENAI_${code}|${detail}`)}
  const data=await response.json(),raw=data.output_text||data.output?.flatMap((item:any)=>item.content||[]).find((item:any)=>item.type==="output_text")?.text;if(!raw)throw new Error("OPENAI_EMPTY");return JSON.parse(raw);
}

async function persistReport(conversation:any,draft:any,status:"pending"|"completed"){
  const equipmentId=Number(draft.equipmentId||conversation.equipmentId||0);if(!equipmentId)throw new Error("EQUIPMENT_REQUIRED");
  const [equipment]=await selectRows<Record<string,any>>("equipment",`select=*&id=eq.${equipmentId}&limit=1`);if(!equipment)throw new Error("EQUIPMENT_REQUIRED");
  const template=calibrationTemplateForEquipment(equipment.name);
  if(template){draft.calibrationVerified=true;draft.calibrationRowCount=template.rows.length;draft.calibrationMeasurements=templateMeasurements(template.rows)}
  if(status==="completed"&&(!draft.serviceType||!draft.serviceDate||!draft.startTime||!draft.endTime||!draft.summary||!draft.serviceDetail))throw new Error("REPORT_INCOMPLETE");
  if(status==="completed"&&draft.calibrationVerified&&(!draft.calibrationRowCount||!Array.isArray(draft.calibrationMeasurements)||draft.calibrationMeasurements.length<Number(draft.calibrationRowCount)))throw new Error("CALIBRATION_REQUIRED");
  const values={equipmentId,serviceType:draft.serviceType||"Pendiente",status,technician:DEFAULT_SERVICE_TECHNICIAN,summary:draft.summary||"Borrador creado desde el asistente técnico",observations:draft.observations,serviceValue:Number(draft.serviceValue||0),serviceDate:new Date(`${reportDate(draft.serviceDate)}T12:00:00-05:00`),startTime:draft.startTime,endTime:draft.endTime,clientPhone:draft.clientPhone,equipmentDescription:equipment.name,equipmentModel:equipment.model,equipmentBrand:equipment.brand,equipmentSerial:equipment.serialNumber,reportedFaultCode:draft.reportedFaultCode,foundFaultCode:draft.foundFaultCode,serviceDetail:draft.serviceDetail,calibrationVerified:Boolean(draft.calibrationVerified),calibrationMeasurements:calibrationJson(draft.calibrationMeasurements),calibrationEvidenceKey:draft.calibrationEvidenceKey,receivedBy:draft.receivedBy};
  if(conversation.reportId){const[report]=await updateRows<Record<string,any>>("service_reports",`id=eq.${Number(conversation.reportId)}`,values);if(report)return report}
  const[last]=await selectRows<{id:number}>("service_reports","select=id&order=id.desc&limit=1");return insertRow<Record<string,any>>("service_reports",{...values,code:`SR${String((last?.id??0)+1).padStart(5,"0")}`});
}

export async function POST(request:Request){
  try{
    const user=await requireUser(),multipart=request.headers.get("content-type")?.includes("multipart/form-data"),body:any=multipart?await request.formData():await request.json(),action=safe(multipart?body.get("action"):body.action),restricted=!(await subscriptionWriteAllowed(user,"assistant")).allowed;
    if(restricted&&["image","attachments","confirmCalibration","discardCalibration","confirmAdmin","cancelAdmin","save","finalize"].includes(action))return subscriptionErrorResponse();
    if(action==="create"){
      const conversation=await insertRow<Record<string,any>>("assistant_conversations",{code:`CHAT-${Date.now().toString(36).toUpperCase()}`,title:"Nuevo reporte de servicio",createdBy:Number(user.id),draft:{technician:DEFAULT_SERVICE_TECHNICIAN}});
      const greeting="Hola. Cuéntame para qué empresa y equipo realizaste el servicio; iré organizando el reporte contigo.";
      await insertRow("assistant_messages",{conversationId:conversation.id,role:"assistant",content:greeting});return Response.json({conversation,greeting},{status:201});
    }
    const id=Number(multipart?body.get("conversationId"):body.conversationId||0),result=await details(id,user);if(!result)return Response.json({error:"Conversación no encontrada."},{status:404});
    if(action==="image"||action==="attachments"){
      const uploaded=action==="image"?[body.get("image")]:body.getAll("files"),purposes=action==="image"?[safe(body.get("imagePurpose"))||"equipment"]:body.getAll("purposes").map(safe);
      const files=uploaded.filter((file:any)=>file instanceof File&&file.size) as File[];if(!files.length)return Response.json({error:"Selecciona al menos un archivo."},{status:400});if(files.length>8)return Response.json({error:"Puedes enviar máximo 8 archivos por mensaje."},{status:400});
      const allowed=new Set(["image/jpeg","image/png","image/webp","application/pdf"]),draft={...(result.conversation.draft||{})},replies:string[]=[];
      for(let index=0;index<files.length;index++){
        const file=files[index],purpose=(['equipment','company','calibration'].includes(purposes[index])?purposes[index]:"equipment") as "equipment"|"company"|"calibration";
        if(!allowed.has(file.type)||file.size>10*1024*1024)return Response.json({error:`${file.name}: usa JPG, PNG, WEBP o PDF de máximo 10 MB.`},{status:400});
        if(user.role==="technician"&&purpose==="company")throw new Error("FORBIDDEN_ADMIN_ACTION");
        const bytes=await file.arrayBuffer(),attachmentKey=`assistant/${id}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,"-")}`;await putFile(attachmentKey,bytes,file.type);
        await insertRow("assistant_messages",{conversationId:id,role:"user",content:`Archivo adjunto · ${purposeLabels[purpose]}: ${file.name}`,attachmentKey,attachmentName:file.name,attachmentContentType:file.type});
        if(purpose==="equipment"||purpose==="company"){
          const reading=await readRecordFile(bytes,file.type,file.name,purpose),next=purpose==="equipment"?{intent:"create_equipment",payload:cleanPayload({equipmentName:reading.equipmentName,brand:reading.brand||reading.manufacturer,model:reading.model,serialNumber:reading.serialNumber,requiresMetrology:reading.requiresMetrology,evidenceKey:attachmentKey,sourceNote:[reading.manufacturer,reading.electricalInfo].filter(Boolean).join(" · ")})}:{intent:"create_company",payload:cleanPayload({companyName:reading.companyName,nit:reading.nit,representative:reading.representative,phone:reading.phone,email:reading.email,department:reading.department,municipality:reading.municipality,sourceNote:reading.address})};
          enqueueAdminDraft(draft,next);const uncertain=reading.uncertainFields?.length?` Revisa: ${reading.uncertainFields.join(", ")}.`:"";replies.push(`${file.name}: ${reading.assistantReply}${uncertain}`);
        }else{
          const reading=await readCalibrationFile(bytes,file.type,file.name);draft.pendingCalibration={rowCount:Math.min(4,Math.max(0,Number(reading.rowCount||reading.measurements?.length||0))),measurements:reading.measurements||[],uncertainFields:reading.uncertainFields||[],imageKey:attachmentKey,fileName:file.name};replies.push(`${file.name}: ${reading.assistantReply}`);
        }
      }
      const reply=`Procesé ${files.length} archivo(s) dentro de este chat.\n\n${replies.join("\n\n")}`;await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,updatedAt:new Date()});return Response.json({conversation,message:reply});
    }
    if(action==="confirmCalibration"||action==="discardCalibration"){
      const pending=result.conversation.draft?.pendingCalibration;if(!pending)return Response.json({error:"No hay mediciones pendientes de confirmación."},{status:400});
      const draft={...(result.conversation.draft||{})};delete draft.pendingCalibration;
      let reply="Lectura descartada. Puedes adjuntar una nueva imagen más clara.";
      if(action==="confirmCalibration"){draft.calibrationVerified=true;draft.calibrationRowCount=pending.rowCount;draft.calibrationMeasurements=pending.measurements;draft.calibrationEvidenceKey=pending.imageKey;reply=`Confirmado. Incorporé ${pending.rowCount} fila(s) de calibración al borrador. Ahora puedes guardarlo parcialmente o continuar el reporte.`}
      await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,updatedAt:new Date()});return Response.json({conversation,message:reply});
    }
    if(action==="confirmAdmin"||action==="cancelAdmin"){
      const pending=result.conversation.draft?.pendingAction;if(!pending)return Response.json({error:"No hay una acción administrativa pendiente."},{status:400});const draft={...(result.conversation.draft||{})};delete draft.pendingAction;if(draft.pendingAdminDraft?.intent===pending.intent)delete draft.pendingAdminDraft;
      if(action==="cancelAdmin"){const reply="Acción cancelada. No se modificó ningún registro.";await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,updatedAt:new Date()});return Response.json({conversation,message:reply})}
      const executed=await executeAdminAction(pending.intent,pending.payload,user);draft.lastResultLink=executed.link||null;rememberCompleted(draft,pending.intent,executed);if(pending.intent==="create_company")draft.activeCompanyId=executed.record?.id;if(pending.intent==="create_equipment"){draft.activeEquipmentId=executed.record?.id;draft.equipmentId=executed.record?.id}const queue=Array.isArray(draft.pendingAdminQueue)?[...draft.pendingAdminQueue]:[];delete draft.pendingAdminQueue;let reply=executed.message;
      if(queue.length){const[next,...rest]=queue;if(pending.intent==="create_company"&&next.intent==="create_equipment"&&!next.payload?.companyId)next.payload={...next.payload,companyId:executed.record?.id};draft.pendingAdminDraft=next;if(rest.length)draft.pendingAdminQueue=rest;reply+="\n\nTambién conservé los datos de la siguiente operación. Continuemos sin volver a pedir lo que ya enviaste."}else if(pending.intent==="create_equipment"&&draft.workflow?.reportRequested){reply+="\n\nLa empresa y la hoja de vida ya quedaron creadas. El reporte de servicio sigue pendiente: continuaré ahora con sus datos hasta guardarlo o finalizarlo."}
      await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,updatedAt:new Date()});return Response.json({conversation,message:reply,link:executed.link,record:executed.record});
    }
    if(action==="message"){
      const content=safe(body.content);if(!content)return Response.json({error:"Escribe un mensaje."},{status:400});
      await insertRow("assistant_messages",{conversationId:id,role:"user",content});
      const memory={...(result.conversation.draft||{})};
      if(/\b(?:crear?|crea|hacer?|haz|generar?)\b[\s\S]{0,35}\b(?:reporte|informe)\b|\b(?:reporte|informe)\b[\s\S]{0,35}\b(?:crear?|hacer?|generar?)\b/i.test(content)){
        memory.workflow={...(memory.workflow||{}),reportRequested:true,...(/\b(?:tabla|calibraci[oó]n|verificaci[oó]n)\b/i.test(content)?{calibrationRequested:true}:{})};
        if(/ajustes? en la m[aá]quina/i.test(content))memory.serviceDetail=memory.serviceDetail||"Se realizaron ajustes en la máquina y se cambió el repuesto.";
        if(/cambi[oó] el repuesto/i.test(content))memory.observations=memory.observations||"Se realizaron ajustes en la máquina y se cambió el repuesto.";
        result.conversation.draft=memory;
      }
      if(memory.workflow?.calibrationRequested&&!Array.isArray(memory.calibrationMeasurements)){
        const equipmentId=Number(memory.activeEquipmentId||memory.equipmentId||result.conversation.equipmentId||0);if(equipmentId){const[equipment]=await selectRows<Record<string,any>>("equipment",`select=id,name&id=eq.${equipmentId}&limit=1`),template=calibrationTemplateForEquipment(equipment?.name);if(template){memory.calibrationVerified=true;memory.calibrationRowCount=template.rows.length;memory.calibrationMeasurements=templateMeasurements(template.rows);result.conversation.draft=memory}}
      }
      const newTitle=requestedTitle(content);
      if(newTitle){
        const reply=`Listo. El chat quedó guardado como “${newTitle}” y mantendrá este nombre.`;
        await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});
        const[conversation]=await updateRows<Record<string,any>>( "assistant_conversations",`id=eq.${id}`,{title:newTitle,draft:{...(result.conversation.draft||{}),titleLocked:true},updatedAt:new Date()});
        return Response.json({conversation,message:reply});
      }
      if(memory.pendingAction){
        const reply=`Ya tengo la empresa y los demás datos de esta operación; no necesitas repetirlos.\n\nVista previa:\n${memory.pendingAction.summary}\n\nLa información está lista. Confirma la acción desde la tarjeta lateral para crear el registro, o cancélala si deseas corregir algo.`;
        await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});
        const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft:memory,updatedAt:new Date()});
        return Response.json({conversation,message:reply});
      }
      if(/\b(?:no\s+veo|d[oó]nde\s+est[aá]|ya\s+se\s+public[oó]|se\s+cre[oó])\b[\s\S]{0,35}\b(?:informe|reporte)\b/i.test(content)){
        const reportId=Number(result.conversation.reportId||0),reply=reportId?`El reporte sí está guardado y vinculado a este chat. Puedes abrirlo aquí: /api/reports/${reportId}/pdf`:`El informe todavía NO está guardado en el sistema. Los datos están en el borrador, pero debes pedirme “finaliza el informe” para crear el registro y su PDF.`;await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});return Response.json({conversation:result.conversation,message:reply});
      }
      const requestsCalibrationTemplate=/\b(?:asigna|asignar|agrega|agregar|incluye|incluir|coloca|colocar|carga|cargar)\b[\s\S]{0,40}\b(?:tabla|calibraci[oó]n)\b|\btabla\s+de\s+calibraci[oó]n\b|\b(?:s[ií]|requiere|realiza|realizar)\b[\s\S]{0,35}\b(?:verificaci[oó]n|calibraci[oó]n)\b/i.test(content)||(Boolean(memory.calibrationVerified)&&/\b4\s+(?:filas|columnas)\b/i.test(content));
      if(requestsCalibrationTemplate){
        const equipmentId=Number(memory.activeEquipmentId||memory.equipmentId||result.conversation.equipmentId||0),pendingEquipmentName=memory.pendingAction?.payload?.equipmentName||memory.pendingAdminDraft?.payload?.equipmentName;let equipment:any=equipmentId?(await selectRows<Record<string,any>>("equipment",`select=id,code,name&id=eq.${equipmentId}&limit=1`))[0]:null;const template=calibrationTemplateForEquipment(equipment?.name||pendingEquipmentName);
        if(!template){const reply=`El equipo ${equipment?.name||`#${equipmentId}`} no tiene una plantilla de calibración parametrizada. Las plantillas disponibles corresponden a Esferómetro, Uveómetro/UVómetro, Lensómetro, Autorefractómetro y Queratómetro.`;await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});return Response.json({conversation:result.conversation,message:reply})}
        memory.calibrationVerified=true;memory.calibrationRowCount=template.rows.length;memory.calibrationMeasurements=templateMeasurements(template.rows);delete memory.pendingCalibration;
        let reply=`Tabla de calibración “${template.title}” asignada automáticamente al ${equipment?.name||pendingEquipmentName}. Cargué sus ${template.rows.length} filas y ${template.columns.length} columnas con los valores predeterminados; no necesitas dictarlos uno por uno.`,report:any=null,status="draft";
        if(wantsFinalize(content)){if(restricted)return subscriptionErrorResponse();report=await persistReport(result.conversation,memory,"completed");status="completed";memory.workflow={...(memory.workflow||{}),reportRequested:false};rememberCompleted(memory,"finalize_report",{record:report,message:`Reporte ${report.code} finalizado correctamente.`,link:`/api/reports/${report.id}/pdf`});reply+=`\n\nReporte ${report.code} finalizado correctamente. Ya aparece en el historial del equipo y su PDF incluye la tabla de calibración.`}else reply+=" Puedes pedirme un ajuste específico o continuar con el reporte.";
        await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft:memory,...(equipmentId?{equipmentId}:{}),status,...(report?{reportId:report.id}:{}),updatedAt:new Date()});return Response.json({conversation,message:reply,report});
      }
      if(asksAboutCompletedWork(content)){
        if(memory.pendingAdminDraft?.intent==="none")delete memory.pendingAdminDraft;const reply=completedSummary(memory);await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft:memory,updatedAt:new Date()});return Response.json({conversation,message:reply});
      }
      const phoneCorrection=content.match(/\b(?:cambia|corrige|actualiza|modifica)\b[\s\S]{0,25}\b(?:tel[eé]fono|celular)\b[\s\S]{0,20}?((?:\d[\s-]?){7,12})/i),lastCompany=[...completedActions(memory)].reverse().find((item:any)=>item.intent==="create_company"||item.intent==="update_company");
      if(phoneCorrection&&lastCompany?.id){
        const phone=phoneCorrection[1].replace(/\D/g,""),payload={companyId:Number(lastCompany.id),phone},summary=actionSummary("update_company",payload);memory.pendingAction={intent:"update_company",payload,summary};const reply=`Preparé la corrección sobre la empresa que acabamos de crear.\n\nVista previa:\n${summary}\n\nConfirma la actualización desde la tarjeta lateral.`;await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft:memory,updatedAt:new Date()});return Response.json({conversation,message:reply});
      }
      const nitMatch=content.match(/\b(?:nit\s*)?((?:\d[.\s-]?){7,12})(?:\s*-?\s*\d)?\b/i);
      const requestsCompanyLookup=/\b(?:consultar?|buscar?|datos?)\b[\s\S]{0,35}\b(?:nit|empresa|raz[oó]n social)\b|\b(?:crear?|registrar?)\b[\s\S]{0,25}\bempresa\b/i.test(content)&&!/\b(?:cotizaci[oó]n|cuenta de cobro|factura|gasto)\b/i.test(content);
      if(nitMatch&&requestsCompanyLookup){
        if(user.role==="technician")throw new Error("FORBIDDEN_ADMIN_ACTION");
        const nit=nitMatch[1].replace(/\D/g,""),lookup=await lookupCompanyByNit(nit),payload=cleanPayload({companyName:lookup.companyName,nit:lookup.nit||nit,representative:lookup.representative,phone:lookup.phone,email:lookup.email,department:lookup.department,municipality:lookup.municipality,sourceNote:lookup.sourceUrl}),draft={...(result.conversation.draft||{}),pendingAdminDraft:{intent:"create_company",payload}};
        const missing=[!payload.companyName&&"razón social",!payload.representative&&"representante",!payload.phone&&"teléfono",!payload.email&&"correo",!payload.department&&"departamento",!payload.municipality&&"municipio"].filter(Boolean),reply=`${lookup.assistantReply}\n\n${lookup.found?`Datos encontrados para el NIT ${nit}.`:"No pude confirmar datos oficiales para ese NIT."}${lookup.sourceUrl?`\nFuente: ${lookup.sourceUrl}`:""}${missing.length?`\nFalta completar: ${missing.join(", ")}.`:"\nLos datos están completos; dime si deseas preparar la confirmación."}`;
        await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,updatedAt:new Date()});return Response.json({conversation,message:reply});
      }
      const currentAdmin=result.conversation.draft?.pendingAdminDraft;
      if(isAdminRequest(content,currentAdmin)){
        const interpreted=await interpretAdmin(content,currentAdmin),intent=interpreted.intent==="none"?(currentAdmin?.intent||"none"):interpreted.intent,draft={...(result.conversation.draft||{})};let payload={...(currentAdmin?.payload||{}),...cleanPayload(interpreted.payload)};if(intent==="create_equipment")payload=await enrichEquipmentCompany(payload,content);if(["create_quotation","create_collection_account"].includes(intent))payload=await enrichQuotationCustomer(payload,content);
        const readResult=await readAdminAction(intent,payload,result.conversation,user);
        if(readResult){delete draft.pendingAdminDraft;draft.lastResultLink=readResult.link||null;await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:readResult.message});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,updatedAt:new Date()});return Response.json({conversation,message:readResult.message,link:readResult.link})}
        if(restricted)return subscriptionErrorResponse();
        if(intent==="none"&&!currentAdmin){delete draft.pendingAdminDraft;const ai=await askOpenAI(result.conversation,[...result.messages,{role:"user",content}],[]),reply=ai.assistantReply;await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,updatedAt:new Date()});return Response.json({conversation,message:reply})}
        if(intent==="create_equipment"){
          const existing=await existingEquipment(payload);
          if(existing){draft.activeEquipmentId=existing.id;draft.equipmentId=existing.id;draft.lastResultLink=`/api/equipment/${existing.id}/pdf`;delete draft.pendingAdminDraft;const template=calibrationTemplateForEquipment(existing.name);if(template){draft.calibrationVerified=true;draft.calibrationRowCount=template.rows.length;draft.calibrationMeasurements=templateMeasurements(template.rows)}const reply=`La hoja de vida ${existing.code} ya existe para ${payload.companyName||"esta empresa"}. No crearé otra. La usaré para continuar el informe de servicio.`;await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,equipmentId:existing.id,updatedAt:new Date()});return Response.json({conversation,message:reply,link:draft.lastResultLink})}
        }
        const missing=missingAdminFields(intent,payload),readyToConfirm=!missing.length&&intent!=="none";let reply=interpreted.assistantReply;
        if(readyToConfirm){const summary=actionSummary(intent,payload);draft.pendingAction={intent,payload,summary};delete draft.pendingAdminDraft;reply=`Ya reuní todos los datos sin perder la información anterior.\n\nVista previa:\n${summary}\n\nConfirma la acción desde la tarjeta lateral.`}else{draft.pendingAdminDraft={intent,payload};if(missing.length)reply=`Conservé los datos que ya me entregaste. Solo falta: ${missing.join(", ")}.`}
        await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,updatedAt:new Date()});return Response.json({conversation,message:reply});
      }
      const allMessages=[...result.messages,{role:"user",content}],companies=await selectRows<Record<string,any>>("companies","select=id,name,city,status&order=name.asc"),equipment=await selectRows<Record<string,any>>("equipment","select=id,company_id,name,brand,model,serial_number&order=name.asc");
      const catalog=companies.map(company=>({companyId:company.id,company:company.name,city:company.city,equipment:equipment.filter(item=>item.companyId===company.id)}));
      const ai=await askOpenAI(result.conversation,allMessages,catalog),newFields=Object.fromEntries(Object.entries(ai.draft||{}).filter(([,value])=>value!==null&&value!=="")),draft={...(result.conversation.draft||{}),...newFields,technician:DEFAULT_SERVICE_TECHNICIAN,...(ai.companyId?{companyId:ai.companyId}:{}),...(ai.equipmentId?{equipmentId:ai.equipmentId}:{})};
      let reply=ai.assistantReply,report:any=null,status="open";
      if(wantsDraftSave(content)||wantsFinalize(content)){
        if(restricted)return subscriptionErrorResponse();
        const finalizing=wantsFinalize(content),missing=[!draft.serviceType&&"tipo de servicio",!draft.serviceDate&&"fecha",!draft.startTime&&"hora de inicio",!draft.endTime&&"hora de finalización",!draft.summary&&"descripción",!draft.serviceDetail&&"detalle del servicio"].filter(Boolean);
        if(finalizing&&missing.length)reply=`Antes de finalizar necesito completar: ${missing.join(", ")}. Indícame esos datos y conservaré todo lo demás.`;
        else{report=await persistReport(result.conversation,draft,finalizing?"completed":"pending");status=finalizing?"completed":"draft";draft.workflow={...(draft.workflow||{}),reportRequested:false};rememberCompleted(draft,status==="completed"?"finalize_report":"save_report",{record:report,message:status==="completed"?`Reporte ${report.code} finalizado correctamente.`:`Borrador ${report.code} guardado correctamente.`,link:`/api/reports/${report.id}/pdf`});reply+=finalizing?`\n\nReporte ${report.code} finalizado correctamente.`:`\n\nBorrador ${report.code} guardado correctamente. Ya aparece en el historial del equipo y puedes abrir su PDF.`}
      }
      await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:reply});
      const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{title:draft.titleLocked?result.conversation.title:(ai.title||result.conversation.title),companyId:draft.companyId||result.conversation.companyId,equipmentId:draft.equipmentId||result.conversation.equipmentId,draft,...(report?{reportId:report.id}:{}),status,updatedAt:new Date()});
      return Response.json({conversation,message:reply,report});
    }
    if(action==="save"||action==="finalize"){
      const draft={...(result.conversation.draft||{}),...(body.draft||{})},report=await persistReport(result.conversation,draft,action==="finalize"?"completed":"pending");draft.workflow={...(draft.workflow||{}),reportRequested:false};rememberCompleted(draft,action==="finalize"?"finalize_report":"save_report",{record:report,message:action==="finalize"?`Reporte ${report.code} finalizado correctamente.`:`Borrador ${report.code} guardado correctamente.`,link:`/api/reports/${report.id}/pdf`});
      const[conversation]=await updateRows<Record<string,any>>("assistant_conversations",`id=eq.${id}`,{draft,reportId:report.id,status:action==="finalize"?"completed":"draft",updatedAt:new Date()});
      const message=action==="finalize"?`Reporte ${report.code} finalizado correctamente.`:`Borrador ${report.code} guardado. Puedes continuar esta conversación cuando quieras.`;
      await insertRow("assistant_messages",{conversationId:id,role:"assistant",content:message});return Response.json({conversation,report,message});
    }
    return Response.json({error:"Acción no válida."},{status:400});
  }catch(error){
    const message=error instanceof Error?error.message:"";console.error("Assistant API",message);
    if(message==="UNAUTHORIZED")return Response.json({error:"No autorizado"},{status:401});
    if(message==="OPENAI_MISSING")return Response.json({error:"La clave de OpenAI no está configurada en Netlify."},{status:503});
    if(message.startsWith("OPENAI_invalid_api_key"))return Response.json({error:"La clave de OpenAI configurada no es válida. Revisa OPENAI_API_KEY en Netlify."},{status:502});
    if(message.startsWith("OPENAI_insufficient_quota"))return Response.json({error:"La cuenta de la API de OpenAI no tiene saldo disponible. Debes activar la facturación o agregar crédito en OpenAI Platform."},{status:502});
    if(message.startsWith("OPENAI_model_not_found"))return Response.json({error:"El modelo configurado no está disponible para esta clave. Revisa OPENAI_MODEL en Netlify o elimínala para usar el modelo compatible predeterminado."},{status:502});
    if(message.startsWith("OPENAI_")){const[code,detail]=message.slice(7).split("|",2);return Response.json({error:`OpenAI rechazó la solicitud (${code}): ${detail||"sin detalle"}`},{status:502});}
    if(message==="EQUIPMENT_REQUIRED")return Response.json({error:"Antes de guardar, identifica claramente la empresa y el equipo en la conversación."},{status:400});
    if(message==="REPORT_INCOMPLETE")return Response.json({error:"Faltan datos obligatorios. Continúa conversando hasta completar equipo, tipo, fecha, hora de inicio, hora de finalización, técnico, falla y detalle."},{status:400});
    if(message==="CALIBRATION_REQUIRED")return Response.json({error:"La verificación de calibración está marcada como Sí, pero faltan las filas de medición. Continúa el chat y registra cada medición antes de finalizar."},{status:400});
    if(message==="DUPLICATE_COMPANY")return Response.json({error:"Ya existe una empresa con ese nombre o NIT."},{status:409});
    if(message==="COMPANY_REQUIRED")return Response.json({error:"No se encontró la empresa indicada."},{status:400});
    if(message==="QUOTATION_ITEMS_REQUIRED")return Response.json({error:"Agrega al menos un producto o servicio con cantidad y precio antes de crear la cotización."},{status:400});
    if(message==="COMPANY_UPDATE_REQUIRED")return Response.json({error:"Indica al menos un dato de la empresa que deba cambiar."},{status:400});
    if(message==="QUOTATION_REQUIRED")return Response.json({error:"No se encontró la cotización indicada."},{status:400});
    if(message==="QUOTATION_ITEMS_REQUIRED")return Response.json({error:"La cotización debe conservar al menos un producto o servicio."},{status:400});
    if(message==="FORBIDDEN_ADMIN_ACTION")return Response.json({error:"Tu perfil técnico puede gestionar reportes, pero esta operación administrativa requiere perfil de propietario o administrador."},{status:403});
    return Response.json({error:"No fue posible procesar el asistente técnico."},{status:500});
  }
}
