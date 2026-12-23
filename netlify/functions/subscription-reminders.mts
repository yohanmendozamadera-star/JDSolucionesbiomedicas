import { processSubscriptionNotifications } from "../../db/subscription-jobs";

export default async()=>{
  const result=await processSubscriptionNotifications();console.log("subscription-reminders",JSON.stringify(result));
  return new Response(JSON.stringify(result),{headers:{"content-type":"application/json"}});
};
