import Link from "next/link";
import { requireAdminRole } from "@/lib/admin/session";
import {getPostgresPool} from "@/lib/db/postgres";
import {getCollectiveCashPeriod,getGiftCommerceAnalytics} from "@/lib/admin/gift-commerce-analytics";
import { getAdminOverview } from "@/lib/admin/overview";
import { comparePeriod, formatAdminDate, formatMoney, parsePeriod } from "@/lib/admin/format";
import { AdminEmptyState, AdminPageHeader, AdminStatCard, AdminDetailPanel, AdminStatusBadge } from "../components/admin-ui";
import { AdminPeriodSwitch } from "../components/admin-period-switch";
import { AdminDisclosure } from "../components/admin-disclosure";
import styles from "../admin.module.css";

export default async function AdminDashboardPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const session = await requireAdminRole("support");
  const days = parsePeriod((await searchParams).days);
  const report = await getAdminOverview(days, session.role);
  if (!report) return <><AdminPageHeader title="Обзор" /><AdminEmptyState>Нет данных. Для бизнес-показателей требуется платёжный реестр PostgreSQL.</AdminEmptyState></>;
  const { current, previous, total, attention } = report;
  const [gifts,cash]=session.role==="admin"?await Promise.all([getGiftCommerceAnalytics(days,null),getCollectiveCashPeriod(days)]):[null,null];
  const ops=session.role==="admin"?(await getPostgresPool().query("SELECT *,checked_at>now()-interval '36 hours' AS fresh,backup_at<now()-interval '36 hours' AS backup_stale FROM gift_resource_status")).rows[0]:null;
  const operations=session.role==="admin"?(await getPostgresPool().query(`SELECT
    (SELECT count(*)::int FROM personal_gift_facts WHERE NOT is_test) AS lifetime,
    (SELECT count(*)::int FROM personal_gift_email_deliveries d JOIN personal_gifts g ON g.id=d.gift_id
      WHERE NOT g.is_test AND (d.sent_at IS NULL OR d.sent_at<d.last_attempt_at) AND d.last_attempt_at<now()-interval '10 minutes') AS mail,
    (SELECT count(*)::int FROM payment_refunds WHERE status='PROCESSING' AND created_at<now()-interval '24 hours') AS refunds,
    (SELECT count(*)::int FROM payment_orders o WHERE o.provider_confirmed_at IS NOT NULL AND o.confirmed_payment_mode='live'
      AND o.personal_gift_reference IS NOT NULL AND o.personal_gift_id IS NULL AND o.status='PAID') AS review`)).rows[0]:null;
  const problems = [
    {count:operations?.mail??0,label:"Отправка письма о подарке не подтверждена",href:"/admin/personal-gifts"},
    {count:operations?.refunds??0,label:"Возврат в обработке более суток",href:"/admin/orders?problem=refund"},
    {count:operations?.review??0,label:"Подтверждённый платёж за удалённый подарок",href:"/admin/payments?mode=live"},
    {count:ops?.fresh && (ops.free_kib<3145728 || ops.used_percent>=90)?1:0,label:"Недостаточно места на VPS",href:"#resources"},
    {count:ops?.backup_stale?1:0,label:"Резервная копия старше 36 часов",href:"#resources"},
    { count: attention.support, label: "Новые обращения", href: "/admin/support?status=new" },
    { count: attention.reminders, label: "Ошибки отправки напоминаний", href: "/admin/reminders?status=failed" },
    { count: attention.refunds, label: "Неуспешные возвраты", href: "/admin/orders?problem=refund" },
    { count: attention.technical, label: "Ошибки публикации и медиа за 7 дней", href: "/admin/analytics?tab=technical&days=7" }
  ].filter((item) => item.count > 0);
  return <>
    <AdminPageHeader title="Обзор" description="Главное о Slovesto: открытки, оплаты и события, требующие внимания."><AdminPeriodSwitch pathname="/admin" days={days} /></AdminPageHeader>
    {gifts && cash && <AdminDetailPanel title="Все подарки Slovesto"><div className={styles.statsGrid}>
      <AdminStatCard label="Создано подарков" value={current.created+gifts.counts.created}/>
      <AdminStatCard label="Реальные продажи" value={cash.orders+gifts.sales.orders}/>
      <AdminStatCard label="Выручка до возвратов" value={formatMoney(cash.gross+gifts.sales.gross)}/>
      <AdminStatCard label="Возвраты" value={formatMoney(cash.refunds+gifts.sales.refunds)}/>
      <AdminStatCard label="Чистая выручка" value={formatMoney(cash.gross+gifts.sales.gross-cash.refunds-gifts.sales.refunds)}/>
      <AdminStatCard label="Бесплатные личные подарки в когорте" value={gifts.counts.free}/>
    </div></AdminDetailPanel>}
    {gifts && <AdminDetailPanel title="Личные подарки"><p>Создано — {gifts.counts.created} · Готово — {gifts.counts.ready} · Реальные покупки — {gifts.sales.orders} · Бесплатно — {gifts.counts.free} · Подготовлено — {gifts.counts.allPublished} · Открыто — {gifts.counts.allOpened}</p><Link href="/admin/personal-gifts">К списку подарков</Link></AdminDetailPanel>}
    <h2>Коллективные открытки</h2><div className={styles.statsGrid}>
      <AdminStatCard label="Новые открытки" value={current.created} detail={comparePeriod(current.created, previous?.created ?? null)} />
      <AdminStatCard label="Оплаченные открытки" value={current.paid ?? "Нет доступа"} detail={current.paid === null ? "Доступно администратору" : comparePeriod(current.paid, previous?.paid ?? null)} />
      <AdminStatCard label="Чистая выручка открыток" value={current.revenue === null ? "Нет доступа" : formatMoney(current.revenue)} detail={current.revenue === null ? "Доступно администратору" : comparePeriod(current.revenue, previous?.revenue ?? null)} />
      <AdminStatCard label="Активные сборы" value={current.active} detail="Открыты сейчас" />
    </div>
    <AdminDetailPanel title="Требуют внимания">{problems.length ? <ul className={styles.activityList}>{problems.map((item) => <li key={item.href}><Link href={item.href}><span>{item.label}</span><AdminStatusBadge tone="warning">{item.count}</AdminStatusBadge></Link></li>)}</ul> : <p className={styles.analyticsNote}>По проверенным данным проблем не обнаружено.</p>}</AdminDetailPanel>
    <div className={styles.twoColumns}>
      <AdminDetailPanel title="Последняя активность">{report.activity.length ? <ul className={styles.activityList}>{report.activity.map((item) => <li key={item.id}>{item.href ? <Link href={item.href}><span>{item.label}</span><time dateTime={item.date}>{formatAdminDate(item.date, true)}</time></Link> : <div className={styles.activityEntry}><span>{item.label}</span><time dateTime={item.date}>{formatAdminDate(item.date, true)}</time></div>}</li>)}</ul> : <AdminEmptyState>Значимых событий пока нет.</AdminEmptyState>}</AdminDetailPanel>
      {session.role === "admin" && <AdminDetailPanel title="Напоминания"><div className={styles.miniStats}><div className={styles.miniStat}><span>Новые заявки<br />за выбранный период</span><strong>{current.reminders}</strong></div><div className={styles.miniStat}><span>Ожидают отправки<br />сейчас</span><strong className={styles.valuewarning}>{report.remindersPending}</strong></div><Link href="/admin/reminders?status=failed" className={styles.miniStat}><span>Ошибки отправки<br />сейчас</span><strong className={styles.valueerror}>{attention.reminders}</strong></Link></div><p className={styles.analyticsNote}>Создание новых открыток после напоминания: связь не отслеживается.</p><Link href="/admin/reminders" className={styles.detailLink}>Все напоминания</Link></AdminDetailPanel>}
    </div>
    <AdminDetailPanel title="За всё время"><div className={styles.compactStats}>{operations && <span>Личные подарки: <strong>{operations.lifetime}</strong></span>}<span>Открытки: <strong>{total.cards}</strong></span><span>Поздравления: <strong>{total.greetings}</strong></span><span>Фото: <strong>{total.photos}</strong></span><span>Переданы: <strong>{total.delivered}</strong></span></div></AdminDetailPanel>
    {session.role==="admin" && <AdminDetailPanel title="Состояние VPS"><p id="resources">{!ops?.fresh?"Состояние неизвестно":ops.free_kib<3145728 || ops.used_percent>=90?"Недостаточно места":"Место в норме"}</p>
      {ops && <p>Свободно {(Number(ops.free_kib)/1048576).toFixed(2)} ГиБ · Занято {ops.used_percent}% · Проверено {formatAdminDate(ops.checked_at,true)}</p>}
      <p>Последняя успешная резервная копия — {ops?.backup_at?formatAdminDate(ops.backup_at,true):"нет данных"}</p></AdminDetailPanel>}
    <p className={styles.analyticsNote}>Время: Екатеринбург (UTC+5).</p><AdminDisclosure><p className={styles.analyticsNote}>Тестовые открытки исключены. Период: {days === null ? "всё время" : `последние ${days} дней до текущего момента`}. Время: Екатеринбург (UTC+5). Оплаченные открытки считаются один раз за период; выручка — подтверждённые боевые поступления минус завершённые возвраты по датам операций. Административный доступ не считается оплатой.</p></AdminDisclosure>
  </>;
}
