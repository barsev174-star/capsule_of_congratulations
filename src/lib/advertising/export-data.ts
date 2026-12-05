import { getPostgresPool } from "@/lib/db/postgres";
import { analyticsLandings } from "@/lib/admin/acquisition-analytics";
import { provenLiveRobokassaSql } from "@/lib/payments/analytics";
import { maxExportCards, type ExportRange } from "./export-range";
import { giftAdvertisingExportSql, type GiftAdvertisingExport } from "./export-gifts";

type Counts = {
  created: number;
  with_participant: number;
  activated: number;
  paid: number;
  gross: number;
};

export type AdvertisingExportData = {
  as_of: string;
  start_at: string | null;
  end_at: string;
  overflow: boolean;
  campaigns: (Counts & {
    day: string;
    source: string;
    medium: string;
    campaign: string | null;
    campaign_id: string | null;
    group_id: string | null;
    ad_id: string | null;
    model: string;
    refunded: number;
    paid_orders: number;
    median_hours: number | null;
    median_sample: number;
  })[];
  pages: (Counts & {
    day: string | null;
    path: string | null;
    views: number;
    examples: number;
    creates: number;
  })[];
  cards: {
    id: string;
    created_at: string;
    path: string | null;
    source: string | null;
    medium: string | null;
    campaign_id: string | null;
    group_id: string | null;
    ad_id: string | null;
    template_id: string | null;
    template_theme: string | null;
    occasion: string | null;
    collection_opened_at: string | null;
    first_invitation_at: string | null;
    first_external_participant_at: string | null;
    third_external_participant_at: string | null;
    checkout_at: string | null;
    paid_at: string | null;
    last_refund_at: string | null;
    delivered_at: string | null;
    recipient_first_opened_at: string | null;
    submissions: number | null;
    external: number | null;
    manual: number | null;
    identities: number | null;
    missing_id: number | null;
    legacy_external: number | null;
    participation_status: "current" | "purged_summary" | "purged_unavailable";
    paid_orders: number;
    gross: number;
    refunded: number;
    quality: string;
  }[];
  quality: {
    created: number;
    test_cards: number;
    known_source: number;
    unknown_source: number;
    incomplete_tags: number;
    complete_tags: number;
    missing_first_touch: number;
    missing_id: number;
    unknown_participation: number;
    proven_orders: number;
    unknown_mode_orders: number;
    test_orders: number;
  };
};

export class AdvertisingExportLimitError extends Error {}

const exportBounds = `bounds AS (
  SELECT now() AS as_of, $1::text AS zone,
    CASE WHEN $2::date IS NOT NULL THEN $2::date::timestamp AT TIME ZONE $1
         WHEN $4::int IS NOT NULL THEN now() - $4::int * interval '24 hours' END AS start_at,
    CASE WHEN $3::date IS NOT NULL THEN ($3::date + 1)::timestamp AT TIME ZONE $1 ELSE now() END AS end_at
)`;

