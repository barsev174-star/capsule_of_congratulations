import {calendarCondition,type ReportRange} from "./report-range";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { provenLiveRobokassaSql } from "@/lib/payments/analytics";
import type { AdminPeriod } from "./format";

const since = (column: string) => `(${column} <= now() AND ($1::int IS NULL OR ${column} >= now()-$1*interval '1 day'))`;
const giftTouch=(field:string)=>`COALESCE(${field}->'advertisingTouch',${field}->'firstTouch')`;
const giftSource=(field:string)=>`CASE WHEN ${field} IS NULL THEN 'no-consent' ELSE COALESCE(${giftTouch(field)}->>'utm_source','unknown') END`;
const cohortSql = (since:(column:string)=>string) => `
WITH cohort AS MATERIALIZED (
  SELECT f.*, grant_history.granted_at AS free_granted_at,g.access_revoked_at,COALESCE(f.published_at,g.published_at) AS handoff_at,p.paid_at, COALESCE(p.checkout,false) AS checkout
  FROM personal_gift_facts f LEFT JOIN personal_gifts g ON g.id=f.gift_id
  LEFT JOIN LATERAL (
    SELECT min(e.created_at) AS granted_at FROM admin_action_events e
    WHERE e.object_type='personal_gift' AND e.object_id=f.gift_id::text AND e.action='gift.grant' AND e.result='succeeded'
  ) grant_history ON true
  LEFT JOIN LATERAL (
    SELECT min(o.provider_confirmed_at) FILTER(WHERE ${provenLiveRobokassaSql}) AS paid_at,
      bool_or(EXISTS(SELECT 1 FROM payment_attempts a WHERE a.order_id=o.id AND a.checkout_mode='live')) AS checkout
    FROM payment_orders o WHERE o.personal_gift_reference=f.gift_id AND o.created_at<=now()
  ) p ON true
  WHERE NOT EXISTS (SELECT 1 FROM payment_orders control WHERE control.personal_gift_reference=f.gift_id AND control.is_control_purchase)
    AND NOT f.is_test AND f.analytics_test_at IS NULL AND g.analytics_test_at IS NULL AND ${since("f.created_at")}
    AND ($2::text IS NULL OR f.product_type=$2)
    AND ($3::text IS NULL OR ${giftSource("f.attribution")}=$3)
), visits AS MATERIALIZED (
  SELECT v.* FROM personal_gift_visits v WHERE NOT personal_gift_test_visit(v) AND ${since("v.visited_at")}
    AND ($2::text IS NULL OR v.product_type=$2)
    AND ($3::text IS NULL OR ${giftSource("v.attribution")}=$3)
)`;
export const giftStages = [
  ["created","Серверный черновик"],["started","Начато заполнение"],["basics","Заполнена основа"],
  ["ready","Содержимое готово"],["preview","Полный предпросмотр"],["checkout","Начата оплата"],["paid","Подтверждена оплата"],
  ["published","Подготовлен к вручению"],["opened","Первое открытие"],["completed","Полное прохождение"]
] as const;
type Stage = typeof giftStages[number][0];
type Counts = Record<Stage, number> & { recipientCreated: number; recipientPaid: number; allOpened:number;allPublished:number; free:number; freeReady:number; freeOpened:number; freeCompleted:number; freeRevoked:number; scene:number; read:number; finaleEnd:number; downloads: number; shares: number; hoursToPublish: number | null; hoursToOpen: number | null; checkoutClicks:number|null; checkoutErrors:number|null };
type Visits = { recipientEntries: number; visits: number; demos: number; creates: number; landings: number | null; demo_clicks: number | null;
  demo_loads: number | null; demo_ready: number | null; demo_errors: number | null; editor_entries: number | null;
  editor_ready: number | null; editor_errors: number | null; first_frame_ms: number | null };
type Sales = { orders: number; gross: number; refunds: number };
type Shape = { id: string; group: "ready" | "paid"; notes: number; main: boolean; photo: boolean; title: boolean; theme: string; count: number };
type Source = Pick<Visits, "visits" | "demos" | "creates"> & { id: string; source: string; medium: string; campaign: string; content: string; term: string; landing: string;
  channel: string | null; placement: string | null;
  device: string; started: number; ready: number; created: number; paid: number; gross: number; refunds: number };

