// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as capture } from "@/app/api/analytics/metrika-visit/route";
import { POST as createGift, PUT as saveGift } from "@/app/api/personal-gifts/[slug]/server/route";
import { POST as insights } from "@/app/api/personal-gifts/[slug]/insights/route";
import { POST as result } from "@/app/api/payments/robokassa/result/route";
import { administerGift } from "@/lib/personal-gifts/access";
import { getPostgresPool } from "@/lib/db/postgres";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { ideaPath, publishedIdeaSlugs } from "@/lib/ideas/published";
import { consumeMagicLink, storeMagicLink } from "@/lib/organizer/repository";
import { createPersonalGiftCheckout } from "@/lib/personal-gifts/payments";
import { giftGuestCookie } from "@/lib/personal-gifts/repository";
import { getPersonalGiftTemplate } from "@/lib/personal-gifts/registry";
import { createGiftAnalyticsTestCookie } from "@/lib/personal-gifts/analytics-test";
import { giftAnalyticsTestCookie } from "@/lib/personal-gifts/analytics-test-cookie";
import { recordGiftCheckoutSignal } from "@/lib/personal-gifts/insights";
import { ADVERTISING_COOKIE, readLandingTouch, updateBrowserAttribution } from "./attribution";
import { deliverMetrikaConversions } from "./metrika-delivery";
import { METRIKA_VISIT_COOKIE } from "./metrika-visit";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => ({ value: jar.get(name) }) }) }));
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: vi.fn() }));

const database = process.env.SLOVESTO_LOCAL_GIFT_TEST_DATABASE;
const isolated = database && new URL(database).hostname === "127.0.0.1" && new URL(database).pathname === "/slovesto_10_3";
const origin = "http://127.0.0.1:4368";
const product = getPersonalGiftTemplate("snow-globe", "v1")!;
const ctx = { params: Promise.resolve({ slug: product.slug }) };
const id = () => randomUUID().replaceAll("-", "");
const buyer = `metrika-gift-${id()}@example.test`;
const merchant = randomUUID();
const password2 = "synthetic-gift-result";
const path = `/api/personal-gifts/${product.slug}`;
const yclid = "9345321787654678456";
const clientId = "8947534998987654321";
const db = () => getPostgresPool();
const jobs = (gift: string) => db().query("SELECT * FROM outbox_events WHERE aggregate_id=$1 ORDER BY event_type", [gift]);
const request = (url: string, method: string, body?: object, token?: string) => new NextRequest(origin + url, {
  method, body: body && JSON.stringify(body), headers: { origin, "content-type": "application/json",
    cookie: [...jar].map(([key, value]) => `${key}=${value}`).join("; "),
    ...(token ? { Authorization: "Bearer " + token } : {}) }
});

beforeAll(async () => {
  if (!isolated) return;
  for (const [k,v] of Object.entries({
    DATABASE_URL: database!, NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: origin,
    PERSONAL_GIFT_TOKEN_SECRET: "synthetic-gift-token-long-enough",
    SLOVESTO_GIFTS_PUBLIC: "1", SLOVESTO_GIFT_CREATE: "1", SLOVESTO_GIFT_RUNTIME_CLEARED: "1",
    SLOVESTO_GIFT_INSIGHTS: "1", SLOVESTO_GIFT_CHECKOUT: "1", SLOVESTO_TEST_HANDOFF: "0",
    ROBOKASSA_MODE: "live", ROBOKASSA_HASH_ALGORITHM: "SHA256",
    ROBOKASSA_LIVE_PASSWORD_1: "synthetic-gift-checkout", ROBOKASSA_LIVE_PASSWORD_2: password2,
    YANDEX_METRIKA_OFFLINE_ENABLED: "false", YANDEX_METRIKA_GIFT_OFFLINE_ENABLED: "false",
    YANDEX_METRIKA_OAUTH_TOKEN: "synthetic-metrika", ADMIN_SESSION_SECRET: "synthetic-admin-session-secret"
  })) vi.stubEnv(k,v);
  await db().query(`DELETE FROM outbox_events WHERE metrika_visit_key IN
    (SELECT id FROM metrika_organizer_visits WHERE yclid=$1 AND client_id=$2)`, [yclid,clientId]);
  await db().query(`INSERT INTO merchant_accounts(id,provider,merchant_login,secret_reference,seller_full_name,seller_inn,seller_tax_status,status)
    VALUES($1,'ROBOKASSA',$2,'fixture','Test seller','000000000000','SELF_EMPLOYED','ACTIVE')`, [merchant, merchant]);
});

