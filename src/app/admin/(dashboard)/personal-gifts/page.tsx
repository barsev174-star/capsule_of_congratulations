import Link from "next/link";
import { requireAdminRole } from "@/lib/admin/session";
import { listAdminPersonalGifts } from "@/lib/admin/personal-gifts";
import { formatAdminDate, formatMoney, parsePage, parsePeriod } from "@/lib/admin/format";
import { AdminDataTable, AdminFilterBar, AdminPageHeader, AdminPagination } from "../../components/admin-ui";
import { listPersonalGiftTemplates } from "@/lib/personal-gifts/registry";
import styles from "../../admin.module.css";

const path = "/admin/personal-gifts";
const filters = [
  ["product", "Тип", listPersonalGiftTemplates().map(product => [product.type,product.marketing.name] as const)],
  ["days", "Период создания", [["7","7 дней"],["30","30 дней"],["90","90 дней"]]],
  ["readiness", "Заполнение", [["READY","Готов"],["INCOMPLETE","Черновик"]]],
  ["payment", "Оплата", [["UNPAID","Не оплачен"],["PAID","Оплачен"],["REFUNDED","Возврат"],["REVOKED","Отозван"]]],
  ["publication", "Вручение", [["DRAFT","Черновик"],["PUBLISHED","Зафиксирован"]]],
  ["refund", "Возвраты", [["PROCESSING","В обработке"],["SUCCEEDED","Выполнены"],["CANCELED","Отменены"]]],
  ["expiry", "Срок", [["active","Действует"],["expired","Истёк"]]]
] as const;
type Params = Partial<Record<typeof filters[number][0] | "search" | "page",string>>;
export default async function PersonalGiftsAdmin({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdminRole("admin");
  const params = await searchParams;
  const page = parsePage(params.page);
  const rows = await listAdminPersonalGifts({ ...params, days: params.days ? parsePeriod(params.days) : null, offset: (page-1)*20 });
  return <>
    <AdminPageHeader title="Личные подарки" description="Черновики, заказы и состояние вручения." />
    <AdminFilterBar resetHref={path}>
      <label className={styles.filterField}>Поиск<input className={styles.searchInput} type="search" name="search" defaultValue={params.search} placeholder="ID подарка, заказа, операции или email" /></label>
      {filters.map(([name,label,options]) => <label key={name} className={styles.filterField}>{label}
        <select className={styles.statusSelect} name={name} defaultValue={params[name] ?? ""}>
          <option value="">Все</option>{options.map(([value,text]) => <option key={value} value={value}>{text}</option>)}
        </select></label>)}
    </AdminFilterBar>
    <section className={styles.panel}><AdminDataTable rows={rows.slice(0,20)} label="Личные подарки" columns={[
      { key:"id",label:"Подарок",mobilePrimary:true,render:g=><><Link href={path+"/"+g.id}>{g.id}</Link><span className={styles.cellSecondary}>{g.product_type} · {g.template_version}{g.is_test && " · Тест"}</span></> },
      { key:"owner",label:"Владелец",render:g=>g.buyer_email ?? "—" },
      { key:"dates",label:"Создан / изменён",render:g=><>{formatAdminDate(g.created_at,true)}<span className={styles.cellSecondary}>{formatAdminDate(g.updated_at,true)}</span></> },
      { key:"ready",label:"Заполнение",render:g=>g.readiness === "READY" ? "Готов" : "Не завершено" },
      { key:"payment",label:"Оплата",render:g=><>{paymentLabels[g.payment_status] ?? g.payment_status}{g.amount !== null && <span className={styles.cellSecondary}>{formatMoney(g.amount)}</span>}</> },
      { key:"publication",label:"Вручение",render:g=>g.publication_status === "PUBLISHED" ? "Зафиксирован" : "Черновик" },
      { key:"opened",label:"Первое открытие",render:g=>formatAdminDate(g.opened_at,true) },
      { key:"expiry",label:"Доступ до",render:g=><>{formatAdminDate(g.expires_at,true)}{g.expired && " · Истёк"}</> }
    ]} /></section>
    <AdminPagination pathname={path} params={params} page={page} hasNext={rows.length>20} />
  </>;
}

const paymentLabels: Record<string,string> = { UNPAID:"Не оплачен",PAID:"Оплачен",REFUNDED:"Возврат",REVOKED:"Отозван" };
