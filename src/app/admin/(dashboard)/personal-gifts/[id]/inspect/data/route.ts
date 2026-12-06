import { inspectGift } from "@/lib/personal-gifts/inspection";
import { getPersonalGiftPhoto } from "@/lib/personal-gifts/repository";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  const gift=await inspectGift((await params).id);
  const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
  if(!gift) return new Response(null,{status:404,headers});
  if(new URL(request.url).searchParams.has("photo")) {
    const photo=gift.photo_id && await getPersonalGiftPhoto(gift.photo_id, gift.id);
    return photo?new Response(new Uint8Array(photo.file_bytes),{headers:{...headers,"Content-Type":photo.mime_type}}):new Response(null,{status:404,headers});
  }
  return Response.json({id:gift.id,draft:gift.draft,photo:gift.photo_id?{crop:gift.crop}:null},{headers});
}
