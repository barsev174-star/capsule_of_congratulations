import { cookies } from "next/headers";
import { getOrganizerSession } from "@/lib/organizer/session";
import { ADVERTISING_COOKIE, buildAdvertisingSnapshot } from "@/lib/advertising/attribution";
import { bindMetrikaVisit } from "@/lib/advertising/metrika-identifiers";
import { METRIKA_VISIT_COOKIE } from "@/lib/advertising/metrika-visit";
import { getPostgresPool } from "@/lib/db/postgres";
import { consumePublicRateLimit, getPublicClientKey } from "@/lib/security/public-rate-limit";
import { giftDevice, giftInsightsEnabled, recordGiftMilestone } from "@/lib/personal-gifts/insights";
import { findPersonalGift, findPersonalGiftRecipient, giftGuestCookie, giftUuidPattern, personalGiftServerEnabled } from "@/lib/personal-gifts/repository";
import { getPersonalGiftProduct } from "@/lib/personal-gifts/registry";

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
  const token = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ?? "";
  if (/bot|crawler|spider|preview|facebookexternalhit/i.test(request.headers.get("user-agent") ?? "")) return reject(204);
  if (event==="opened" || event==="completed" || event==="scene" || event==="read" || event==="finaleEnd") {
    const gift = await findPersonalGiftRecipient(token);
    const session = await getOrganizerSession();
    if (!gift || gift.kind === "TEST" || gift.product_type !== product.type || (session && session.email === gift.owner_email)) return reject(404);
    await recordGiftMilestone(gift.gift_id, event);
    return reject(204);
  }
  if (event === "preview") {
    const session = await getOrganizerSession();
    const gift = await findPersonalGift(token, "edit", session?.email, jar.get(giftGuestCookie)?.value);
    if (!gift || gift.product_type !== product.type || !product.isReady(gift.draft)) return reject(404);
    await recordGiftMilestone(gift.id, "preview");
    return reject(204);
  }
  const visit = query.get("visit") ?? "";
  if (!giftUuidPattern.test(visit) || !["visit", "demo", "create"].includes(event ?? "")) return reject(400);
  if (process.env.SLOVESTO_TEST_HANDOFF !== "1" && process.env.ROBOKASSA_MODE !== "test") {
    const { metrikaVisitKey } = bindMetrikaVisit(attribution, jar.get(METRIKA_VISIT_COOKIE)?.value);
    await getPostgresPool().query(`WITH recorded AS (
      INSERT INTO personal_gift_visits(visit_key,product_type,attribution,device,demo_at,create_at)
      VALUES($1,$2,$3,$4,CASE WHEN $5='demo' THEN now() END,CASE WHEN $5='create' THEN now() END)
      ON CONFLICT(visit_key,product_type) DO UPDATE SET demo_at=COALESCE(personal_gift_visits.demo_at,EXCLUDED.demo_at),
        create_at=COALESCE(personal_gift_visits.create_at,EXCLUDED.create_at)
      RETURNING demo_at
    )
    SELECT enqueue_metrika_gift_goal('gift_demo_opened','personal_gift_demo',
      md5($6::text || ':' || $2)::uuid,$6,demo_at)
    FROM recorded WHERE $5='demo' AND $6::text IS NOT NULL`,
    [visit, product.type, attribution, giftDevice(request.headers.get("user-agent") ?? ""), event, metrikaVisitKey ?? null]);
  }
  return reject(204);
}
