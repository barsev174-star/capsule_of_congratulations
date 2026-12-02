import {calendarCondition,type ReportRange} from "./report-range";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { BIRTHDAY_LANDING_PATH, CAREGIVER_LANDING_PATH, COLLEAGUE_LANDING_PATH, HOME_LANDING_PATH, NEW_YEAR_LANDING_PATH, TEACHER_LANDING_PATH } from "@/lib/landing-attribution";
import { homeActivityPlacements, type HomeActivityPlacement } from "@/lib/home-activity";
import { EXAMPLE_LANDING_PATH } from "@/lib/advertising/attribution";
import { provenLiveRobokassaSql } from "@/lib/payments/analytics";

export const analyticsLandings = [
  { id: "home", path: HOME_LANDING_PATH, label: "Главная" },
  { id: "example", path: EXAMPLE_LANDING_PATH, label: "Пример" },
  { id: "teacher", path: TEACHER_LANDING_PATH, label: "Учителю" },
  { id: "caregiver", path: CAREGIVER_LANDING_PATH, label: "Воспитателю" },
  { id: "colleague", path: COLLEAGUE_LANDING_PATH, label: "Коллеге" },
  { id: "birthday", path: BIRTHDAY_LANDING_PATH, label: "День рождения" },
  { id: "new-year", path: NEW_YEAR_LANDING_PATH, label: "Новый год" }
] as const;

export type AcquisitionCounts = {
  created: number;
  withGreeting: number;
  paid: number;
  delivered: number;
  opened: number;
  paidOrders: number;
  grossKopecks: number;
  refundedKopecks: number;
};
export type AcquisitionSource = AcquisitionCounts & {
  landing: string | null;
  source: string | null;
  medium: string | null;
  campaign: string | null;
};
export type LandingActivity = { landing: string; views: number; exampleClicks: number; createClicks: number };
export type HomeActionActivity = { placement: HomeActivityPlacement; exampleClicks: number; createClicks: number };
export type AcquisitionAnalytics = {
  sources: AcquisitionSource[];
  totals: AcquisitionCounts;
  landings: LandingActivity[];
  homeActions: HomeActionActivity[];
  participants: { submissions: number; identities: number; unidentifiedSubmissions: number };
};

export const emptyAcquisitionCounts = (): AcquisitionCounts => ({
  created: 0, withGreeting: 0, paid: 0, delivered: 0, opened: 0,
  paidOrders: 0, grossKopecks: 0, refundedKopecks: 0
});

export const sumAcquisitionCounts = (sources: AcquisitionCounts[]): AcquisitionCounts =>
  sources.reduce((total, row) => {
    for (const key of Object.keys(total) as Array<keyof AcquisitionCounts>) total[key] += row[key];
    return total;
  }, emptyAcquisitionCounts());

// A cohort shares one denominator. Optional steps and administrative grants make
// adjacent event counts unsuitable for conversion rates.
export const cohortConversion = (count: number, created: number): string =>
  created > 0 ? `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(count / created * 100)}%` : "—";