afterAll(async () => {
  if (!isolated) return;
  await db().query("UPDATE merchant_accounts SET status='RETIRED' WHERE id=$1", [merchant]);
  await db().end();
  vi.unstubAllEnvs();
});

const article = ideaPath(publishedIdeaSlugs.newYear);

async function attribution(organic?: "yandex" | "google") {
  jar.clear();
  const grant = id();
  const visit = id();
  const startedAt = new Date(Date.now() - 12_000);
  const consentExpiresAt = new Date(Date.now() + 86_400_000).toISOString();
  const landing = "/podarki/snezhnyy-shar";
  const first = readLandingTouch(organic ? article : landing, organic ? "" : "?utm_source=yandex&utm_medium=cpc",
    organic ? `https://${organic === "yandex" ? "yandex.ru" : "google.com"}/` : "", origin, startedAt)!;
  let state = updateBrowserAttribution(null, first, consentExpiresAt);
  for (const [index, page] of [landing, `${landing}/demo`, `${landing}/create`].entries()) {
    const next = readLandingTouch(page, "", origin + article, origin, new Date(+startedAt + index + 1))!;
    state = updateBrowserAttribution(state, next, consentExpiresAt);
  }
  jar.set(ADVERTISING_COOKIE, encodeURIComponent(JSON.stringify({
    ...state, privacyVersion: LEGAL_VERSIONS.privacy
  })));
  jar.set(METRIKA_VISIT_COOKIE, grant + "." + visit);
  expect((await capture(request("/api/analytics/metrika-visit", "POST", {
    grant, visit, startedAt: startedAt.toISOString(), consentExpiresAt, direct: !organic, yclid: organic ? undefined : yclid, clientId,
    consentVersion: LEGAL_VERSIONS.analyticsConsent, privacyVersion: LEGAL_VERSIONS.privacy
  }))).status).toBe(204);
  return grant;
}

async function newGift(visit?: string) {
  const response = await createGift(request(path + "/server", "POST", { creationKey: randomUUID(), visit }), ctx);
  expect(response.status).toBe(201);
  const match = response.headers.get("set-cookie")?.match(new RegExp(`${giftGuestCookie}=([^;]+)`));
  jar.set(giftGuestCookie, match![1]);
  return response.json();
}

