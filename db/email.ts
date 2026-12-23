type EmailAttachment={filename:string;content:string};
type EmailInput={to:string|string[];subject:string;html:string;text?:string;cc?:string|string[];bcc?:string|string[];attachments?:EmailAttachment[];idempotencyKey?:string};

const list=(value?:string|string[])=>Array.isArray(value)?value:value?[value]:[];

export async function sendTransactionalEmail(input:EmailInput){
  const key=process.env.RESEND_API_KEY;if(!key)throw new Error("RESEND_NOT_CONFIGURED");
  const from=process.env.RESEND_FROM_EMAIL||"JD Soluciones Biomédicas <notificaciones@jdsolucionesbiomedicas.com>";
  const owner=process.env.OWNER_NOTIFICATION_EMAIL||"";
  const bcc=[...list(input.bcc),...(owner?[owner]:[])].filter((email,index,all)=>email&&!list(input.to).includes(email)&&all.indexOf(email)===index);
  const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{authorization:`Bearer ${key}`,"content-type":"application/json",...(input.idempotencyKey?{"Idempotency-Key":input.idempotencyKey}:{})},body:JSON.stringify({from,to:list(input.to),subject:input.subject,html:input.html,text:input.text,cc:list(input.cc),bcc,attachments:input.attachments})});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(`RESEND_${response.status}: ${data.message||"No fue posible enviar el correo."}`);return data as {id:string};
}
