import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminRole } from "@/lib/admin/session";
import { cardJourneyStages, getCardJourneyCards, isCardJourneyStage, parseCardJourneyFilters } from "@/lib/admin/card-journey";
import { formatAdminDate, parsePage, parsePeriod } from "@/lib/admin/format";
import { AdminDataTable, AdminEmptyState, AdminFilterBar, AdminPageHeader, AdminPagination, AdminStatusBadge } from "../../../components/admin-ui";
import styles from "../../../admin.module.css";
import { attributionLabel, cardJourneyPath } from "../card-journey-report";

const exactTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Yekaterinburg", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit"
});

function SelectFilter({ label, name, selected, options }: {
  label: string; name: string; selected: string | null; options: [string, string][];
}) {
  return <label className={styles.filterField}>{label}
    <select className={styles.statusSelect} name={name} defaultValue={selected ?? ""}>
      {options.map(([value, text]) => <option value={value} key={value}>{text}</option>)}
    </select>
  </label>;
}

export default async function CardJourneyCardsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireAdminRole("admin");
  const params = await searchParams;
  const { stage } = params;
  if (!isCardJourneyStage(stage)) notFound();
  const days = parsePeriod(params.days);
  const page = parsePage(params.page);
  const filters = parseCardJourneyFilters(params);
  const report = await getCardJourneyCards(days, stage, page, filters);
  const paginationParams = Object.fromEntries(
    Object.entries({ ...filters, stage, days: String(days ?? "all") }).map(([key, value]) => [key, value ?? undefined])
  );
  const title = cardJourneyStages[stage];
  return <>
    <AdminPageHeader title={title} description={days ? `Когорта за последние ${days} дней` : "Когорта за всё время"}>
      <Link className={styles.detailLink} href={`/admin/analytics?tab=funnel&days=${days ?? "all"}`}>К воронке</Link>
    </AdminPageHeader>
    {report ? <>
      <AdminFilterBar resetHref={`${cardJourneyPath}?stage=${stage}&days=${days ?? "all"}`}>
        <input type="hidden" name="stage" value={stage} />
        <SelectFilter label="Период" name="days" selected={String(days ?? "all")}
          options={[["7", "7 дней"], ["30", "30 дней"], ["90", "90 дней"], ["all", "Всё время"]]} />
        <SelectFilter label="Источник рекламы" name="source" selected={filters.source}
          options={[["", "Все"], ["direct", "Яндекс Директ"], ["unknown", "Не определён"]]} />
        <label className={styles.filterField}>Кампания
          <input type="search" name="campaign" className={styles.searchInput} defaultValue={filters.campaign ?? ""} maxLength={64} />
        </label>
        <SelectFilter label="Заполнение" name="filling" selected={filters.filling}
          options={[["", "Все"], ...(["empty", "started", "basics", "unavailable"] as const).map(key =>
            [key, cardJourneyStages[key]] as [string, string])]} />
        <SelectFilter label="Участие" name="participation" selected={filters.participation}
          options={[["", "Все"], ["external", "Есть внешние"], ["three", "Не менее трёх различимых"], ["none", "Без внешних"]]} />
        <SelectFilter label="Подтверждённая оплата" name="payment" selected={filters.payment}
          options={[["", "Все"], ["yes", "Есть"], ["no", "Нет"]]} />
        <SelectFilter label="Тип открыток" name="data" selected={filters.data}
          options={[["real", "Реальные"], ["test", "Тестовые"], ["all", "Все"]]} />
      </AdminFilterBar>
      <AdminDataTable rows={report.cards} label={title} empty="На этом этапе нет открыток." columns={[
        { key: "open", label: "Открытка", mobilePrimary: true, render: row => <>
          <Link className={styles.detailLink} href={`/admin/cards/${row.id}`}>{row.recipient_name?.trim() || `Открытка ${row.id.slice(0, 8)}`}</Link>
          {row.is_test && <AdminStatusBadge>Тестовая</AdminStatusBadge>}
        </> },
        { key: "created", label: "Создана", render: row => exactTime.format(row.created_at) },
        { key: "activity", label: "Последняя зарегистрированная активность", render: row => row.last_action_at ? formatAdminDate(row.last_action_at, true) : "Нет данных" },
        { key: "filling", label: "Заполнение", render: row => cardJourneyStages[row.filling] },
        { key: "participants", label: "Внешнее участие", render: row => row.external_submissions === null
          ? "Нет данных" : <>Поздравлений: {row.external_submissions}<span className={styles.cellSecondary}>Различимых: {row.identities ?? "нет данных"}</span></> },
        { key: "payment", label: "Подтверждённая оплата", render: row => row.paid ? "Есть" : "Нет" },
        { key: "attribution", label: "Атрибуция", render: row => <dl className={styles.journeyRowDetails}>
          <div><dt>Страница создания</dt><dd>{row.creation_path ? attributionLabel(row.creation_path) : "Не определена"}</dd></div>
          <div><dt>Первая посадочная страница</dt><dd>{row.first_landing ? attributionLabel(row.first_landing) : "Не определена"}</dd></div>
          <div><dt>Источник рекламы</dt><dd>{row.ad_source ? `${row.ad_source} · cpc` : "Не определён"}</dd></div>
          {row.ad_source && row.ad_campaign && <div><dt>Кампания</dt><dd>{row.ad_campaign}</dd></div>}
          <div><dt>Качество данных</dt><dd>{row.ad_source ? (row.ad_full_tags ? "Полные метки" : "Часть меток")
            : row.first_landing && row.legacy_first_touch ? "Только исторический первый вход"
              : row.first_landing ? "Зафиксирована посадочная" : "Нет данных об источнике"}</dd></div>
        </dl> }
      ]} />
      <p className={styles.analyticsNote}>Дата активности основана на сохранённых действиях, например отправке поздравления или открытии сбора. Правки без события в ней не учитываются.</p>
      <AdminPagination pathname={cardJourneyPath} params={paginationParams} page={page} hasNext={report.hasNext} />
    </> : <AdminEmptyState>Для списка требуется PostgreSQL.</AdminEmptyState>}
  </>;
}