// All heavy aggregation stays in PostgreSQL. $1 is a bounded number of days;
// $2/$3 map the allowlisted landing types to paths without trusting client labels.
const acquisitionSqlFor=(range?:ReportRange)=>{
  const within=(column:string)=>range?calendarCondition(column,range):`${column} >= now() - ($1 * interval '1 day')`;
  return `
WITH landing_catalog AS (
  SELECT * FROM unnest($2::text[], $3::text[]) AS l(landing, path)
), cohort AS MATERIALIZED (
  SELECT id, created_at, delivered_at, recipient_first_opened_at, advertising_attribution, purged_participation_counts
  FROM cards WHERE is_test = false AND ($1::int IS NULL OR ${within('created_at')}) AND created_at <= now()
), card_facts AS (
  SELECT c.id, l.landing,
    CASE WHEN l.landing IS NOT NULL THEN COALESCE(NULLIF(left(btrim(touch.context->>'utm_source'), 100), ''),
      NULLIF(left(btrim(touch.context->>'referrer_host'), 100), '')) END AS source,
    CASE WHEN l.landing IS NOT NULL THEN NULLIF(left(btrim(touch.context->>'utm_medium'), 100), '') END AS medium,
    CASE WHEN l.landing IS NOT NULL THEN NULLIF(left(btrim(touch.context->>'utm_campaign'), 100), '') END AS campaign,
    (COALESCE((c.purged_participation_counts->>'submissions')::bigint, 0) > 0
      OR EXISTS (SELECT 1 FROM contributions g WHERE g.card_id = c.id AND g.created_at <= now())) AS with_greeting,
    c.delivered_at IS NOT NULL AND c.delivered_at <= now() AS delivered,
    c.recipient_first_opened_at IS NOT NULL AND c.recipient_first_opened_at <= now() AS opened,
    p.orders, p.gross, p.refunded
  FROM cohort c
  LEFT JOIN LATERAL (
    SELECT context FROM telemetry_events
    WHERE c.advertising_attribution IS NULL AND card_id = c.id::text AND kind = 'funnel' AND event = 'funnel.card_created'
      AND created_at <= now()
    ORDER BY created_at, id LIMIT 1
  ) t ON true
  CROSS JOIN LATERAL (
    SELECT CASE WHEN c.advertising_attribution IS NULL THEN t.context
                ELSE c.advertising_attribution->'firstTouch' END AS context
  ) touch
  LEFT JOIN landing_catalog l ON l.landing = touch.context->>'landing_type' AND l.path = touch.context->>'landing_path'
    AND COALESCE(touch.context->>'at', touch.context->>'first_touch_at') ~
      '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
  CROSS JOIN LATERAL (
    SELECT count(*) AS orders, COALESCE(sum(o.payable_amount), 0) AS gross,
      COALESCE(sum(o.total_refunded_amount), 0) AS refunded
    FROM payment_orders o
    WHERE o.card_id = c.id AND o.currency = 'RUB' AND o.paid_at <= now()
      AND ${provenLiveRobokassaSql}
  ) p
), source_groups AS (
  SELECT landing, source, medium, campaign,
    count(*) AS created, count(*) FILTER (WHERE with_greeting) AS "withGreeting",
    count(*) FILTER (WHERE orders > 0) AS paid,
    count(*) FILTER (WHERE delivered) AS delivered, count(*) FILTER (WHERE opened) AS opened,
    sum(orders) AS "paidOrders", sum(gross) AS "grossKopecks", sum(refunded) AS "refundedKopecks"
  FROM card_facts GROUP BY landing, source, medium, campaign
), landing_activity AS (
  SELECT l.landing,
    count(*) FILTER (WHERE t.event IN ('seo_landing_view', 'home_page_view', 'demo_page_view')) AS views,
    count(*) FILTER (WHERE t.event IN ('seo_example_click', 'home_example_click')) AS "exampleClicks",
    count(*) FILTER (WHERE t.event IN ('seo_create_click', 'home_create_click', 'demo_create_clicked')) AS "createClicks"
  FROM landing_catalog l LEFT JOIN telemetry_events t
    ON t.kind = 'funnel' AND (
      (l.landing = 'example' AND t.context->>'route' = l.path AND t.event IN ('demo_page_view', 'demo_create_clicked'))
      OR (t.context->>'landing_type' = l.landing AND t.context->>'landing_path' = l.path
        AND (
          (l.landing = 'home' AND t.event IN ('home_page_view', 'home_example_click', 'home_create_click'))
          OR (l.landing NOT IN ('home', 'example') AND t.event IN ('seo_landing_view', 'seo_example_click', 'seo_create_click'))
        ))
    )
    AND ($1::int IS NULL OR ${within('t.created_at')}) AND t.created_at <= now()
    AND NOT EXISTS (SELECT 1 FROM cards test WHERE test.id::text = t.card_id AND test.is_test)
  GROUP BY l.landing
), home_actions AS (
  SELECT t.context->>'placement' AS placement,
    count(*) FILTER (WHERE t.event = 'home_example_click') AS "exampleClicks",
    count(*) FILTER (WHERE t.event = 'home_create_click') AS "createClicks"
  FROM telemetry_events t
  WHERE t.kind = 'funnel' AND t.event IN ('home_example_click', 'home_create_click')
    AND t.context->>'landing_type' = 'home' AND t.context->>'landing_path' = '/'
    AND t.context->>'placement' = ANY($4::text[])
    AND ($1::int IS NULL OR ${within('t.created_at')}) AND t.created_at <= now()
    AND NOT EXISTS (SELECT 1 FROM cards test WHERE test.id::text = t.card_id AND test.is_test)
  GROUP BY t.context->>'placement'
), participants AS (
  SELECT count(*) AS submissions,
    count(DISTINCT (card_id, participant_token_hash)) FILTER (WHERE NULLIF(participant_token_hash, '') IS NOT NULL) AS identities,
    count(*) FILTER (WHERE NULLIF(participant_token_hash, '') IS NULL) AS "unidentifiedSubmissions"
  FROM contributions WHERE source = 'participant' AND join_origin_verified IS DISTINCT FROM false
    AND ($1::int IS NULL OR ${within('created_at')}) AND created_at <= now()
    AND NOT EXISTS (SELECT 1 FROM cards test WHERE test.id = contributions.card_id AND test.is_test)
)
SELECT
  COALESCE((SELECT jsonb_agg(s ORDER BY created DESC, landing NULLS LAST, source NULLS LAST, medium NULLS LAST, campaign NULLS LAST) FROM source_groups s), '[]'::jsonb) AS sources,
  (SELECT jsonb_agg(l ORDER BY landing) FROM landing_activity l) AS landings,
  COALESCE((SELECT jsonb_agg(h ORDER BY placement) FROM home_actions h), '[]'::jsonb) AS "homeActions",
  (SELECT to_jsonb(p) FROM participants p) AS participants
`;
};
export const acquisitionAnalyticsSql=acquisitionSqlFor();

export const getAcquisitionAnalytics = async (days: number | null,range?:ReportRange): Promise<AcquisitionAnalytics | null> => {
  // JSON development storage has no verified payment ledger. Do not invent zero sales.
  if (!isPostgresConfigured()) return null;
  const query=acquisitionSqlFor(range);
  const result = await getPostgresPool().query<Omit<AcquisitionAnalytics, "totals">>(query, [
    range?7:days === null || days === 30 || days === 90 ? days : 7, analyticsLandings.map((l) => l.id), analyticsLandings.map((l) => l.path), homeActivityPlacements
  ]);
  const row = result.rows[0];
  return { ...row, totals: sumAcquisitionCounts(row.sources) };
};
