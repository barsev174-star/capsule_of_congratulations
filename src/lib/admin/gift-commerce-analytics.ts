import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { provenLiveRobokassaSql } from "@/lib/payments/analytics";
import type { AdminPeriod } from "./format";

const since = (column: string) => `(${column} <= now() AND ($1::int IS NULL OR ${column} >= now()-$1*interval '1 day'))`;
const cohort = `
WITH cohort AS MATERIALIZED (
  SELECT f.*, p.paid_at, COALESCE(p.checkout,false) AS checkout
  FROM personal_gift_facts f
  LEFT JOIN LATERAL (
    SELECT min(o.provider_confirmed_at) FILTER(WHERE ${provenLiveRobokassaSql}) AS paid_at,
      bool_or(EXISTS(SELECT 1 FROM payment_attempts a WHERE a.order_id=o.id AND a.checkout_mode='live')) AS checkout
    FROM payment_orders o WHERE o.personal_gift_reference=f.gift_id AND o.created_at<=now()
  ) p ON true
  WHERE NOT f.is_test AND ${since("f.created_at")}
    AND ($2::text IS NULL OR f.product_type=$2)
    AND ($3::text IS NULL OR COALESCE(f.attribution->'firstTouch'->>'utm_source', 'unknown')=$3)
), visits AS MATERIALIZED (
  SELECT v.* FROM personal_gift_visits v WHERE ${since("v.visited_at")}
    AND ($2::text IS NULL OR v.product_type=$2)
    AND ($3::text IS NULL OR COALESCE(v.attribution->'firstTouch'->>'utm_source','unknown')=$3)
)`;
export const giftStages = [
  ["created","Серверный черновик"],["started","Начато заполнение"],["basics","Заполнена основа"],
  ["ready","Содержимое готово"],["preview","Полный предпросмотр"],["checkout","Начата оплата"],["paid","Подтверждена оплата"],
  ["published","Подготовлен к вручению"],["opened","Первое открытие"],["completed","Полное прохождение"]
] as const;
type Stage = typeof giftStages[number][0];
type Counts = Record<Stage, number> & { downloads: number; shares: number; hoursToPublish: number | null; hoursToOpen: number | null };
type Visits = { visits: number; demos: number; creates: number };
type Sales = { orders: number; gross: number; refunds: number };
type Shape = { id: string; group: "ready" | "paid"; notes: number; main: boolean; photo: boolean; title: boolean; theme: string; count: number };
type Source = Visits & { id: string; source: string; medium: string; campaign: string; content: string; term: string; landing: string;
  device: string; started: number; ready: number; created: number; paid: number; gross: number; refunds: number };

