import Link from "next/link";
import {revalidatePath} from "next/cache";
import {requireAdminRole} from "@/lib/admin/session";
import {recordAdminAction} from "@/lib/admin/audit";
import {listPersonalGiftTemplates,personalGiftCheckoutEnabled} from "@/lib/personal-gifts/registry";
import {withPersonalGiftTransaction} from "@/lib/personal-gifts/repository";
import {configuredProduct} from "@/lib/personal-gifts/product-settings";
import {AdminConfirmDialog} from "../../components/admin-confirm-dialog";
import {AdminDetailPanel,AdminPageHeader} from "../../components/admin-ui";
import styles from "../../admin.module.css";
async function save(form:FormData) {
  "use server";
  const session=await requireAdminRole("admin");
  const type=String(form.get("type"));
  const price=Math.round(Number(form.get("price"))*100), months=Number(form.get("months"));
  if(form.get("adminConfirmed")!=="yes" || !listPersonalGiftTemplates().some(p=>p.type===type)
    || !Number.isSafeInteger(price) || price<=0 || price>2147483647 || !Number.isInteger(months) || months<1 || months>120) return;
  const switches=["catalog","demo","creation","checkout"].map(k=>form.get(k)==="on");
  await withPersonalGiftTransaction(async db=>{
    await db.query(`INSERT INTO gift_product_settings(product_type,catalog,demo,creation,checkout,price_kopecks,retention_months) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(product_type) DO UPDATE SET catalog=excluded.catalog,demo=excluded.demo,creation=excluded.creation,checkout=excluded.checkout,
      price_kopecks=excluded.price_kopecks,retention_months=excluded.retention_months`,[type,...switches,price,months]);
    await recordAdminAction({email:session.email,objectType:"product",objectId:type,action:"gift.settings",reason:JSON.stringify({switches,price,months})},db);
  });
  revalidatePath("/admin/products");revalidatePath("/podarki");revalidatePath("/");
}
export default async function Products() {
  await requireAdminRole("admin");
  const products=await Promise.all(listPersonalGiftTemplates().map(configuredProduct));
  return <><AdminPageHeader title="Продукты"/><AdminDetailPanel title="Коллективные открытки"><Link href="/admin/templates">Шаблоны коллективных открыток</Link></AdminDetailPanel>
    {products.map(p=>p && <AdminDetailPanel key={p.type} title={p.marketing.name}><p>Личный подарок · {p.templateVersion} · {personalGiftCheckoutEnabled(p)?"Оплата доступна":p.settings?.checkout===false?"Оплата продукта отключена":"Оплата продукта разрешена. Продажи закрыты общими настройками."}</p>
      <form action={save}><input type="hidden" name="type" value={p.type}/>
        <fieldset className={styles.settingsGroup}><legend>Доступность</legend>{([["catalog","В каталоге"],["demo","Демо"],["creation","Новые подарки"],["checkout","Разрешить оплату"]] as const).map(([k,label])=><label key={k}><input type="checkbox" name={k} defaultChecked={p.settings?.[k]??true}/> {label}</label>)}</fieldset>
        <fieldset className={styles.settingsGroup}><legend>Коммерческие условия</legend><label className={styles.filterField}>Цена, ₽ <input className={styles.searchInput} name="price" type="number" step=".01" min=".01" required defaultValue={p.priceKopecks/100}/></label>
        <label className={styles.filterField}>Хранение новых подарков, мес. <input className={styles.searchInput} name="months" type="number" min="1" max="120" required defaultValue={p.settings?.months??12}/></label></fieldset>
        <AdminConfirmDialog message="Сохранить параметры продукта?" danger={false}>Сохранить</AdminConfirmDialog></form></AdminDetailPanel>)}</>;
}
