import {calendarCondition,type ReportRange} from "./report-range";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { provenLiveRobokassaSql } from "@/lib/payments/analytics";
import { analyticsLandings } from "./acquisition-analytics";
import type { AdminPeriod } from "./format";

export const cardJourneyStages = {
  created: "Создано открыток",
  empty: "Пустые черновики",
  started: "Начато заполнение",
  basics: "Заполнена основа",
  external: "С внешними участниками",
  three: "Три различимых участника",
  paid: "Оплачены",
  unavailable: "Содержимое очищено"
} as const;

export type CardJourneyStage = keyof typeof cardJourneyStages;
export type CardJourneyCounts = Record<CardJourneyStage, number>;
export const isCardJourneyStage = (value: string | undefined): value is CardJourneyStage =>
  typeof value === "string" && Object.hasOwn(cardJourneyStages, value);

const periodFilter = `c.created_at <= now()
  AND ($1::int IS NULL OR c.created_at >= now() - $1 * interval '24 hours')`;
const cohortFilter = `c.is_test = false AND ${periodFilter}`;
const hasText = (column: string) => `COALESCE(c.${column} ~ '[^[:space:]]', false)`;

// Only values with a user-editable origin count as filling. A theme, animation,
// template or preset occasion can be supplied by draft creation itself.
const journeyFacts = (filter: string) => `
WITH cohort AS MATERIALIZED (
  SELECT c.id, c.created_at, c.purged_at, c.recipient_name, c.advertising_attribution, c.is_test,
    c.first_invitation_at, c.first_external_participant_at, c.third_external_participant_at, c.collection_opened_at,
    c.collection_closed_at, c.delivered_at, c.recipient_first_opened_at, c.purged_participation_counts,
    (${["recipient_name", "occasion_text", "from_label", "template_id"].map(hasText).join(" AND ")}) AS basics,
    (${["recipient_name", "from_label", "organizer_name", "description", "signature"].map(hasText).join(" OR ")}
      OR c.event_date IS NOT NULL) AS entered
  FROM cards c WHERE ${filter}
), facts AS (
  SELECT c.id, c.created_at, c.purged_at, c.recipient_name, c.advertising_attribution, c.basics, c.is_test,
    (c.entered OR contributions.submitted_at IS NOT NULL OR media.uploaded_at IS NOT NULL) AS entered,
    (contributions.external_submissions > 0 OR
      (c.first_external_participant_at IS NOT NULL AND c.first_external_participant_at BETWEEN c.created_at AND now()) OR
      COALESCE((c.purged_participation_counts->>'externalSubmissions')::bigint, 0) > 0) AS external,
    (contributions.identities >= 3 OR
      (c.third_external_participant_at IS NOT NULL AND c.third_external_participant_at BETWEEN c.created_at AND now()) OR
      COALESCE((c.purged_participation_counts->>'identifiedParticipants')::bigint, 0) >= 3) AS three,
    CASE WHEN c.purged_at IS NULL THEN contributions.external_submissions
      ELSE (c.purged_participation_counts->>'externalSubmissions')::int END AS external_submissions,
    CASE WHEN c.purged_at IS NULL THEN contributions.identities
      ELSE (c.purged_participation_counts->>'identifiedParticipants')::int END AS identities,
    EXISTS (
      SELECT 1 FROM payment_orders o WHERE o.card_id = c.id AND o.currency = 'RUB'
        AND o.paid_at <= now() AND ${provenLiveRobokassaSql}
    ) AS paid,
    GREATEST(contributions.submitted_at, media.uploaded_at, lifecycle.last_action_at, creation.registered_at) AS last_action_at
  FROM cohort c
  CROSS JOIN LATERAL (
    SELECT max(g.created_at) AS submitted_at,
      count(*) FILTER (WHERE g.source = 'participant' AND g.join_origin_verified IS DISTINCT FROM false)::int AS external_submissions,
      count(DISTINCT NULLIF(g.participant_token_hash, ''))
        FILTER (WHERE g.source = 'participant' AND g.join_origin_verified IS DISTINCT FROM false)::int AS identities
    FROM contributions g WHERE g.card_id = c.id AND g.created_at BETWEEN c.created_at AND now()
  ) contributions
  CROSS JOIN LATERAL (
    SELECT max(m.created_at) AS uploaded_at FROM card_media_assets m
    WHERE m.card_id = c.id AND m.created_at BETWEEN c.created_at AND now()
  ) media
  LEFT JOIN LATERAL (
    SELECT t.created_at AS registered_at FROM telemetry_events t
    WHERE t.card_id = c.id::text AND t.kind = 'funnel' AND t.event = 'funnel.card_created'
      AND t.created_at BETWEEN c.created_at AND now()
    ORDER BY t.created_at LIMIT 1
  ) creation ON true
  CROSS JOIN LATERAL (
    SELECT max(action_at) AS last_action_at FROM unnest(ARRAY[
      c.first_invitation_at, c.first_external_participant_at, c.third_external_participant_at, c.collection_opened_at,
      c.collection_closed_at, c.delivered_at, c.recipient_first_opened_at
    ]) AS evidence(action_at) WHERE action_at BETWEEN c.created_at AND now()
  ) lifecycle
)`;