// Campaigns select by touch date. All card/participant rows and page-cohort
// results select by creation date. Outcomes in both cohorts run to the snapshot.
export const advertisingExportSql = `
WITH ${exportBounds}, landings AS (
  SELECT * FROM unnest($5::text[], $6::text[]) AS l(landing, path)
), scope AS MATERIALIZED (
  SELECT c.id, c.created_at, c.is_test, c.purged_at, c.purged_participation_counts,
    c.template_id, c.template_theme, c.occasion, c.collection_opened_at, c.first_invitation_at,
    c.first_external_participant_at, c.third_external_participant_at, c.delivered_at, c.recipient_first_opened_at,
    c.advertising_attribution, a.touch AS ad, a.at AS ad_at,
    c.created_at < b.end_at AS in_creation_period,
    COALESCE(a.at < b.end_at AND (b.start_at IS NULL OR a.at >= b.start_at), false) AS in_campaign_period
  FROM cards c CROSS JOIN bounds b
  LEFT JOIN LATERAL (
    SELECT t AS touch, CASE WHEN t->>'at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
      THEN (t->>'at')::timestamptz END AS at
    FROM (SELECT c.advertising_attribution->'advertisingTouch' AS t) parsed
    WHERE t IS NULL OR (t->>'utm_source' = 'yandex' AND t->>'utm_medium' = 'cpc')
  ) a ON a.at IS NULL OR (a.at <= c.created_at AND a.at >= c.created_at - interval '365 days')
  WHERE c.created_at <= b.as_of AND (b.start_at IS NULL OR c.created_at >= b.start_at)
    AND (c.created_at < b.end_at OR (NOT c.is_test AND c.created_at < b.end_at + interval '366 days'
      AND a.at < b.end_at AND (b.start_at IS NULL OR a.at >= b.start_at)))
  LIMIT ($7::int + 1)
), facts AS MATERIALIZED (
  SELECT c.id, c.created_at, c.template_id, c.template_theme, c.occasion, l.path,
    c.in_creation_period, c.in_campaign_period, c.ad_at,
    CASE WHEN l.path IS NOT NULL THEN NULLIF(touch.first->>'utm_source', '') END AS source,
    CASE WHEN l.path IS NOT NULL THEN NULLIF(touch.first->>'utm_medium', '') END AS medium,
    c.ad->>'utm_campaign' AS campaign, c.ad->>'direct_campaign_id' AS campaign_id,
    c.ad->>'direct_group_id' AS group_id, c.ad->>'direct_ad_id' AS ad_id,
    CASE WHEN c.ad_at IS NOT NULL
      THEN CASE WHEN c.ad->>'direct_campaign_id' ~ '^[1-9][0-9]{0,19}$'
                  AND c.ad->>'direct_group_id' ~ '^[1-9][0-9]{0,19}$'
                  AND c.ad->>'direct_ad_id' ~ '^[1-9][0-9]{0,19}$' THEN 'complete_tags' ELSE 'partial' END
      WHEN l.path IS NOT NULL THEN 'first_touch_only' ELSE 'unknown' END AS quality,
    c.collection_opened_at, c.first_invitation_at, c.first_external_participant_at,
    c.third_external_participant_at, c.delivered_at, c.recipient_first_opened_at,
    p.checkout_at, p.paid_at, p.last_refund_at, p.paid_orders, p.gross, p.refunded, p.unknown_orders, p.test_orders,
    CASE WHEN c.purged_at IS NULL THEN 'current'
         WHEN c.purged_participation_counts IS NOT NULL THEN 'purged_summary' ELSE 'purged_unavailable' END AS participation_status,
    (CASE WHEN c.purged_at IS NULL THEN g.submissions ELSE (c.purged_participation_counts->>'submissions')::int END) AS submissions,
    (CASE WHEN c.purged_at IS NULL THEN g.external ELSE (c.purged_participation_counts->>'externalSubmissions')::int END) AS external,
    (CASE WHEN c.purged_at IS NULL THEN g.manual ELSE (c.purged_participation_counts->>'manualSubmissions')::int END) AS manual,
    (CASE WHEN c.purged_at IS NULL THEN g.identities ELSE (c.purged_participation_counts->>'identifiedParticipants')::int END) AS identities,
    (CASE WHEN c.purged_at IS NULL THEN g.missing_id ELSE (c.purged_participation_counts->>'missingParticipantId')::int END) AS missing_id,
    (CASE WHEN c.purged_at IS NULL THEN g.legacy_external ELSE (c.purged_participation_counts->>'legacyExternalSubmissions')::int END) AS legacy_external
  FROM scope c
  CROSS JOIN LATERAL (SELECT c.advertising_attribution->'firstTouch' AS first) touch
  LEFT JOIN landings l ON l.landing = touch.first->>'landing_type' AND l.path = touch.first->>'landing_path'
  LEFT JOIN LATERAL (
    SELECT count(*) AS submissions, count(*) FILTER (WHERE external) AS external,
      count(*) FILTER (WHERE source = 'manual') AS manual,
      count(DISTINCT participant_id) FILTER (WHERE external) AS identities,
      count(*) FILTER (WHERE external AND participant_id IS NULL) AS missing_id,
      count(*) FILTER (WHERE source = 'participant' AND join_origin_verified IS NULL) AS legacy_external
    FROM (
      SELECT source, join_origin_verified, NULLIF(participant_token_hash, '') AS participant_id,
        source = 'participant' AND join_origin_verified IS DISTINCT FROM false AS external
      FROM contributions WHERE card_id = c.id AND created_at <= now()
    ) submissions
    WHERE c.purged_at IS NULL
  ) g ON true
  CROSS JOIN LATERAL (
    SELECT min(a.created_at) FILTER (WHERE a.created_at <= now()) AS checkout_at,
      min(COALESCE(o.provider_confirmed_at, o.paid_at)) FILTER (WHERE v.proven) AS paid_at,
      count(*) FILTER (WHERE v.proven) AS paid_orders,
      COALESCE(sum(o.payable_amount) FILTER (WHERE v.proven), 0) AS gross,
      COALESCE(sum(r.refunded) FILTER (WHERE v.proven), 0) AS refunded,
      max(r.last_at) FILTER (WHERE v.proven) AS last_refund_at,
      count(*) FILTER (WHERE o.paid_at <= now() AND o.confirmed_payment_mode = 'test') AS test_orders,
      count(*) FILTER (WHERE o.paid_at <= now()
        AND o.confirmed_payment_mode IS DISTINCT FROM 'test' AND v.proven IS NOT TRUE) AS unknown_orders
    FROM payment_orders o
    CROSS JOIN LATERAL (SELECT o.paid_at <= now() AND ${provenLiveRobokassaSql} AS proven) v
    LEFT JOIN LATERAL (
      SELECT min(created_at) AS created_at FROM payment_attempts a
      WHERE a.order_id = o.id AND a.provider = 'robokassa'
        AND COALESCE(a.checkout_mode, o.confirmed_payment_mode,
          robokassa_legacy_payment_mode(a.confirmation_url, NULL, NULL)) = 'live'
    ) a ON true
    LEFT JOIN LATERAL (
      SELECT sum(r.amount) AS refunded, max(r.completed_at) AS last_at FROM payment_refunds r
      WHERE v.proven AND r.order_id = o.id AND r.status = 'SUCCEEDED' AND r.completed_at <= now()
    ) r ON true
    WHERE o.card_id = c.id AND o.currency = 'RUB'
  ) p
  WHERE NOT c.is_test AND (SELECT count(*) FROM scope) <= $7
), campaigns AS (
  SELECT to_char(f.ad_at AT TIME ZONE b.zone, 'YYYY-MM-DD') AS day,
    'yandex' AS source, 'cpc' AS medium, 'last_tagged_direct' AS model,
    CASE WHEN count(DISTINCT campaign) = 1 THEN min(campaign) END AS campaign,
    campaign_id, group_id, ad_id, count(*) AS created,
    count(*) FILTER (WHERE first_external_participant_at <= b.as_of) AS with_participant,
    count(*) FILTER (WHERE third_external_participant_at <= b.as_of) AS activated,
    count(*) FILTER (WHERE paid_orders > 0) AS paid, sum(paid_orders) AS paid_orders,
    sum(gross) AS gross, sum(refunded) AS refunded,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (paid_at - created_at)) / 3600)
      FILTER (WHERE paid_at >= created_at) AS median_hours,
    count(*) FILTER (WHERE paid_at >= created_at) AS median_sample
  FROM facts f CROSS JOIN bounds b
  WHERE f.in_campaign_period
  GROUP BY day, campaign_id, group_id, ad_id, CASE WHEN campaign_id IS NULL THEN f.campaign END
), activity AS (
  SELECT to_char(t.created_at AT TIME ZONE b.zone, 'YYYY-MM-DD') AS day, l.path,
    count(*) FILTER (WHERE t.event IN ('home_page_view', 'seo_landing_view', 'demo_page_view')) AS views,
    count(*) FILTER (WHERE t.event IN ('home_example_click', 'seo_example_click')) AS examples,
    count(*) FILTER (WHERE t.event IN ('home_create_click', 'seo_create_click', 'demo_create_clicked')) AS creates
  FROM telemetry_events t CROSS JOIN bounds b
  JOIN landings l ON (
    (l.landing = 'example' AND t.context->>'route' = l.path AND t.event IN ('demo_page_view', 'demo_create_clicked'))
    OR (t.context->>'landing_path' = l.path AND t.context->>'landing_type' = l.landing AND (
      (l.landing = 'home' AND t.event IN ('home_page_view', 'home_example_click', 'home_create_click'))
      OR (l.landing NOT IN ('home', 'example') AND t.event IN ('seo_landing_view', 'seo_example_click', 'seo_create_click'))
    ))
  )
  WHERE t.kind = 'funnel' AND t.created_at <= b.as_of AND t.created_at < b.end_at
    AND (b.start_at IS NULL OR t.created_at >= b.start_at)
    AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.id::text = t.card_id AND c.is_test)
    AND (SELECT count(*) FROM scope) <= $7
  GROUP BY day, l.path
), page_cohorts AS (
  SELECT to_char(f.created_at AT TIME ZONE b.zone, 'YYYY-MM-DD') AS day, f.path,
    count(*) AS created,
    count(*) FILTER (WHERE first_external_participant_at <= b.as_of) AS with_participant,
    count(*) FILTER (WHERE third_external_participant_at <= b.as_of) AS activated,
    count(*) FILTER (WHERE paid_orders > 0) AS paid, sum(gross) AS gross
  FROM facts f CROSS JOIN bounds b WHERE f.in_creation_period
  GROUP BY day, f.path
), pages AS (
  SELECT COALESCE(a.day, c.day) AS day, COALESCE(a.path, c.path) AS path,
    COALESCE(a.views, 0) AS views, COALESCE(a.examples, 0) AS examples, COALESCE(a.creates, 0) AS creates,
    COALESCE(c.created, 0) AS created, COALESCE(c.with_participant, 0) AS with_participant,
    COALESCE(c.activated, 0) AS activated, COALESCE(c.paid, 0) AS paid, COALESCE(c.gross, 0) AS gross
  FROM activity a FULL JOIN page_cohorts c USING (day, path)
), quality AS (
  SELECT count(*) AS created,
    (SELECT count(*) FROM scope s WHERE s.is_test AND s.in_creation_period) AS test_cards,
    count(*) FILTER (WHERE source IS NOT NULL) AS known_source,
    count(*) FILTER (WHERE source IS NULL) AS unknown_source,
    count(*) FILTER (WHERE quality = 'complete_tags') AS complete_tags,
    count(*) FILTER (WHERE quality = 'partial') AS incomplete_tags,
    count(*) FILTER (WHERE path IS NULL) AS missing_first_touch,
    COALESCE(sum(missing_id), 0) AS missing_id,
    count(*) FILTER (WHERE participation_status = 'purged_unavailable') AS unknown_participation,
    COALESCE(sum(paid_orders), 0) AS proven_orders,
    COALESCE(sum(unknown_orders), 0) AS unknown_mode_orders,
    COALESCE(sum(test_orders), 0) AS test_orders
  FROM facts WHERE in_creation_period
)
SELECT b.as_of, b.start_at, b.end_at, (SELECT count(*) FROM scope) > $7 AS overflow,
  COALESCE((SELECT jsonb_agg(c ORDER BY c.day, c.campaign_id, c.group_id, c.ad_id, c.campaign) FROM campaigns c), '[]') AS campaigns,
  COALESCE((SELECT jsonb_agg(p ORDER BY p.day, p.path) FROM pages p), '[]') AS pages,
  COALESCE((SELECT jsonb_agg(f ORDER BY f.created_at, f.id) FROM facts f WHERE f.in_creation_period), '[]') AS cards,
  (SELECT to_jsonb(q) FROM quality q) AS quality
FROM bounds b`;

