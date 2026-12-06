import { provenLiveRobokassaSql } from "@/lib/payments/analytics";

type GiftSource = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  campaign_id: string | null;
  device: string | null;
  channel: string | null;
  placement: string | null;
  ad_id: string | null;
  phrase_id: string | null;
  retargeting_id: string | null;
};

export type GiftAdvertisingExport = {
  visits: (GiftSource & {
    day: string;
    product_type: string;
    visits: number;
    demos: number;
    creates: number;
  })[];
  gifts: (GiftSource & {
    id: string;
    product_type: string;
    created_at: string;
    has_facts: boolean;
    started_at: string | null;
    ready_at: string | null;
    previewed_at: string | null;
    notes: number | null;
    checkout_at: string | null;
    paid_at: string | null;
    paid_orders: number;
    gross: number;
    first_landing_path: string | null;
    first_campaign_id: string | null;
    checkout_clicked_at: string | null;
    checkout_error_at: string | null;
    checkout_error_kind: string | null;
  })[];
  signals: (GiftSource & {
    hour: string;
    product_type: string;
    entry_kind: string | null;
    browser_family: string | null;
    event: string;
    detail: string;
    entries: number;
    timed: number;
    avg_ms: number | null;
  })[];
  http: {
    hour_start: string;
    product_type: string;
    page: "landing" | "demo" | "editor";
    status_class: number;
    requests: number;
    errors: number;
    redirects: number;
    avg_ms: number;
    max_ms: number;
  }[];
};

const sourceColumns = `
  touch->>'utm_source' AS source, touch->>'utm_medium' AS medium,
  touch->>'utm_campaign' AS campaign, touch->>'direct_campaign_id' AS campaign_id,
  CASE WHEN device IN ('mobile','tablet','desktop') THEN device END AS device,
  touch->>'direct_source_type' AS channel,touch->>'direct_placement' AS placement,
  touch->>'direct_ad_id' AS ad_id,touch->>'direct_phrase_id' AS phrase_id,touch->>'direct_retargeting_id' AS retargeting_id`;

const exportTouch = (field: string) => `CASE WHEN ${field}->>'consentObserved'='true'
  THEN COALESCE(${field}->'advertisingTouch', ${field}->'firstTouch') END AS touch`;

const giftAttribution = "COALESCE(f.attribution,g.attribution)";

