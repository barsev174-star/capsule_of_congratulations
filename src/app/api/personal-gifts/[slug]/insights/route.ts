import { cookies } from "next/headers";
import { getOrganizerSession } from "@/lib/organizer/session";
import { ADVERTISING_COOKIE, buildAdvertisingSnapshot } from "@/lib/advertising/attribution";
import { bindMetrikaVisit } from "@/lib/advertising/metrika-identifiers";
import { METRIKA_VISIT_COOKIE } from "@/lib/advertising/metrika-visit";
import { getPostgresPool } from "@/lib/db/postgres";
import { consumePublicRateLimit, getPublicClientKey } from "@/lib/security/public-rate-limit";
import { giftBrowser, giftDevice, giftInsightsEnabled, recordGiftCheckoutSignal, recordGiftMilestone } from "@/lib/personal-gifts/insights";
import { findPersonalGift, findPersonalGiftRecipient, giftGuestCookie, giftUuidPattern, personalGiftServerEnabled } from "@/lib/personal-gifts/repository";
import { getPersonalGiftProduct } from "@/lib/personal-gifts/registry";
import { isGiftAnalyticsTest } from "@/lib/personal-gifts/analytics-test";
import { giftAnalyticsTestCookie } from "@/lib/personal-gifts/analytics-test-cookie";

