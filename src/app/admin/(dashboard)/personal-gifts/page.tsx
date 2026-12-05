import Link from "next/link";
import { cookies } from "next/headers";
import { requireAdminRole } from "@/lib/admin/session";
import { listAdminPersonalGifts } from "@/lib/admin/personal-gifts";
import { formatAdminDate, formatMoney, parsePage, parsePeriod } from "@/lib/admin/format";
import { AdminDataTable, AdminFilterBar, AdminPageHeader, AdminPagination } from "../../components/admin-ui";
import { AdminStatusBadge } from "../../components/admin-ui";
import { getPersonalGiftTemplate, listPersonalGiftTemplates } from "@/lib/personal-gifts/registry";
import { isGiftAnalyticsTest } from "@/lib/personal-gifts/analytics-test";
import { giftAnalyticsTestCookie } from "@/lib/personal-gifts/analytics-test-cookie";
import { giftAnalyticsTestMode } from "../../actions-phase2";
import styles from "../../admin.module.css";

const path = "/admin/personal-gifts";
const filters = [
  ["product", "Тип", listPersonalGiftTemplates().map(product => [product.type,product.marketing.name] as const)],
  ["days", "Период создания", [["7","7 дней"],["30","30 дней"],["90","90 дней"]]],
  ["readiness", "Заполнение", [["READY","Готов"],["INCOMPLETE","Черновик"]]],
  ["mode","Данные",[["all","Все записи"],["real","Реальные"],["test","Тестовые"]]],
  ["access","Право на вручение",[["none","Не предоставлено"],["free","Бесплатная выдача"],["paid","После оплаты"],["revoked","Отозвано"]]],
  ["payment", "Оплата", [["UNPAID","Не оплачен"],["PAID","Оплачен"],["REFUNDED","Возврат"],["REVOKED","Отозван"]]],
  ["publication", "Вручение", [["DRAFT","Черновик"],["PUBLISHED","К вручению"]]],
  ["refund", "Возвраты", [["PROCESSING","В обработке"],["SUCCEEDED","Выполнены"],["CANCELED","Отменены"]]],
  ["expiry", "Срок", [["active","Действует"],["expired","Истёк"]]]
] as const;
type Params = Partial<Record<typeof filters[number][0] | "search" | "page",string>>;
export default async function PersonalGiftsAdmin({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdminRole("admin");
  const params = await searchParams;
  const page = parsePage(params.page);
  const rows = await listAdminPersonalGifts({ ...params, days: params.days ? parsePeriod(params.days) : null, offset: (page-1)*20 });
  const test = isGiftAnalyticsTest((await cookies()).get(giftAnalyticsTestCookie)?.value);
  return <>
    <AdminPageHeader title="Личные подарки" description="Черновики, заказы и состояние вручения.">
      <form action={giftAnalyticsTestMode}>
        <button className={styles.actionButton} name="mode" value={test ? "disable" : "enable"}>
          {test ? "Завершить тест аналитики в этом браузере" : "Включить тест аналитики на 1 час"}
        </button>
      </form>
    </AdminPageHeader>
    <AdminFilterBar resetHref={path}>
      <label className={styles.filterField}>Поиск<input className={styles.searchInput} type="search" name="search" defaultValue={params.search} placeholder="ID подарка, заказа, операции или email" /></label>
      {filters.map(([name,label,options]) => <label key={name} className={styles.filterField}>{label}
        <select className={styles.statusSelect} name={name} defaultValue={params[name] || (name==="mode" ? process.env.NODE_ENV==="production"?"real":"all" : "")}>
          {name!=="mode" && <option value="">Все</option>}{options.map(([value,text]) => <option key={value} value={value}>{text}</option>)}
        </select></label>)}
    </AdminFilterBar>
    <section className={styles.panel}><AdminDataTable rows={rows.slice(0,20)} label="Личные подарки" columns={[
      { key:"id",label:"Подарок",mobilePrimary:true,render:g=><><Link href={path+"/"+g.id}>{getPersonalGiftTemplate(g.product_type,g.template_version)?.marketing.name ?? g.product_type} #{g.id.slice(0,8)}</Link><span className={styles.cellSecondary}>{g.template_version}{g.is_test && " · Тест"}</span></> },
      { key:"owner",label:"Владелец",render:g=>g.buyer_email ?? "—" },
      { key:"dates",label:"Создан / изменён",render:g=><div className={styles.noWrap}>{formatAdminDate(g.created_at,true)}<span className={styles.cellSecondary}>{formatAdminDate(g.updated_at,true)}</span></div> },
      { key:"ready",label:"Заполнение",render:g=><AdminStatusBadge tone={g.readiness==="READY"?"success":"neutral"}>{g.readiness==="READY"?"Готов":"Черновик"}</AdminStatusBadge> },
      { key:"payment",label:"Оплата",render:g=><><AdminStatusBadge tone={g.payment_status==="PAID"?"success":g.pending?"warning":"neutral"}>{g.payment_status==="UNPAID" && g.pending?"Ожидает оплаты":paymentLabels[g.payment_status] ?? g.payment_status}</AdminStatusBadge>{g.amount !== null && <span className={styles.cellSecondary}>{formatMoney(g.amount)}</span>}</> },
      { key:"access",label:"Доступ",render:g=><AdminStatusBadge tone={g.expired || g.access_revoked_at?"error":"neutral"}>{g.expired?"Истёк":g.access_revoked_at?"Отозван":g.free_granted_at?"Бесплатная выдача":g.payment_status==="PAID"?"После оплаты":"Не предоставлен"}</AdminStatusBadge> },
      { key:"publication",label:"Вручение",render:g=>g.publication_status === "PUBLISHED" ? <span className={styles.noWrap}>К вручению</span> : "Черновик" },
      { key:"opened",label:"Первое открытие",render:g=><span className={styles.noWrap}>{formatAdminDate(g.opened_at,true)}</span> },
      { key:"expiry",label:"Доступ до",render:g=><span className={styles.noWrap}>{formatAdminDate(g.expires_at,true)}{g.expired && " · Истёк"}</span> }
    ]} /></section>
    <AdminPagination pathname={path} params={params} page={page} hasNext={rows.length>20} />
  </>;
}

const paymentLabels: Record<string,string> = { UNPAID:"Не оплачен",PAID:"Оплачен",REFUNDED:"Возврат",REVOKED:"Отозван" };