export async function getGiftCommerceAnalytics(days: AdminPeriod, product: string | null, source?: string, range?: ReportRange) {
  if (!isPostgresConfigured()) return null;
  const db = getPostgresPool();
  const filter = (col:string) => since(col) + (range ? " AND "+calendarCondition(col,range) : "");
  const cohort=cohortSql(filter);
  const args = [range ? null : days, product, source || null];
  const [counts, visits, sales, shapes, sources] = await Promise.all([
    db.query<Counts>(cohort+` SELECT count(*)::int AS created,
      count(*) FILTER(WHERE attribution->'recipientTouch'->>'utm_source'='gift_recipient')::int AS "recipientCreated",
      count(paid_at) FILTER(WHERE attribution->'recipientTouch'->>'utm_source'='gift_recipient')::int AS "recipientPaid",
      count(opened_at)::int AS "allOpened",count(handoff_at)::int AS "allPublished",
      count(free_granted_at)::int AS free,count(*) FILTER(WHERE free_granted_at IS NOT NULL AND handoff_at IS NOT NULL)::int AS "freeReady",
      count(*) FILTER(WHERE free_granted_at IS NOT NULL AND opened_at IS NOT NULL)::int AS "freeOpened",
      count(*) FILTER(WHERE free_granted_at IS NOT NULL AND finale_end_at IS NOT NULL)::int AS "freeCompleted",
      count(*) FILTER(WHERE free_granted_at IS NOT NULL AND access_revoked_at IS NOT NULL)::int AS "freeRevoked",
      count(scene_at)::int AS scene,count(read_at)::int AS read,count(finale_end_at)::int AS "finaleEnd",
      count(started_at)::int AS started, count(basics_at)::int AS basics, count(ready_at)::int AS ready,
      count(previewed_at)::int AS preview, count(*) FILTER(WHERE checkout)::int AS checkout,
      CASE WHEN count(checkout_clicked_at)>0 THEN count(checkout_clicked_at)::int END AS "checkoutClicks",
      CASE WHEN count(checkout_clicked_at)>0 THEN count(checkout_error_at)::int END AS "checkoutErrors",
      count(paid_at)::int AS paid, count(*) FILTER(WHERE paid_at IS NOT NULL AND handoff_at IS NOT NULL)::int AS published,
      count(*) FILTER(WHERE paid_at IS NOT NULL AND opened_at IS NOT NULL)::int AS opened,
      count(*) FILTER(WHERE paid_at IS NOT NULL AND completed_at IS NOT NULL)::int AS completed,
      count(*) FILTER(WHERE paid_at IS NOT NULL AND qr_downloaded_at IS NOT NULL)::int AS downloads,
      count(*) FILTER(WHERE paid_at IS NOT NULL AND shared_at IS NOT NULL)::int AS shares,
      (avg(extract(epoch FROM handoff_at-paid_at)/3600) FILTER (WHERE handoff_at>=paid_at))::float8 AS "hoursToPublish",
      (avg(extract(epoch FROM opened_at-handoff_at)/3600) FILTER (WHERE opened_at>=handoff_at AND paid_at IS NOT NULL))::float8 AS "hoursToOpen"
      FROM cohort`,args),
    db.query<Visits>(cohort+` SELECT count(*)::int AS visits,
      count(*) FILTER(WHERE v.attribution->>'recipientEntry'='true')::int AS "recipientEntries",count(demo_at)::int AS demos,count(create_at)::int AS creates,
      sum((entry_kind IS NOT NULL AND COALESCE(s.landing,false))::int) FILTER(WHERE entry_kind IS NOT NULL)::int AS landings,
      sum(COALESCE(s.demo_click,false)::int) FILTER(WHERE entry_kind IS NOT NULL)::int AS demo_clicks,
      sum(COALESCE(s.demo_start,false)::int) FILTER(WHERE entry_kind IS NOT NULL)::int AS demo_loads,
      sum(COALESCE(s.demo_ready,false)::int) FILTER(WHERE entry_kind IS NOT NULL)::int AS demo_ready,
      sum(COALESCE(s.demo_error,false)::int) FILTER(WHERE entry_kind IS NOT NULL)::int AS demo_errors,
      sum(COALESCE(s.editor_entry,false)::int) FILTER(WHERE entry_kind IS NOT NULL)::int AS editor_entries,
      sum(COALESCE(s.editor_ready,false)::int) FILTER(WHERE entry_kind IS NOT NULL)::int AS editor_ready,
      sum(COALESCE(s.editor_error,false)::int) FILTER(WHERE entry_kind IS NOT NULL)::int AS editor_errors,
      avg(s.duration_ms)::float8 AS first_frame_ms
      FROM visits v LEFT JOIN LATERAL (
        SELECT bool_or(e.event='landing') AS landing,bool_or(e.event='demo_click') AS demo_click,
          bool_or(e.event='demo_start') AS demo_start,bool_or(e.event='demo_ready') AS demo_ready,
          bool_or(e.event='demo_error') AS demo_error,bool_or(e.event='editor_entry') AS editor_entry,
          bool_or(e.event='editor_ready') AS editor_ready,bool_or(e.event='editor_error') AS editor_error,
          min(duration_ms) AS duration_ms
        FROM personal_gift_visit_events e WHERE (e.visit_key,e.product_type)=(v.visit_key,v.product_type)
      ) s ON true`,args),
    db.query<Sales & {control:boolean}>(`WITH live AS (
      SELECT o.id,o.provider_confirmed_at,o.payable_amount,o.is_control_purchase FROM payment_orders o
      LEFT JOIN personal_gift_facts f ON f.gift_id=o.personal_gift_reference
      LEFT JOIN personal_gifts g ON g.id=o.personal_gift_reference
      WHERE o.personal_gift_reference IS NOT NULL AND o.currency='RUB' AND ${provenLiveRobokassaSql}
        AND (o.is_control_purchase OR (COALESCE(f.is_test,false)=false AND f.analytics_test_at IS NULL AND g.analytics_test_at IS NULL))
        AND ($2::text IS NULL OR f.product_type=$2 OR o.product_code=$2||'-v1')
        AND ($3::text IS NULL OR ${giftSource("f.attribution")}=$3))
     SELECT is_control_purchase AS control, count(*) FILTER(WHERE ${filter("provider_confirmed_at")})::int AS orders,
       COALESCE(sum(payable_amount) FILTER(WHERE ${filter("provider_confirmed_at")}),0)::float8 AS gross,
       (SELECT COALESCE(sum(r.amount),0)::float8 FROM payment_refunds r JOIN live p ON p.id=r.order_id
         WHERE p.is_control_purchase=l.is_control_purchase AND r.status='SUCCEEDED' AND ${filter("r.completed_at")}) AS refunds FROM live l GROUP BY l.is_control_purchase`,args),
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
       SELECT ${giftSource("attribution")} AS source,
        COALESCE(${giftTouch("attribution")}->>'utm_medium','—') AS medium,
        COALESCE(${giftTouch("attribution")}->>'utm_campaign',${giftTouch("attribution")}->>'direct_campaign_id','—') AS campaign,
        COALESCE(${giftTouch("attribution")}->>'utm_content','—') AS content,
        COALESCE(${giftTouch("attribution")}->>'utm_term','—') AS term,
        COALESCE(${giftTouch("attribution")}->>'landing_path','—') AS landing,
        ${giftTouch("attribution")}->>'direct_source_type' AS channel,
        ${giftTouch("attribution")}->>'direct_placement' AS placement,
        COALESCE(device,'—') AS device,visits,demos,creates,created,started,ready,paid,gross,refunds FROM traffic
     )
     SELECT jsonb_build_array(source,medium,campaign,content,term,landing,device,channel,placement)::text AS id,
       source,medium,campaign,content,term,landing,device,channel,placement,sum(visits)::int AS visits,sum(demos)::int AS demos,
       sum(creates)::int AS creates,sum(created)::int AS created,sum(started)::int AS started,sum(ready)::int AS ready,
       sum(paid)::int AS paid,sum(gross)::float8 AS gross,sum(refunds)::float8 AS refunds
     FROM dimensions GROUP BY source,medium,campaign,content,term,landing,device,channel,placement
     ORDER BY sum(created) DESC,sum(visits) DESC,source,medium,campaign,content,term,landing,device LIMIT 100`,args)
  ]);
  const commercial = sales.rows.find(row => !row.control);
  const productSales = {orders:commercial?.orders ?? 0,gross:commercial?.gross ?? 0,refunds:commercial?.refunds ?? 0};
  const cash = sales.rows.reduce((total,row) => ({
    orders:total.orders+row.orders,gross:total.gross+row.gross,refunds:total.refunds+row.refunds
  }),{orders:0,gross:0,refunds:0});
  return { counts:counts.rows[0],visits:visits.rows[0],sales:productSales,cash,shapes:shapes.rows,sources:sources.rows };
}

export async function getCollectiveCashPeriod(days: AdminPeriod,range?:ReportRange) {
  if (!isPostgresConfigured()) return null;
  const filter=(col:string)=>since(col)+(range?" AND "+calendarCondition(col,range):"");
  const { rows } = await getPostgresPool().query<Sales>(`WITH live AS (
    SELECT o.id,COALESCE(o.provider_confirmed_at,o.paid_at) AS paid_at,o.payable_amount FROM payment_orders o
    JOIN cards c ON c.id=o.card_id WHERE NOT c.is_test AND o.currency='RUB' AND ${provenLiveRobokassaSql})
    SELECT count(*) FILTER(WHERE ${filter("paid_at")})::int AS orders,
      COALESCE(sum(payable_amount) FILTER(WHERE ${filter("paid_at")}),0)::float8 AS gross,
      (SELECT COALESCE(sum(r.amount),0)::float8 FROM payment_refunds r JOIN live p ON p.id=r.order_id
       WHERE r.status='SUCCEEDED' AND ${filter("r.completed_at")}) AS refunds FROM live`,[range?null:days]);
  return rows[0];
}