const stages = {
  visit: "landing", demoClick: "demo_click", demoStart: "demo_start", demoReady: "demo_ready",
  demoError: "demo_error", editorEntry: "editor_entry", editorReady: "editor_ready", editorError: "editor_error"
} as const;
const failureKinds = new Set(["webgl", "resource", "timeout", "initialization", "draft"]);
const entries = new Set(["landing", "demo", "editor"]);

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!giftInsightsEnabled()) return new Response(null, {status:204, headers:{"Cache-Control":"no-store"}});
  const product = getPersonalGiftProduct((await params).slug);
  const headers = { "Cache-Control": "no-store" };
  const reject = (status: number) => new Response(null, { status, headers });
  const origin = request.headers.get("origin");
  if (!product || !personalGiftServerEnabled() || !origin ||
    (origin !== new URL(request.url).origin && origin !== process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, ""))) return reject(404);
  const rate = consumePublicRateLimit({ scope: "gift-insights", clientKey: getPublicClientKey(request.headers), limit: 180, windowMs: 60_000 });
  if (!rate.allowed) return reject(429);
  const query = new URL(request.url).searchParams;
  const event = query.get("event");
  const jar = await cookies();
  const attribution = buildAdvertisingSnapshot(jar.get(ADVERTISING_COOKIE)?.value);
  if (!attribution.consentObserved) return reject(204);
  const test = isGiftAnalyticsTest(jar.get(giftAnalyticsTestCookie)?.value);
  const token = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ?? "";
  const agent = request.headers.get("user-agent") ?? "";
  if (/bot|crawler|spider|preview|facebookexternalhit/i.test(agent)) return reject(204);
  if (event==="opened" || event==="completed" || event==="scene" || event==="read" || event==="finaleEnd") {
    const gift = await findPersonalGiftRecipient(token);
    const session = await getOrganizerSession();
    if (!gift || gift.kind === "TEST" || gift.product_type !== product.type || (session && session.email === gift.owner_email)) return reject(404);
    await recordGiftMilestone(gift.gift_id, event);
    return reject(204);
  }
  if (event === "preview" || event === "checkoutClick" || event === "checkoutSaveError") {
    const session = await getOrganizerSession();
    const gift = await findPersonalGift(token, "edit", session?.email, jar.get(giftGuestCookie)?.value);
    if (!gift || gift.product_type !== product.type || (event === "preview" && !product.isReady(gift.draft))) return reject(404);
    if (event === "preview") await recordGiftMilestone(gift.id, "preview");
    else await recordGiftCheckoutSignal(gift.id, event === "checkoutSaveError" ? "validation" : undefined);
    return reject(204);
  }
  const visit = query.get("visit") ?? "";
  const entry = query.get("entry") ?? "";
  if (!giftUuidPattern.test(visit) || !event || (entry && !entries.has(entry)) ||
      (!Object.hasOwn(stages,event) && event !== "demo" && event !== "create")) return reject(400);
  const stage = entry ? stages[event as keyof typeof stages] : undefined;
  const recipientEntry = stage === "landing" && entry === "landing" && query.get("recipient") === "1" && Boolean(attribution.recipientTouch);
  const detail = query.get("detail") ?? "";
  const failed = event === "demoError" || event === "editorError";
  if (failed !== Boolean(detail) || (detail && !failureKinds.has(detail))) return reject(400);
  const timing = query.get("duration");
  if (timing !== null && (event !== "demoReady" || !/^\d{1,6}$/.test(timing) || Number(timing)>120000)) return reject(400);
  let edited: Awaited<ReturnType<typeof findPersonalGift>> = null;
  if (token && (event === "editorReady" || event === "editorError")) {
    const session = await getOrganizerSession();
    edited = await findPersonalGift(token, "edit", session?.email, jar.get(giftGuestCookie)?.value);
    if (!edited || edited.product_type !== product.type) return reject(404);
  }
  if (event === "editorReady" && !edited) return reject(400);
  if (process.env.SLOVESTO_TEST_HANDOFF !== "1" && process.env.ROBOKASSA_MODE !== "test") {
    const { metrikaVisitKey } = bindMetrikaVisit(attribution, jar.get(METRIKA_VISIT_COOKIE)?.value);
    await getPostgresPool().query(`WITH recorded AS (
      INSERT INTO personal_gift_visits(visit_key,product_type,attribution,device,demo_at,create_at,
        entry_kind,browser_family,metrika_visit_key,is_test)
      VALUES($1,$2,$3,$4,CASE WHEN $5 IN ('demo','demoReady') THEN now() END,CASE WHEN $5='create' THEN now() END,$7,$8,$6,$13)
      ON CONFLICT(visit_key,product_type) DO UPDATE SET
        attribution=CASE WHEN EXCLUDED.attribution->>'recipientEntry'='true'
          THEN COALESCE(personal_gift_visits.attribution,'{}'::jsonb) || '{"recipientEntry":true}'::jsonb
          ELSE personal_gift_visits.attribution END,
        demo_at=COALESCE(personal_gift_visits.demo_at,EXCLUDED.demo_at),
        create_at=COALESCE(personal_gift_visits.create_at,EXCLUDED.create_at),
        entry_kind=COALESCE(personal_gift_visits.entry_kind,EXCLUDED.entry_kind),
        metrika_visit_key=COALESCE(personal_gift_visits.metrika_visit_key,EXCLUDED.metrika_visit_key)
      RETURNING demo_at,is_test
    ), signals AS (
      INSERT INTO personal_gift_visit_events(visit_key,product_type,event,detail,duration_ms)
      SELECT $1,$2,$9,$10,$11 FROM recorded WHERE $9::text IS NOT NULL
      ON CONFLICT DO NOTHING
    ), attached AS (
      INSERT INTO personal_gift_visit_links(visit_key,product_type,gift_id)
      SELECT $1,$2,$12 FROM recorded WHERE $12::uuid IS NOT NULL ON CONFLICT DO NOTHING
    ), resumed AS (
      UPDATE personal_gifts g SET attribution=CASE WHEN
        ($3::jsonb->'advertisingTouch'->>'at') > COALESCE(g.attribution->'advertisingTouch'->>'at','')
        AND (COALESCE(g.attribution->'advertisingTouch'->>'direct_campaign_id',g.attribution->'advertisingTouch'->>'utm_campaign') IS NULL
          OR COALESCE($3::jsonb->'advertisingTouch'->>'direct_campaign_id',$3::jsonb->'advertisingTouch'->>'utm_campaign') IS NOT NULL)
        THEN COALESCE(g.attribution,'{}') || jsonb_build_object(
          'consentObserved',true, 'consentVersion',$3::jsonb->>'consentVersion','quality',$3::jsonb->>'quality',
          'firstTouch',COALESCE(g.attribution->'firstTouch',$3::jsonb->'firstTouch'),
          'firstAdvertisingTouch',COALESCE(g.attribution->'firstAdvertisingTouch',g.attribution->'advertisingTouch',$3::jsonb->'firstAdvertisingTouch'),
          'advertisingTouch',$3::jsonb->'advertisingTouch','lastNonDirectTouch',$3::jsonb->'lastNonDirectTouch')
        ELSE g.attribution END
      WHERE g.id=$12 AND $5='editorReady' RETURNING g.id,g.attribution
    ), refined AS (
      UPDATE personal_gift_facts f SET attribution=r.attribution FROM resumed r WHERE f.gift_id=r.id AND r.attribution IS NOT NULL
    )
    SELECT enqueue_metrika_gift_goal('gift_demo_opened','personal_gift_demo',
      md5($6::text || ':' || $2)::uuid,$6,demo_at)
    FROM recorded WHERE $5 IN ('demo','demoReady') AND $6::text IS NOT NULL AND NOT is_test`,
    [visit, product.type, { ...attribution, ...(recipientEntry && { recipientEntry }) }, giftDevice(agent), event, test ? null : metrikaVisitKey ?? null,
      entry || null, giftBrowser(agent), stage ?? null, detail, timing === null ? null : Number(timing), edited?.id ?? null,test]);
  }
  return reject(204);
}