export async function getGiftCommerceAnalytics(days: AdminPeriod, product: string | null, source?: string) {
  if (!isPostgresConfigured()) return null;
  const db = getPostgresPool();
  const args = [days, product, source || null];
  const [counts, visits, sales, shapes, sources] = await Promise.all([
    db.query<Counts>(cohort+` SELECT count(*)::int AS created,
      count(started_at)::int AS started, count(basics_at)::int AS basics, count(ready_at)::int AS ready,
      count(previewed_at)::int AS preview, count(*) FILTER(WHERE checkout)::int AS checkout,
      count(paid_at)::int AS paid, count(*) FILTER(WHERE paid_at IS NOT NULL AND published_at IS NOT NULL)::int AS published,
      count(*) FILTER(WHERE paid_at IS NOT NULL AND opened_at IS NOT NULL)::int AS opened,
      count(*) FILTER(WHERE paid_at IS NOT NULL AND completed_at IS NOT NULL)::int AS completed,
      count(*) FILTER(WHERE paid_at IS NOT NULL AND qr_downloaded_at IS NOT NULL)::int AS downloads,
      count(*) FILTER(WHERE paid_at IS NOT NULL AND shared_at IS NOT NULL)::int AS shares,
      (avg(extract(epoch FROM published_at-paid_at)/3600) FILTER (WHERE published_at>=paid_at))::float8 AS "hoursToPublish",
      (avg(extract(epoch FROM opened_at-published_at)/3600) FILTER (WHERE opened_at>=published_at AND paid_at IS NOT NULL))::float8 AS "hoursToOpen"
      FROM cohort`,args),
    db.query<Visits>(cohort+` SELECT count(*)::int AS visits,count(demo_at)::int AS demos,count(create_at)::int AS creates FROM visits`,args),
    db.query<Sales>(`WITH live AS (
      SELECT o.id,o.provider_confirmed_at,o.payable_amount FROM payment_orders o
      LEFT JOIN personal_gift_facts f ON f.gift_id=o.personal_gift_reference
      WHERE o.personal_gift_reference IS NOT NULL AND o.currency='RUB' AND ${provenLiveRobokassaSql}
        AND COALESCE(f.is_test,false)=false AND ($2::text IS NULL OR f.product_type=$2)
        AND ($3::text IS NULL OR COALESCE(f.attribution->'firstTouch'->>'utm_source','unknown')=$3))
     SELECT count(*) FILTER(WHERE ${since("provider_confirmed_at")})::int AS orders,
       COALESCE(sum(payable_amount) FILTER(WHERE ${since("provider_confirmed_at")}),0)::float8 AS gross,
       (SELECT COALESCE(sum(r.amount),0)::float8 FROM payment_refunds r JOIN live p ON p.id=r.order_id
         WHERE r.status='SUCCEEDED' AND ${since("r.completed_at")}) AS refunds FROM live`,args),
    db.query<Shape>(cohort+`, samples AS (
      SELECT 'ready' AS "group",content AS shape FROM cohort WHERE current_ready AND paid_at IS NULL
      UNION ALL SELECT 'paid',paid_content FROM cohort WHERE paid_at IS NOT NULL
    ) SELECT shape::text||"group" AS id, "group",(shape->>'notes')::int AS notes,(shape->>'main')::bool AS main,
      (shape->>'photo')::bool AS photo,(shape->>'title')::bool AS title,shape->>'theme' AS theme,count(*)::int
      FROM samples WHERE shape IS NOT NULL GROUP BY shape,"group"`,args),
    db.query<Source>(cohort+`, traffic AS (
      SELECT v.attribution,v.device,1 AS visits,(demo_at IS NOT NULL)::int AS demos,(create_at IS NOT NULL)::int AS creates,
        0 AS created,0 AS started,0 AS ready,0 AS paid,0 AS gross,0 AS refunds FROM visits v
      UNION ALL
      SELECT c.attribution,c.device,0,0,0,1,(c.started_at IS NOT NULL)::int,(c.ready_at IS NOT NULL)::int,
        (c.paid_at IS NOT NULL)::int, p.gross,p.refunds FROM cohort c
      CROSS JOIN LATERAL (SELECT COALESCE(sum(o.payable_amount),0) AS gross, COALESCE(sum(o.total_refunded_amount),0) AS refunds
        FROM payment_orders o WHERE o.personal_gift_reference=c.gift_id AND ${provenLiveRobokassaSql}) p
     ), dimensions AS (
       SELECT COALESCE(attribution->'firstTouch'->>'utm_source','unknown') AS source,
        COALESCE(attribution->'firstTouch'->>'utm_medium','—') AS medium,
        COALESCE(attribution->'firstTouch'->>'utm_campaign',attribution->'firstTouch'->>'direct_campaign_id','—') AS campaign,
        COALESCE(attribution->'firstTouch'->>'utm_content','—') AS content,
        COALESCE(attribution->'firstTouch'->>'utm_term','—') AS term,
        COALESCE(attribution->'firstTouch'->>'landing_path','—') AS landing,
        COALESCE(device,'—') AS device,visits,demos,creates,created,started,ready,paid,gross,refunds FROM traffic
     )
     SELECT jsonb_build_array(source,medium,campaign,content,term,landing,device)::text AS id,
       source,medium,campaign,content,term,landing,device,sum(visits)::int AS visits,sum(demos)::int AS demos,
       sum(creates)::int AS creates,sum(created)::int AS created,sum(started)::int AS started,sum(ready)::int AS ready,
       sum(paid)::int AS paid,sum(gross)::float8 AS gross,sum(refunds)::float8 AS refunds
     FROM dimensions GROUP BY source,medium,campaign,content,term,landing,device
     ORDER BY sum(created) DESC,sum(visits) DESC,source,medium,campaign,content,term,landing,device LIMIT 100`,args)
  ]);
  return { counts:counts.rows[0],visits:visits.rows[0],sales:sales.rows[0],shapes:shapes.rows,sources:sources.rows };
}

export async function getCollectiveCashPeriod(days: AdminPeriod) {
  if (!isPostgresConfigured()) return null;
  const { rows } = await getPostgresPool().query<Sales>(`WITH live AS (
    SELECT o.id,COALESCE(o.provider_confirmed_at,o.paid_at) AS paid_at,o.payable_amount FROM payment_orders o
    JOIN cards c ON c.id=o.card_id WHERE NOT c.is_test AND o.currency='RUB' AND ${provenLiveRobokassaSql})
    SELECT count(*) FILTER(WHERE ${since("paid_at")})::int AS orders,
      COALESCE(sum(payable_amount) FILTER(WHERE ${since("paid_at")}),0)::float8 AS gross,
      (SELECT COALESCE(sum(r.amount),0)::float8 FROM payment_refunds r JOIN live p ON p.id=r.order_id
       WHERE r.status='SUCCEEDED' AND ${since("r.completed_at")}) AS refunds FROM live`,[days]);
  return rows[0];
}