export const giftAdvertisingExportSql = (bounds: string) => `
WITH ${bounds}, candidates AS MATERIALIZED (
  SELECT COALESCE(g.id,f.gift_id) AS id, COALESCE(g.product_type,f.product_type) AS product_type,
    COALESCE(g.created_at,f.created_at) AS created_at, f.gift_id IS NOT NULL AS has_facts,
    f.started_at,f.ready_at,f.previewed_at,(f.content->>'notes')::int AS notes,f.device,
    f.checkout_clicked_at,f.checkout_error_at,f.checkout_error_kind,
    ${giftAttribution}->'firstAdvertisingTouch'->>'direct_campaign_id' AS first_campaign_id,
    CASE WHEN ${giftAttribution}->>'consentObserved'='true'
      THEN ${giftAttribution}->'firstTouch'->>'landing_path' END AS first_landing_path,
    ${exportTouch(giftAttribution)}
  FROM personal_gifts g FULL JOIN personal_gift_facts f ON f.gift_id=g.id
  CROSS JOIN bounds b
  WHERE COALESCE(g.created_at,f.created_at) < b.end_at
    AND COALESCE(g.created_at,f.created_at) <= b.as_of
    AND (b.start_at IS NULL OR COALESCE(g.created_at,f.created_at) >= b.start_at)
    AND ($5::text IS NULL OR COALESCE(g.product_type,f.product_type)=$5)
    AND NOT COALESCE(g.is_test,f.is_test,false)
    AND g.analytics_test_at IS NULL AND f.analytics_test_at IS NULL
    AND g.free_granted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM admin_action_events e
      WHERE e.object_type='personal_gift' AND e.object_id=COALESCE(g.id,f.gift_id)::text
        AND e.action='gift.grant' AND e.result='succeeded'
    )
    AND NOT EXISTS (
      SELECT 1 FROM payment_orders o WHERE o.personal_gift_reference=COALESCE(g.id,f.gift_id)
        AND (o.is_control_purchase OR o.confirmed_payment_mode='test')
    )
  LIMIT ($6::int + 1)
), gifts AS (
  SELECT c.id,c.product_type,c.created_at,c.has_facts,c.started_at,c.ready_at,c.previewed_at,c.notes,
    c.first_campaign_id,c.first_landing_path,c.checkout_clicked_at,c.checkout_error_at,c.checkout_error_kind,
    ${sourceColumns},p.checkout_at,p.paid_at,p.paid_orders,p.gross
  FROM candidates c
  CROSS JOIN LATERAL (
    SELECT min(a.started_at) AS checkout_at,
      min(COALESCE(o.provider_confirmed_at,o.paid_at)) FILTER (WHERE ${provenLiveRobokassaSql}) AS paid_at,
      count(*) FILTER (WHERE ${provenLiveRobokassaSql})::int AS paid_orders,
      COALESCE(sum(o.payable_amount) FILTER (WHERE ${provenLiveRobokassaSql}),0) AS gross
    FROM payment_orders o
    LEFT JOIN LATERAL (
      SELECT min(a.created_at) AS started_at FROM payment_attempts a
      WHERE a.order_id=o.id AND a.provider='robokassa' AND a.checkout_mode='live'
    ) a ON true
    WHERE o.personal_gift_reference=c.id AND o.provider='robokassa'
      AND o.payable_amount>0 AND o.currency='RUB' AND o.created_at<=now()
  ) p
), visits AS (
  SELECT (v.visited_at AT TIME ZONE b.zone)::date AS day,v.product_type,v.device,v.demo_at,v.create_at,
    v.visit_key,v.entry_kind,v.browser_family,
    ${exportTouch("v.attribution")}
  FROM personal_gift_visits v CROSS JOIN bounds b
  WHERE v.visited_at<b.end_at AND v.visited_at<=b.as_of AND (b.start_at IS NULL OR v.visited_at>=b.start_at)
    AND ($5::text IS NULL OR v.product_type=$5) AND NOT personal_gift_test_visit(v)
), sources AS (
  SELECT day,product_type,${sourceColumns},count(*)::int AS visits,
    count(demo_at)::int AS demos,count(create_at)::int AS creates
  FROM visits GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12
), signals AS (
  SELECT date_trunc('hour',e.occurred_at AT TIME ZONE b.zone) AS hour,v.product_type,v.entry_kind,v.browser_family,
    e.event,e.detail,${sourceColumns},count(*)::int AS entries,count(e.duration_ms)::int AS timed,
    avg(e.duration_ms)::float8 AS avg_ms
  FROM visits v JOIN personal_gift_visit_events e USING (visit_key,product_type) CROSS JOIN bounds b
  WHERE e.occurred_at<=b.as_of
  GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16
), http AS (
  SELECT h.hour_start,h.product_type,h.page,h.status_class,h.requests,h.errors,h.redirects,
    h.duration_sum_ms::float8/h.requests AS avg_ms,h.duration_max_ms AS max_ms
  FROM personal_gift_http_hourly h CROSS JOIN bounds b
  WHERE h.hour_start<b.end_at AND h.hour_start<=b.as_of
    AND h.hour_start>=GREATEST(date_trunc('hour',b.start_at),b.as_of-interval '30 days')
    AND ($5::text IS NULL OR h.product_type=$5)
)
SELECT b.as_of,b.start_at,b.end_at,
  (SELECT count(*)>$6::int FROM candidates) OR (SELECT count(*)>$6::int FROM sources)
    OR (SELECT count(*)>$6::int FROM signals) AS overflow,
  COALESCE((SELECT jsonb_agg(g ORDER BY g.created_at,g.id) FROM gifts g), '[]') AS gifts,
  COALESCE((SELECT jsonb_agg(s ORDER BY s.day,s.product_type,s.source,s.medium,s.campaign_id,s.campaign,s.device) FROM sources s), '[]') AS visits,
  COALESCE((SELECT jsonb_agg(s ORDER BY s.hour,s.product_type,s.event,s.campaign_id,s.placement,s.detail) FROM signals s), '[]') AS signals,
  COALESCE((SELECT jsonb_agg(h ORDER BY h.hour_start,h.product_type,h.page,h.status_class) FROM http h), '[]') AS http
FROM bounds b`;