it.skipIf(!isolated).each(["direct", "yandex", "google"] as const)("routes all seven goals from %s through a synthetic ResultURL", async (source) => {
  const organic = source === "direct" ? undefined : source;
  const grant = await attribution(organic);
  const visit = randomUUID();
  const demo = path + "/insights?event=demoReady&entry=demo&duration=1234&visit=" + visit;
  expect((await insights(request(demo, "POST"), ctx)).status).toBe(204);
  expect((await insights(request(demo, "POST"), ctx)).status).toBe(204);

  const gift = await newGift(visit);
  if (organic) {
    const firstTouch = (await db().query("SELECT attribution->'firstTouch' AS first FROM personal_gifts WHERE id=$1", [gift.id])).rows[0].first;
    expect(firstTouch).toMatchObject({ landing_path: article, landing_type: "ideaArticle", utm_source: organic, utm_medium: "organic" });
  }
  const editor = path + "/insights?event=editorReady&entry=editor&visit=" + visit;
  expect((await insights(request(editor,"POST",undefined,gift.edit),ctx)).status).toBe(204);
  const measures = await db().query(`SELECT e.event,e.duration_ms,v.entry_kind
    FROM personal_gift_visit_events e JOIN personal_gift_visits v USING(visit_key,product_type)
    WHERE e.visit_key=$1 ORDER BY e.event`, [visit]);
  expect(measures.rows).toEqual([{event:"demo_ready",duration_ms:1234,entry_kind:"demo"},
    {event:"editor_ready",duration_ms:null,entry_kind:"demo"}]);
  expect((await db().query(`SELECT gift_id FROM personal_gift_visit_links WHERE visit_key=$1`,[visit])).rows).toEqual([{gift_id:gift.id}]);
  const save = (revision: number, ready: boolean) => saveGift(request(path + "/server", "PUT", {
    revision, mutation: randomUUID(), photo: null, draft: {
      recipient: "Synthetic recipient", sender: ready ? "Synthetic sender" : "", title: ready ? "Synthetic title" : "",
      theme: "evening", notes: [], main: ready ? { enabled: true, title: "", body: "Synthetic secret letter" } : null
    }
  }, gift.edit), ctx);
  expect((await save(0, false)).status).toBe(200);
  expect((await save(1, true)).status).toBe(200);
  expect((await save(2, false)).status).toBe(200);
  expect((await save(3, true)).status).toBe(200);
  for (let i=0; i<2; i++) expect((await insights(request(path + "/insights?event=preview", "POST", undefined, gift.edit), ctx)).status).toBe(204);
  expect((await insights(request(path + "/insights?event=checkoutClick", "POST", undefined, gift.edit), ctx)).status).toBe(204);
  await recordGiftCheckoutSignal(gift.id,"provider");
  await recordGiftCheckoutSignal(gift.id,"internal");
  const signals = await db().query(`SELECT checkout_clicked_at,checkout_error_at,checkout_error_kind
    FROM personal_gift_facts WHERE gift_id=$1`, [gift.id]);
  expect(signals.rows[0]).toMatchObject({
    checkout_clicked_at:expect.any(Date),checkout_error_at:expect.any(Date),checkout_error_kind:"provider"
  });
  expect((await insights(request(path + "/insights?event=checkoutSaveError", "POST", undefined, gift.edit), ctx)).status).toBe(204);

  const hash = id();
  await storeMagicLink(buyer, hash, new Date(Date.now() + 60_000), { claimPersonalGiftId: gift.id });
  expect((await consumeMagicLink(hash))?.email).toBe(buyer);
  jar.clear();
  const payment = new URL(await createPersonalGiftCheckout({ giftId: gift.id, product, email: buyer, offerAccepted: true, privacyAccepted: true }));
  expect(payment.searchParams.get("OutSum")).toBe("349.00");
  expect((await jobs(gift.id)).rows.map(x => x.event_type)).toEqual([
    "metrika.gift_checkout_started", "metrika.gift_created", "metrika.gift_previewed", "metrika.gift_ready", "metrika.gift_started"
  ]);

  const shps = [...payment.searchParams].filter(([key]) => key.startsWith("Shp_")).sort(([a],[b]) => a.localeCompare(b));
  const invoice = payment.searchParams.get("InvId")!;
  const signature = createHash("sha256").update(["349.00", invoice, password2, ...shps.map(([k,v]) => k + "=" + v)].join(":")).digest("hex");
  const form = new URLSearchParams([...shps, ["OutSum","349.00"], ["InvId",invoice], ["SignatureValue",signature]]);
  for (let i=0; i<2; i++) expect(await (await result(new Request(origin + "/api/payments/robokassa/result", { method:"POST", body:form }))).text()).toBe("OK" + invoice);
  const paid = (await jobs(gift.id)).rows.filter(x => x.event_type === "metrika.gift_paid");
  expect(paid).toHaveLength(1);
  expect(paid[0].payload).toEqual({ amountKopecks: 34900, currency: "RUB" });
  expect((await db().query("SELECT provider_confirmed_at FROM payment_orders WHERE provider_invoice_id=$1", [invoice])).rows[0].provider_confirmed_at).toEqual(paid[0].occurred_at);
  expect((await db().query("SELECT count(*)::int AS n FROM outbox_events WHERE event_type='metrika.gift_demo_opened' AND metrika_visit_key=$1", [paid[0].metrika_visit_key])).rows[0].n).toBe(1);

  const blocked = vi.fn<typeof fetch>();
  expect(await deliverMetrikaConversions(blocked)).toMatchObject({ enabled:false });
  expect(blocked).not.toHaveBeenCalled();

  const card = randomUUID();
  await db().query(`INSERT INTO outbox_events(id,event_type,aggregate_type,aggregate_id,payload,occurred_at,delivery_status,delivery_next_at)
    VALUES(gen_random_uuid(),'metrika.card_created','card',$1,'{}',now(),'pending',now())`, [card]);
  try {
    vi.stubEnv("YANDEX_METRIKA_GIFT_OFFLINE_ENABLED", "true");
    const payloads: string[] = [];
    const fake = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const file = (init?.body as FormData).get("file") as Blob;
      payloads.push(await file.text());
      return Response.json({ uploading:{id:payloads.length,status:"UPLOADED"} });
    });
    await db().query("SELECT pg_sleep(1.05)");
    await deliverMetrikaConversions(fake);
    await deliverMetrikaConversions(fake);
    const goals = payloads.map(csv => csv.split("\n")[1]?.split(",")[1]).sort();
    expect(goals).toEqual(["gift_checkout_started","gift_created","gift_demo_opened","gift_paid","gift_previewed","gift_ready","gift_started"]);
    expect(payloads.every(csv => csv.includes(organic ? clientId : yclid) && !csv.includes(organic ? yclid : clientId))).toBe(true);
    expect(payloads.find(csv => csv.includes("gift_paid"))).toMatch(/(?:Yclid|ClientId),Target,DateTime,Price,Currency\n\d+,gift_paid,\d+,349\.00,RUB/i);
    expect(payloads.filter(csv => /Price|Currency/.test(csv))).toHaveLength(1);
    expect((await jobs(card)).rows[0].delivery_status).toBe("pending");
    expect((await jobs(gift.id)).rows.every(x => x.delivery_status === "submitted")).toBe(true);
    expect(JSON.stringify(payloads)).not.toMatch(/Synthetic|example\.test|https?:|\/p\//);
  } finally {
    vi.stubEnv("YANDEX_METRIKA_GIFT_OFFLINE_ENABLED", "false");
    await db().query("DELETE FROM outbox_events WHERE aggregate_id=$1 OR metrika_visit_key=$2", [card, paid[0].metrika_visit_key]);
    await capture(request("/api/analytics/metrika-visit", "POST", { withdraw: grant }));
  }
});