const stageCondition: Record<CardJourneyStage, string> = {
  created: "true",
  empty: "purged_at IS NULL AND NOT entered AND NOT basics",
  started: "purged_at IS NULL AND entered AND NOT basics",
  basics: "purged_at IS NULL AND basics",
  external: "external",
  three: "three",
  paid: "paid",
  unavailable: "purged_at IS NOT NULL"
};

export const cardJourneyCountsSql = `${journeyFacts(cohortFilter)}
SELECT ${Object.entries(stageCondition).map(([stage, condition]) =>
  `count(*) FILTER (WHERE ${condition})::int AS "${stage}"`).join(", ")}
FROM facts`;

export const cardJourneyPageSize = 20;

export async function getCardJourney(days: AdminPeriod,range?:ReportRange): Promise<CardJourneyCounts | null> {
  if (!isPostgresConfigured()) return null;
  const { rows } = await getPostgresPool().query<CardJourneyCounts>(range?cardJourneyCountsSql.replace(periodFilter,periodFilter+" AND "+calendarCondition("c.created_at",range)):cardJourneyCountsSql, [range?null:days]);
  return rows[0];
}

const landingPaths = analyticsLandings.map(({ path }) => path);
const landingTypes = analyticsLandings.map(({ id }) => id);
const creationPaths = [...landingPaths, "/create", "/manage/new"];

// These are three independent fields from the saved snapshot. Historical creation
// telemetry does not establish that its landing context was a first touch.
const attributionFields = `
  CASE WHEN advertising_attribution->>'creationPath' = ANY($2::text[])
    THEN advertising_attribution->>'creationPath' END AS creation_path,
  (SELECT path FROM unnest($3::text[], $4::text[]) AS allowed(path, type)
    WHERE path = advertising_attribution->'firstTouch'->>'landing_path'
      AND type = advertising_attribution->'firstTouch'->>'landing_type'
      AND advertising_attribution->'firstTouch'->>'at' ~
        '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$') AS first_landing,
  CASE WHEN advertising_attribution->'advertisingTouch'->>'kind' = 'tagged'
      AND advertising_attribution->'advertisingTouch'->>'utm_source' = 'yandex'
      AND advertising_attribution->'advertisingTouch'->>'utm_medium' = 'cpc' THEN 'Яндекс Директ' END AS ad_source,
  CASE WHEN advertising_attribution->'advertisingTouch'->>'direct_campaign_id' ~ '^[1-9][0-9]{0,19}$'
    THEN advertising_attribution->'advertisingTouch'->>'direct_campaign_id'
    WHEN advertising_attribution->'advertisingTouch'->>'utm_campaign' ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$'
     AND advertising_attribution->'advertisingTouch'->>'utm_campaign' !~ '[0-9]{7,}'
    THEN advertising_attribution->'advertisingTouch'->>'utm_campaign' END AS ad_campaign,
  COALESCE((advertising_attribution->'advertisingTouch'->>'direct_campaign_id' ~ '^[1-9][0-9]{0,19}$'
    AND advertising_attribution->'advertisingTouch'->>'direct_group_id' ~ '^[1-9][0-9]{0,19}$'
    AND advertising_attribution->'advertisingTouch'->>'direct_ad_id' ~ '^[1-9][0-9]{0,19}$'), false) AS ad_full_tags,
  CASE WHEN advertising_attribution->>'model' = 'legacy_first_touch'
      AND jsonb_typeof(advertising_attribution->'firstTouch') = 'object'
      AND advertising_attribution->'advertisingTouch' IS NULL THEN true ELSE false END AS legacy_first_touch`;

