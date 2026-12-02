import Link from "next/link";
import { notFound } from "next/navigation";
import { inspectGift } from "@/lib/personal-gifts/inspection";
import { getPersonalGiftTemplate, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { AdminDetailPanel } from "../../../../components/admin-ui";
export default async function Inspection({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{view?:string}>}) {
  const {id}=await params;
  const gift=await inspectGift(id);
  if(!gift) notFound();
  const product=getPersonalGiftTemplate(gift.product_type,gift.template_version);
  if(!product) notFound();
  const path="/admin/personal-gifts/"+id+"/inspect";
  const draft=gift.draft;
  const missing=[
    !draft?.recipient?.trim() && "имя получателя",!draft?.sender?.trim() && "имя дарителя",!draft?.title?.trim() && "надпись",
    !(draft?.main?.enabled && draft.main.body?.trim()) && (draft?.notes ?? []).filter((n:{body:string})=>n.body.trim()).length<3 && "главное письмо или три послания"
  ].filter(Boolean);
  return <><Link href={"/admin/personal-gifts/"+id}>К карточке подарка</Link>
    {(await searchParams).view==="scene"?<><a href={path+"?view=scene"}>Начать просмотр заново</a>
      <iframe title="Административный просмотр подарка" style={{width:"100%",height:"85dvh",border:0}} allow="autoplay" referrerPolicy="no-referrer"
        src={personalGiftPaths.runtime(product,product.runtime.scene)+"#inspection="+id}/></>:<AdminDetailPanel title="Заполнение подарка">
      {!product.isReady(draft) && <p>Для вручения заполните {missing.join(", ")}.</p>}
      <dl>{[["Получатель",draft?.recipient],["Даритель",draft?.sender],["Надпись",draft?.title],["Атмосфера",draft?.theme],
        ["Готовность",product.isReady(draft)?"Готов":"Заполнение не завершено"],["Главное письмо",draft?.main?.enabled && draft.main.body]].map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value || "Не заполнено"}</dd></div>)}</dl>
      {Array.from({length:7},(_,i)=>{const note=draft?.notes?.find((n:{toy:number})=>n.toy===i+1);return <p key={i}><strong>Игрушка {i+1} {note?.title}</strong> {note?.body || "Не заполнено"}</p>})}
      {gift.photo_id && <figure><img src={path+"/data?photo=1"} width="240" alt="Фотография подарка"/><figcaption>Кадрирование {JSON.stringify(gift.crop)}</figcaption></figure>}
    </AdminDetailPanel>}</>;
}
