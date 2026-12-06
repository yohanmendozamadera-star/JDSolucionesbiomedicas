import { getSubscription } from "../../../../db/subscription";

export const runtime="nodejs";
export async function GET(){
  if(process.env.NODE_ENV==="production")return Response.json({error:"No disponible"},{status:404});
  const subscription=await getSubscription("jd-soluciones-biomedicas");
  return Response.json({subscription,preview:true});
}