const personalAdvertisingSql = giftAdvertisingExportSql(exportBounds);
type ExportSelection = { collective: boolean; gifts: boolean; giftType: string | null };
type ExportTimestamps = Pick<AdvertisingExportData, "as_of" | "start_at" | "end_at" | "overflow">;

export async function getAdvertisingExportData(range: ExportRange, selection: ExportSelection = {
  collective: true, gifts: false, giftType: null
}) {
  const client = await getPostgresPool().connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout = '12s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const bounds = [range.zone, range.from, range.to, range.days];
    const collective = selection.collective ? (await client.query<AdvertisingExportData>(advertisingExportSql, [
      ...bounds, analyticsLandings.map((item) => item.id),
      analyticsLandings.map((item) => item.path), maxExportCards
    ])).rows[0] : null;
    if (collective?.overflow) throw new AdvertisingExportLimitError();
    const personal = selection.gifts ? (await client.query<GiftAdvertisingExport & ExportTimestamps>(
      personalAdvertisingSql, [...bounds, selection.giftType, maxExportCards]
    )).rows[0] : null;
    if (personal?.overflow) throw new AdvertisingExportLimitError();
    const data = collective ?? personal;
    if (!data) throw new Error("Missing advertising export dataset");
    await client.query("COMMIT");
    // pg's native timestamptz decoder returns Date for the three top-level fields.
    return {
      collective, personal,
      as_of: new Date(data.as_of).toISOString(),
      start_at: data.start_at ? new Date(data.start_at).toISOString() : null,
      end_at: new Date(data.end_at).toISOString()
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
