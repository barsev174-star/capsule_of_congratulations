import Link from "next/link";
import { analyticsLandings, cohortConversion } from "@/lib/admin/acquisition-analytics";
import {
  cardAttributionDimensions, cardJourneyStages, type CardAttributionDimension,
  type CardAttributionGroup, type CardJourneyCounts, type CardJourneyStage
} from "@/lib/admin/card-journey";
import type { AdminPeriod } from "@/lib/admin/format";
import { AdminDetailPanel } from "../../components/admin-ui";
import { AdminDisclosure } from "../../components/admin-disclosure";
import styles from "../../admin.module.css";

export const cardJourneyPath = "/admin/analytics/cards";
export const attributionLabel = (path: string) =>
  analyticsLandings.find(landing => landing.path === path)?.label ?? path;

const number = new Intl.NumberFormat("ru-RU");
const stages = Object.keys(cardJourneyStages) as CardJourneyStage[];

export function CardJourneyReport({ counts, days }: { counts: CardJourneyCounts | null; days: AdminPeriod }) {
  return <section className={`${styles.panel} ${styles.analyticsPanel}`} aria-labelledby="card-journey-title">
    <h2 id="card-journey-title" className={styles.panelTitle}>Путь открыток</h2>
    {counts ? <>
      <p className={styles.analyticsNote}>Доля от всех открыток, созданных за выбранный период. Участие и оплата считаются независимо.</p>
      <ul className={styles.journeyStages}>
        {stages.filter(stage => stage !== "unavailable" || counts.unavailable > 0).map(stage => {
          const label = cardJourneyStages[stage];
          return <li key={stage}>
            <Link className={styles.journeyStage} href={`${cardJourneyPath}?stage=${stage}&days=${days ?? "all"}`}>
              <strong>{label}</strong>
              <span className={styles.journeyAmount}>
                <strong>{number.format(counts[stage])}</strong>
                <span aria-label="Доля от созданных">{cohortConversion(counts[stage], counts.created)}</span>
                <span aria-hidden="true">›</span>
              </span>
              <span className={styles.funnelTrack} aria-hidden="true">
                <span style={{ width: `${counts.created ? counts[stage] / counts.created * 100 : 0}%` }} />
              </span>
            </Link>
          </li>;
        })}
      </ul>
      <AdminDisclosure title="Как считаются этапы">
        <p>Основа заполнена, если сохранены получатель, повод, подпись «От кого» и шаблон.</p>
        <p>Начато заполнение — есть введённые поля или добавленные материалы, а основа ещё не заполнена. Если сохранились только параметры шаблона или готовый повод без других признаков заполнения, открытка считается пустой.</p>
        <p>Участие подтверждают записи о поздравлениях. Три различимых участника — три разных сохранённых идентификатора, а не обязательно три человека. Оплату подтверждает боевое уведомление Robokassa. Тестовые открытки исключены из всех долей.</p>
        <p>Для очищенных открыток состояние основы недоступно. Сохранённые факты участия и оплаты учитываются.</p>
      </AdminDisclosure>
    </> : <p className={styles.analyticsNote}>Для отчёта требуется PostgreSQL.</p>}
  </section>;
}

export function CardAttributionReport({ groups }: { groups: CardAttributionGroup[] | null }) {
  const dimensions = Object.keys(cardAttributionDimensions) as CardAttributionDimension[];
  const ads = groups?.filter(group => group.dimension === "ad_source") ?? [];
  const total = ads.reduce((sum, group) => sum + group.count, 0);
  const known = ads.reduce((sum, group) => sum + (group.value ? group.count : 0), 0);
  return <AdminDetailPanel title="Атрибуция открыток">
    {groups?.length ? <>
      <p className={styles.analyticsNote}>Данные по открыткам, созданным за выбранный период.</p>
      <p className={styles.analyticsNote}>Рекламный источник подтверждён у <strong>{number.format(known)} из {number.format(total)} ({cohortConversion(known, total)})</strong>. Не определён у {number.format(total - known)}.</p>
      <div className={styles.attributionGrid}>
        {dimensions.map(dimension => {
          const rows = groups.filter(group => group.dimension === dimension);
          return <section key={dimension} className={styles.sourceCard} aria-label={cardAttributionDimensions[dimension]}>
            <h3 className={styles.journeySubheading}>{cardAttributionDimensions[dimension]}</h3>
            <dl className={styles.attributionValues}>
              {rows.map(({ value, count, legacy }) => <div key={value ?? "unknown"}>
                <dt>{value ? attributionLabel(value) : "Не определено"}
                  {legacy > 0 && <small className={styles.cellSecondary}>У {number.format(legacy)} сохранён только исторический первый вход.</small>}
                </dt>
                <dd>{number.format(count)}</dd>
              </div>)}
            </dl>
          </section>;
        })}
      </div>
      <p className={styles.analyticsNote}>Источником рекламы считается сохранённое рекламное касание. Если причина отсутствия данных не установлена, поле остаётся «Не определено».</p>
    </> : <p className={styles.analyticsNote}>{groups ? "В выбранной когорте нет открыток." : "Для отчёта требуется PostgreSQL."}</p>}
  </AdminDetailPanel>;
}