type CardAttributionFields = {
  creation_path: string | null;
  first_landing: string | null;
  ad_source: string | null;
  ad_campaign: string | null;
  ad_full_tags: boolean;
  legacy_first_touch: boolean;
};
export type CardJourneyRow = CardAttributionFields & {
  id: string;
  recipient_name: string | null;
  created_at: Date;
  last_action_at: Date | null;
  filling: "empty" | "started" | "basics" | "unavailable";
  external_submissions: number | null;
  identities: number | null;
  paid: boolean;
  is_test: boolean;
};

export function parseCardJourneyFilters(params: Record<string, string | undefined>) {
  return {
    data: params.data === "all" || params.data === "test" ? params.data : "real",
    source: params.source === "direct" || params.source === "unknown" ? params.source : null,
    campaign: typeof params.campaign === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(params.campaign)
      ? params.campaign : null,
    filling: ["empty", "started", "basics", "unavailable"].find(value => value === params.filling) ?? null,
    participation: ["external", "three", "none"].find(value => value === params.participation) ?? null,
    payment: params.payment === "yes" || params.payment === "no" ? params.payment : null
  };
}

export function cardJourneyCardsSql(stage: CardJourneyStage): string {
  return `${journeyFacts(`($6::text = 'all' OR c.is_test = ($6 = 'test')) AND ${periodFilter}`)},
  stage_cards AS (
    SELECT id, recipient_name, created_at, last_action_at, external_submissions, identities, paid, is_test, external, three,
      CASE WHEN purged_at IS NOT NULL THEN 'unavailable' WHEN basics THEN 'basics'
      WHEN entered THEN 'started' ELSE 'empty' END AS filling, ${attributionFields}
    FROM facts WHERE ${stageCondition[stage]}
  )
  SELECT * FROM stage_cards
  WHERE ($7::text IS NULL OR (ad_source IS NOT NULL) = ($7 = 'direct'))
    AND ($8::text IS NULL OR (ad_source IS NOT NULL AND ad_campaign = $8))
    AND ($9::text IS NULL OR filling = $9)
    AND ($10::text IS NULL OR CASE $10 WHEN 'external' THEN external WHEN 'three' THEN three
      ELSE external_submissions = 0 AND NOT external END)
    AND ($11::text IS NULL OR paid = ($11 = 'yes'))
  ORDER BY created_at DESC, id DESC LIMIT ${cardJourneyPageSize + 1} OFFSET $5::int`;
}

export async function getCardJourneyCards(days: AdminPeriod, stage: CardJourneyStage, page: number,
  filters: ReturnType<typeof parseCardJourneyFilters>) {
  if (!isPostgresConfigured()) return null;
  const { rows } = await getPostgresPool().query<CardJourneyRow>(cardJourneyCardsSql(stage), [
    days, creationPaths, landingPaths, landingTypes, (page - 1) * cardJourneyPageSize,
    filters.data, filters.source, filters.campaign, filters.filling, filters.participation, filters.payment
  ]);
  return { cards: rows.slice(0, cardJourneyPageSize), hasNext: rows.length > cardJourneyPageSize };
}

export const cardAttributionDimensions = {
  creation_path: "Страница создания",
  first_landing: "Первая посадочная страница",
  ad_source: "Источник рекламы"
} as const;

export type CardAttributionDimension = keyof typeof cardAttributionDimensions;
export type CardAttributionGroup = { dimension: CardAttributionDimension; value: string | null; count: number; legacy: number };

export const cardAttributionSql = `
WITH attribution AS (
  SELECT ${attributionFields} FROM cards c WHERE ${cohortFilter}
)
SELECT dimension, value, count(*)::int AS count,
  count(*) FILTER (WHERE dimension = 'ad_source' AND value IS NULL AND legacy_first_touch AND first_landing IS NOT NULL)::int AS legacy
FROM attribution
CROSS JOIN LATERAL (VALUES ('creation_path', creation_path), ('first_landing', first_landing),
  ('ad_source', ad_source)) AS fields(dimension, value)
GROUP BY dimension, value ORDER BY dimension, value IS NULL, count DESC, value`;

export async function getCardAttribution(days: AdminPeriod,range?:ReportRange): Promise<CardAttributionGroup[] | null> {
  if (!isPostgresConfigured()) return null;
  const { rows } = await getPostgresPool().query<CardAttributionGroup>(range?cardAttributionSql.replace(periodFilter,periodFilter+" AND "+calendarCondition("c.created_at",range)):cardAttributionSql, [
    range?null:days, creationPaths, landingPaths, landingTypes
  ]);
  return rows;
}
