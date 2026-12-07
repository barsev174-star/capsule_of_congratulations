import {calendarRange} from "@/lib/admin/report-range";
import Link from "next/link";
import { requireAdminRole } from "@/lib/admin/session";
import { getCollectiveCashPeriod, getGiftCommerceAnalytics } from "@/lib/admin/gift-commerce-analytics";
import { listPersonalGiftTemplates } from "@/lib/personal-gifts/registry";
import { GiftCommerceReport } from "./gift-commerce-report";
import { formatMoney } from "@/lib/admin/format";
import { getTelemetrySummary } from "@/lib/telemetry-repository";
import { getAcquisitionAnalytics } from "@/lib/admin/acquisition-analytics";
import { getCardAttribution, getCardJourney } from "@/lib/admin/card-journey";
import { getAdminReminderAnalytics } from "@/lib/admin/reminders";
import { parsePeriod, formatAdminDate } from "@/lib/admin/format";
import { AcquisitionReport } from "./acquisition-report";
import { CardAttributionReport, CardJourneyReport } from "./card-journey-report";
import { AdvertisingExportForm } from "./advertising-export-form";
import { AiReport } from "./ai-report";
import { AdminPeriodSwitch } from "../../components/admin-period-switch";
import { AdminDataTable, AdminDetailPanel, AdminEmptyState, AdminPageHeader, AdminStatCard, AdminStatusBadge } from "../../components/admin-ui";
import { AdminDisclosure } from "../../components/admin-disclosure";
import { AdminAnalyticsTabs } from "../../components/admin-analytics-tabs";
import { AdminCopyValue } from "../../components/admin-copy-value";
import styles from "../../admin.module.css";
const labels: Record<string,string> = { "critical.ai":"ИИ", "critical.database":"База данных", "critical.email":"Email", "critical.media":"Фото", "critical.publication":"Публикация", "client.unhandled_error":"Браузер" };
export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ period?:string;from?:string;to?:string;days?: string; tab?: string; product?: string; source?: string }> }) {
  await requireAdminRole("admin");
  const params=await searchParams, days=parsePeriod(params.days);
  const tab=["funnel","sources","reminders","ai","technical"].includes(params.tab ?? "") ? params.tab! : "funnel";
  const range=calendarRange(params.period,params.from,params.to);
  const productOptions = [["all","Все продукты"],["collective","Коллективные открытки"],["personal","Личные подарки"],
    ...listPersonalGiftTemplates().map(g=>[g.type,g.marketing.name])];
  const product = productOptions.some(([id])=>id===params.product) ? params.product! : "all";
  const direction=product==="collective" || product==="all"?product:"personal";
  const source = /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(params.source ?? "") ? params.source : undefined;
  const commerceTab = tab==="funnel" || tab==="sources";
  const calendarParams:Record<string,string> = range && params.period ? {period:params.period,from:range.from,to:range.to} : {};
  const collective = product==="all" || product==="collective";
  const [acquisition, journey, attribution, gifts, collectiveCash] = await Promise.all([
    collective && commerceTab ? getAcquisitionAnalytics(days,range) : null,
    collective && tab === "funnel" ? getCardJourney(days,range) : null,
    collective && tab === "sources" ? getCardAttribution(days,range) : null,
    commerceTab && product!=="collective" ? getGiftCommerceAnalytics(days,product==="all" || product==="personal" ? null : product,source,range) : null,
    product==="all" && tab==="funnel" ? getCollectiveCashPeriod(days,range) : null
  ]);
  const summary=tab==="ai" || tab==="technical" ? await getTelemetrySummary(days) : null;
  const reminders=tab==="reminders" ? await getAdminReminderAnalytics(days) : null;
  return <>
    <AdminPageHeader title="Аналитика" description="Бизнес-показатели и работа сервиса по темам."><AdminPeriodSwitch pathname="/admin/analytics" days={days} calendar={commerceTab?calendarParams:undefined} params={{tab,product,...(source ? {source} : {})}} /></AdminPageHeader>
    <AdminAnalyticsTabs calendar={calendarParams} tab={tab} days={days} product={product} source={source} />
    {commerceTab && <nav aria-label="Продукт" className={styles.periodSwitch}>
      {productOptions.slice(0,3).map(([id,label])=><Link aria-current={direction===id?"page":undefined} className={direction===id?styles.periodActive:undefined} key={id}
        href={"/admin/analytics?"+new URLSearchParams({...calendarParams,...(source?{source}:{}),product:id,tab,days:String(days ?? "all")})}>{label}</Link>)}
    </nav>}
    {commerceTab && !collective && <form className={styles.filters} method="get">
      {Object.entries({...calendarParams,tab,days:String(days ?? "all"),...(source?{source}:{})}).map(([name,value])=><input type="hidden" key={name} name={name} value={value}/>)}
      <label className={styles.filterField}>Личный подарок<select className={styles.statusSelect} name="product" defaultValue={product}>
        {productOptions.slice(2).map(([id,label])=><option key={id} value={id}>{id==="personal"?"Все личные подарки":label}</option>)}</select></label>
      <button className={styles.filterButton}>Выбрать продукт</button></form>}
    {tab === "funnel" && direction === "personal" && <AdvertisingExportForm
      key={`${product}:${range?.from ?? days ?? "all"}:${range?.to ?? ""}`}
      days={days} product={product} range={range} currentPeriodOnly />}
    {product==="all" && tab==="funnel" && gifts && acquisition && collectiveCash && !source && <AdminDetailPanel title="Slovesto за выбранный период">
      <div className={styles.statsGrid}>
        <AdminStatCard label="Создано" value={acquisition.totals.created+gifts.counts.created}/>
        <AdminStatCard label="Начато заполнение" value={(journey?.started ?? 0)+gifts.counts.started}/>
        <AdminStatCard label="Подтверждённые платежи" value={collectiveCash.orders+gifts.sales.orders}/>
        <AdminStatCard label="Выручка" value={formatMoney(collectiveCash.gross+gifts.cash.gross)}/>
        <AdminStatCard label="Возвраты" value={formatMoney(collectiveCash.refunds+gifts.cash.refunds)}/>
        <AdminStatCard label="Чистая выручка" value={formatMoney(collectiveCash.gross+gifts.cash.gross-collectiveCash.refunds-gifts.cash.refunds)}/>
      </div>
      <p className={styles.analyticsNote}>Визиты и готовность показаны по направлениям. Коллективные открытки и личные подарки используют разные критерии готовности и правила подсчёта визитов.</p>
    </AdminDetailPanel>}
    {gifts && <>
      <form className={styles.filters} method="get" aria-label="Источник личных подарков">
        <input type="hidden" name="tab" value={tab}/><input type="hidden" name="days" value={days ?? "all"}/><input type="hidden" name="product" value={product}/>
        {Object.entries(calendarParams).map(([name,value])=><input type="hidden" key={name} name={name} value={value}/>)}
        <label className={styles.filterField}>Источник личных подарков <input className={styles.searchInput} name="source" placeholder="Например, yandex" defaultValue={source}/></label>
        <button className={styles.filterButton}>Применить</button>
      </form>
      <GiftCommerceReport report={gifts} tab={tab} />
    </>}
    {tab === "sources" && (acquisition || gifts) && <AdvertisingExportForm
      key={`${product}:${range?.from ?? days ?? "all"}:${range?.to ?? ""}`}
      days={days} product={product} range={range} />}
    {collective && tab === "sources" && <CardAttributionReport groups={attribution} />}
    {collective && commerceTab && <AcquisitionReport report={acquisition} days={days} mode={tab}
      journey={tab === "funnel" ? <CardJourneyReport counts={journey} days={days} /> : undefined} />}
    {tab==="reminders" && <AdminDetailPanel title="Статистика напоминаний">{reminders ? <>
      <div className={`${styles.statsGrid} ${styles.compactKpis}`}><AdminStatCard label="Заявки за период" value={reminders.requests} /><AdminStatCard label="Предусмотрена отправка" value={reminders.scheduled} /><AdminStatCard label="Передано почтовому сервису" value={reminders.sent} tone="success" /><AdminStatCard label="Ожидают отправки" value={reminders.pending} tone="warning" /><AdminStatCard label="Ошибки" value={reminders.failed} tone="error" /></div>
      <p className={styles.analyticsNote}>Создание открыток после отправки пока не отслеживается.</p><AdminDisclosure><p className={styles.analyticsNote}>Когорта: заявки, созданные за выбранный период, и их состояние сейчас. Письмо о сохранении заявки учитывается отдельно от запланированного напоминания.</p>
      <p className={styles.analyticsNote}>Заявки → отправлено: {reminders.scheduled ? `${new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1}).format(reminders.sent/reminders.scheduled*100)}% от заявок с запланированной отправкой` : "Нет данных"}. Создана открытка → оплачена: связь не отслеживается.</p></AdminDisclosure><Link className={styles.detailLink} href="/admin/reminders">Открыть заявки</Link>
    </> : <AdminEmptyState>Нет данных. Требуется PostgreSQL.</AdminEmptyState>}</AdminDetailPanel>}
    {tab==="ai" && summary && <AiReport summary={summary} />}
    {tab==="technical" && summary && <>
      <div className={styles.statsGrid}><AdminStatCard label="События за период" value={summary.totalEvents} /><AdminStatCard label="Открытки с событиями" value={summary.uniqueCards} /><AdminStatCard label="Ошибки за период" value={summary.criticalErrors} tone="error" /></div>
      <AdminDetailPanel title="Последние ошибки"><AdminDataTable label="Критические ошибки" rows={summary.recentCritical} columns={[
        { key:"date",label:"Время",render:(e) => formatAdminDate(e.createdAt,true) },
        { key:"area",label:"Область",render:(e) => <AdminStatusBadge tone="error">{labels[e.event] ?? e.event}</AdminStatusBadge> },
        { key:"id",label:"ID события",render:(e) => <AdminCopyValue value={e.id} label="ID события" compact /> },
        { key:"card",label:"Открытка",render:(e) => e.cardId && /^[0-9a-f-]{36}$/i.test(e.cardId) ? <Link href={`/admin/cards/${e.cardId}`}>#{e.cardId.slice(0,8)}</Link> : "Нет связи" }
        ,{ key:"details",label:"Действие",width:"132px",render:(e) => <Link className={styles.detailLink} href={`/admin/analytics/events/${e.id}?days=${days ?? "all"}`}>Подробнее</Link> }
      ]} empty="За выбранный период ошибок нет." /><p className={styles.analyticsNote}>Исторические события за период. Состояние устранения не отслеживается.</p></AdminDetailPanel>
    </>}
    <AdminDisclosure><p className={styles.analyticsNote}>Тестовые открытки исключены из отчётов. События без связи с открыткой нельзя классифицировать как тестовые. Даты показаны по Екатеринбургу (UTC+5).</p></AdminDisclosure>
  </>;
}