it.skipIf(!isolated)("excludes refused, withdrawn, test, free and control activity before delivery", async () => {
  jar.clear();
  const refused = await newGift();
  expect((await jobs(refused.id)).rows).toHaveLength(0);

  const grant = await attribution();
  const optedOutVisit = randomUUID();
  const optedOutDemo = path + "/insights?event=demoReady&entry=demo&visit=" + optedOutVisit;
  expect((await insights(request(optedOutDemo,"POST"),ctx)).status).toBe(204);
  const withdrawn = await newGift(optedOutVisit);
  expect((await capture(request("/api/analytics/metrika-visit", "POST", { withdraw: grant }))).status).toBe(204);
  expect((await jobs(withdrawn.id)).rows[0]).toMatchObject({ delivery_status:"unmatchable", delivery_result:{ reason:"consent_withdrawn" } });
  expect((await db().query(`SELECT attribution,metrika_visit_key FROM personal_gifts WHERE id=$1`,[withdrawn.id])).rows[0])
    .toMatchObject({attribution:null,metrika_visit_key:null});
  expect((await db().query("SELECT 1 FROM personal_gift_facts WHERE gift_id=$1",[withdrawn.id])).rowCount).toBe(0);
  expect((await db().query("SELECT 1 FROM personal_gift_visits WHERE visit_key=$1",[optedOutVisit])).rowCount).toBe(0);

  await attribution();
  vi.stubEnv("SLOVESTO_TEST_HANDOFF","1");
  const test = await newGift();
  vi.stubEnv("SLOVESTO_TEST_HANDOFF","0");
  expect((await jobs(test.id)).rows).toHaveLength(0);

  jar.set(giftAnalyticsTestCookie,createGiftAnalyticsTestCookie());
  const qaVisit = randomUUID();
  const qa = await newGift(qaVisit);
  const qaDemo = path + "/insights?event=demoReady&entry=demo&visit=" + qaVisit;
  expect((await insights(request(qaDemo,"POST"),ctx)).status).toBe(204);
  expect((await jobs(qa.id)).rows).toHaveLength(0);
  expect((await db().query("SELECT analytics_test_at FROM personal_gift_facts WHERE gift_id=$1",[qa.id])).rows[0])
    .toMatchObject({analytics_test_at:expect.any(Date)});
  expect((await db().query(`SELECT personal_gift_test_visit(v) AS testing FROM personal_gift_visits v WHERE visit_key=$1`,[qaVisit])).rows)
    .toEqual([{testing:true}]);
  jar.delete(giftAnalyticsTestCookie);

  const free = await newGift();
  await administerGift(free.id,"grant",buyer,"Synthetic reason","invitation");
  const control = await newGift();
  await db().query(`INSERT INTO payment_orders(id,personal_gift_id,personal_gift_reference,amount,payable_amount,list_amount,
    status,currency,provider_order_id,product_code,price_version,provider,is_control_purchase,created_at,updated_at)
    VALUES($1,$2,$2,34900,34900,34900,'CREATED','RUB',$1::uuid::text,'snow-globe-v1','snow-globe-v1','robokassa',true,now(),now())`, [randomUUID(),control.id]);
  vi.stubEnv("YANDEX_METRIKA_GIFT_OFFLINE_ENABLED", "true");
  try {
    const fake = vi.fn<typeof fetch>();
    await deliverMetrikaConversions(fake);
    expect(fake).not.toHaveBeenCalled();
    expect((await jobs(free.id)).rows[0].delivery_result.reason).toBe("free_grant");
    expect((await jobs(control.id)).rows[0].delivery_result.reason).toBe("control_purchase");
  } finally {
    vi.stubEnv("YANDEX_METRIKA_GIFT_OFFLINE_ENABLED", "false");
    await db().query("DELETE FROM outbox_events WHERE aggregate_id=ANY($1::uuid[])", [[free.id,control.id,withdrawn.id]]);
  }
});
