import { toys } from "@/lib/personal-gifts/snow-globe";
import styles from "../../../../admin.module.css";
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
  const scene=(await searchParams).view==="scene";
  const length=(text?:string)=>Array.from(text?.trim() ?? "").length;
  return <><nav className={styles.filters} aria-label="Административный просмотр"><strong>Административный просмотр</strong>
    <Link className={styles.actionButton} href={"/admin/personal-gifts/"+id}>К карточке подарка</Link>
    {scene && <a className={styles.actionButton} href={path+"?view=scene"}>Начать просмотр заново</a>}</nav>
    {scene ? <iframe key={id} title="Административный просмотр подарка" style={{width:"100%",height:"85dvh",border:0}} allow="autoplay" referrerPolicy="no-referrer"
        src={personalGiftPaths.runtime(product,product.runtime.scene)+"#inspection="+id}/> : <>
      <AdminDetailPanel title="Основные сведения"><dl className={styles.directionMetrics}>
        {Object.entries({"Получатель":draft?.recipient,"Даритель":draft?.sender,"Надпись":draft?.title,
          "Атмосфера":draft?.theme==="dawn"?"Зимний рассвет":draft?.theme==="evening"?"Уютный вечер":"Не выбрана",
          "Готовность":product.isReady(draft)?"Готов к вручению":"Заполнение не завершено",
          "Личная фотография":gift.photo_id?"Добавлена":"Отсутствует"}).map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{String(value || "Не заполнено")}</dd></div>)}</dl>
        {missing.length>0 && <p>Осталось заполнить — {missing.join(", ")}.</p>}
        {gift.photo_id && <figure><img src={path+"/data?photo=1"} width="240" alt="Фотография подарка"/>
          {gift.crop && <figcaption>{gift.crop.mode==="whole"?"Вся фотография":"Заполнение рамки"} · поворот {gift.crop.rotation*90}° ·
            масштаб {Math.round(gift.crop.scale*100)}% · смещение по горизонтали {Math.round(gift.crop.x*100)}%, по вертикали {Math.round(gift.crop.y*100)}%</figcaption>}</figure>}
      </AdminDetailPanel>
      <AdminDetailPanel title="Послания в игрушках"><div className={styles.detailGrid}>{toys.map((name,i)=>{
        const note=draft?.notes?.find((n:{toy:number})=>n.toy===i+1);
        return <section key={name}><img width="58" height="58" alt="" src={personalGiftPaths.runtime(product,`assets/ornament-thumb-${i+1}.webp`)}/>
          <h3>{name}</h3><span>{length(note?.body)?`Заполнено · символов: ${length(note.body)}`:"Пустая игрушка"}</span>
          {length(note?.body)>0 && <><p><strong>{note.title}</strong></p><p>{note.body}</p></>}</section>})}</div></AdminDetailPanel>
      <AdminDetailPanel title="Главное письмо">{draft?.main?.enabled && length(draft.main.body)>0 ?
        <><strong>{draft.main.title}</strong><p>{draft.main.body}</p><small>Символов: {length(draft.main.body)}</small></>:<p>Письмо отсутствует</p>}</AdminDetailPanel>
    </>}</>;
}
