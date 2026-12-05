// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as capture } from "@/app/api/analytics/metrika-visit/route";
import { POST as createCard } from "@/app/api/cards/route";
import { POST as checkout } from "@/app/api/cards/[manageToken]/payment/checkout/route";
import { GET as getPaymentStatus } from "@/app/api/cards/[manageToken]/status/route";
import { POST as worker } from "@/app/api/internal/metrika-offline/send/route";
import { POST as robokassaResult } from "@/app/api/payments/robokassa/result/route";
import { saveContribution } from "@/lib/cards/repository-postgres";
import { grantCardAccess } from "@/lib/cards/access-grants";
import { getPostgresPool } from "@/lib/db/postgres";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { createOrganizerSessionToken, getOrganizerSessionSecret } from "@/lib/organizer/auth";
import { createMerchantAccount } from "@/lib/payments/merchant-accounts";
import { ADVERTISING_COOKIE, readLandingTouch, updateBrowserAttribution } from "./attribution";
import { metrikaUploadComment } from "./metrika-api";
import { deliverMetrikaConversions } from "./metrika-delivery";
import { purgeExpiredMetrikaIdentifiers } from "./metrika-identifiers";
import { METRIKA_VISIT_COOKIE } from "./metrika-visit";

const session = vi.hoisted(() => ({ value: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => name === "organizer_session" ? { value: session.value } : undefined })
}));
vi.mock("@/lib/organizer/service", () => ({ requestOrganizerAccess: vi.fn() }));

const origin = "http://127.0.0.1:3214";
const email = "metrika-organizer@example.test";
const adminEmail = "metrika-admin@example.test";
const password2 = "synthetic-result-key";
const yclid = "985434321876543123";
const clientId = "175642321987654987";
const date = (agoMs = 0) => new Date(Date.now() - agoMs);
const day = 86_400_000;
const key = () => randomUUID().replaceAll("-", "");
const metrikaResponse = (id: number | string, status: string, count = 1) =>
  Response.json({ uploading: { id, status, source_quantity: 1, line_quantity: count } });

describe.runIf(process.env.RUN_METRIKA_DB_TEST === "1")("offline Metrika on isolated PostgreSQL", () => {
  let db: ReturnType<typeof getPostgresPool>;
  const auth = { authorization: "Bearer synthetic-cron" };

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    if (url.hostname !== "127.0.0.1" || url.port !== "5442" || url.username !== "advertising_qa") {
      throw new Error("Use the dedicated advertising QA PostgreSQL cluster on 127.0.0.1:5442.");
    }
    db = getPostgresPool();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", origin);
    vi.stubEnv("NEXT_PUBLIC_YANDEX_METRIKA_COUNTER_ID", "987654321");
    vi.stubEnv("YANDEX_METRIKA_OFFLINE_ENABLED", "true");
    vi.stubEnv("YANDEX_METRIKA_OAUTH_TOKEN", "synthetic-oauth");
    vi.stubEnv("CRON_SECRET", "synthetic-cron");
    vi.stubEnv("ROBOKASSA_HASH_ALGORITHM", "SHA256");
    vi.stubEnv("ROBOKASSA_LIVE_PASSWORD_1", "synthetic-checkout-key");
    vi.stubEnv("ROBOKASSA_TEST_PASSWORD_1", "synthetic-test-checkout-key");
    vi.stubEnv("ROBOKASSA_LIVE_PASSWORD_2", password2);
    vi.stubEnv("ROBOKASSA_TEST_PASSWORD_2", password2);
    vi.stubEnv("CARD_FINAL_PRICE_KOPECKS", "41235");
    vi.stubEnv("PUBLIC_CARD_CREATE_RATE_LIMIT", "50");
    session.value = createOrganizerSessionToken(email, getOrganizerSessionSecret());
    await db.query(`INSERT INTO admin_users (id, email, password_hash, password_salt, role, created_at, updated_at)
      VALUES ($1, $2, 'fixture', 'fixture', 'admin', now(), now()) ON CONFLICT (email) DO NOTHING`, [randomUUID(), adminEmail]);
    for (const status of ["ACTIVE", "TEST"] as const) {
      await createMerchantAccount({
        merchantLogin: `fixture_${key()}`, secretReference: "fixture",
        sellerFullName: "Fixture", sellerInn: "111111111111", sellerTaxStatus: "SELF_EMPLOYED", status
      });
    }
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (db) await db.end();
  });

  const bind = (withYclid = true) => {
    const grant = key();
    const visit = key();
    const startedAt = date(5_000);
    const consentExpiresAt = new Date(Date.now() + 2 * day).toISOString();
    const data = { grant, visit, startedAt: startedAt.toISOString(), consentExpiresAt,
      yclid: withYclid ? yclid : undefined, direct: withYclid,
      consentVersion: LEGAL_VERSIONS.analyticsConsent, privacyVersion: LEGAL_VERSIONS.privacy };
    const firstTouch = readLandingTouch("/", withYclid ? "?utm_source=yandex&utm_medium=cpc&direct_ad_id=9" : "",
      "", origin, startedAt)!;
    const snapshot = updateBrowserAttribution(null, firstTouch, consentExpiresAt);
    const advertising = encodeURIComponent(JSON.stringify({ ...snapshot, privacyVersion: LEGAL_VERSIONS.privacy }));
    return { data, cookie: `${METRIKA_VISIT_COOKIE}=${grant}.${visit}; ${ADVERTISING_COOKIE}=${advertising}` };
  };

  type Binding = ReturnType<typeof bind>;
  const visitRequest = (body: object, cookie = "", requestOrigin = origin) => capture(new NextRequest(
    origin + "/api/analytics/metrika-visit", { method: "POST", body: JSON.stringify(body),
      headers: { origin: requestOrigin, cookie, "content-type": "application/json" } }
  ));

  async function draft(binding?: Binding) {
    const form = new FormData();
    for (const [name, value] of Object.entries({
      recipientName: "QA", occasion: "personal", occasionText: "QA event", fromLabel: "QA",
      organizerName: "QA Organizer", organizerEmail: email, templateId: "school-classic"
    })) form.set(name, value);
    const response = await createCard(new NextRequest(origin + "/api/cards", {
      method: "POST", body: form, headers: { cookie: binding?.cookie ?? "", referer: origin + "/example" }
    }));
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(201);
    expect(JSON.stringify(body)).not.toMatch(/metrikaVisitKey|metrika_visit_key|985434321876543123|175642321987654987/);
    return body.result.card.id as string;
  }

  const jobs = async (card: string) => (await db.query(`
    SELECT id, event_type, occurred_at, payload, delivery_status, delivery_attempts, delivery_upload_id, delivery_result
    FROM outbox_events WHERE aggregate_id = $1 AND delivery_status IS NOT NULL ORDER BY event_type`, [card])).rows;
  const visit = async (card: string) => (await db.query(`
    SELECT v.* FROM metrika_organizer_visits v JOIN cards c ON c.metrika_visit_key = v.id WHERE c.id = $1`, [card])).rows[0];
  const due = async (card: string, event?: string) => db.query(
    "UPDATE outbox_events SET delivery_next_at = now() WHERE aggregate_id = $1 AND delivery_next_at IS NOT NULL AND ($2::text IS NULL OR event_type = $2)",
    [card, event ?? null]
  );
  const send = (fetcher: typeof fetch) => deliverMetrikaConversions(fetcher);

  async function pay(card: string, mode: "live" | "test") {
    vi.stubEnv("ROBOKASSA_MODE", mode);
    const response = await checkout(new Request(origin + "/checkout", {
      method: "POST", body: JSON.stringify({ receiptEmail: email, offerAccepted: true, privacyAccepted: true })
    }), { params: Promise.resolve({ manageToken: card }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    const order = body.checkout.orderId as string;
    const url = new URL(body.checkout.confirmationUrl);
    const invoice = url.searchParams.get("InvId")!;
    const account = url.searchParams.get("Shp_account")!;
    const sum = url.searchParams.get("OutSum")!;
    const status = await getPaymentStatus(new Request(origin + "/status"), { params: Promise.resolve({ manageToken: card }) });
    expect(status.status).toBe(200);
    expect((await status.json()).status.paymentStatus).not.toBe("PAID");
    expect((await jobs(card)).filter((row) => row.event_type === "metrika.card_paid")).toHaveLength(
      Number((await db.query("SELECT count(*) FROM payment_orders WHERE card_id = $1 AND confirmed_payment_mode = 'live'", [card])).rows[0].count > 0)
    );
    const signature = createHash("sha256").update([sum, invoice, password2,
      `Shp_account=${account}`, `Shp_order=${order}`].join(":")).digest("hex");
    const callback = () => robokassaResult(new Request(origin + "/result", {
      method: "POST", body: new URLSearchParams({
        OutSum: sum, InvId: invoice, Shp_order: order, Shp_account: account, SignatureValue: signature
      })
    })).then((response) => response.text());
    expect(await Promise.all([callback(), callback()])).toEqual([`OK${invoice}`, `OK${invoice}`]);
    expect(await callback()).toBe(`OK${invoice}`);
    return order;
  }

  it("queues and processes exactly four confirmed goals from the organizer visit", async () => {
    const original = bind();
    const card = await draft(original); // Card commit wins the race with the browser's keepalive request.
    expect((await jobs(card))[0]).toMatchObject({ event_type: "metrika.card_created", delivery_status: "pending" });
    expect((await visitRequest(original.data, original.cookie)).status).toBe(204);
    expect((await visitRequest({ ...original.data, clientId }, original.cookie)).status).toBe(204);
    expect(await visit(card)).toMatchObject({ yclid, client_id: clientId, counter_id: "987654321" });
    const snapshot = (await db.query("SELECT advertising_attribution FROM cards WHERE id = $1", [card])).rows[0];
    expect(JSON.stringify(snapshot)).not.toMatch(new RegExp(`${yclid}|${clientId}|metrikaVisitKey`));

    const participant = (hash: string | null, source: "participant" | "manual" = "participant", verified = true) =>
      saveContribution({ id: randomUUID(), cardId: card, authorName: "Private", message: "Private", sortOrder: NaN,
        status: "visible", source, participantTokenHash: hash, joinOriginVerified: verified,
        createdAt: date(3_000).toISOString(), updatedAt: date(3_000).toISOString() });
    await Promise.all([participant("a", "manual"), participant("organizer", "participant", false), participant(null)]);
    expect(await jobs(card)).toHaveLength(1);
    await Promise.all([participant("a"), participant("a")]);
    expect((await jobs(card)).map((row) => row.event_type)).toEqual(["metrika.card_created", "metrika.card_first_participant"]);
    await Promise.all([participant("b"), participant("c"), participant("c"), participant("d")]);

    const order = await pay(card, "live");
    await db.query("UPDATE payment_orders SET status = 'REFUNDED', total_refunded_amount = payable_amount WHERE id = $1", [order]);
    await db.query(`UPDATE cards SET payment_status = 'REFUNDED', active_paid_order_id = NULL,
      repurchase_allowed_at = now(), repurchase_expires_at = now() + interval '1 day' WHERE id = $1`, [card]);
    await pay(card, "live");
    const queued = await jobs(card);
    expect(queued.map((row) => row.event_type)).toEqual([
      "metrika.card_activated", "metrika.card_created", "metrika.card_first_participant", "metrika.card_paid"
    ]);
    expect(queued[3].payload).toEqual({ amountKopecks: 41235, currency: "RUB" });
    expect(Number((await db.query("SELECT count(*) FROM payment_orders WHERE card_id = $1 AND confirmed_payment_mode = 'live'",
      [card])).rows[0].count)).toBe(2);

    const files: string[] = [];
    const comments: string[] = [];
    const fake = vi.fn<typeof fetch>(async (input, options) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("https://api-metrika.yandex.net");
      expect(url.pathname).toContain("/counter/987654321/");
      expect(options?.headers).toEqual({ Authorization: "OAuth synthetic-oauth" });
      if (options?.method !== "POST") return metrikaResponse(url.pathname.split("/").at(-1)!, "PROCESSED");
      const comment = url.searchParams.get("comment")!;
      comments.push(comment);
      files.push(await ((options.body as FormData).get("file") as File).text());
      return metrikaResponse(comments.length, "UPLOADED");
    });
    await new Promise((resolve) => setTimeout(resolve, 1_050));
    await Promise.all([send(fake), send(fake), send(fake)]);
    expect(comments.sort()).toEqual(queued.map((row) => metrikaUploadComment(row.id)).sort());
    expect(files).toContainEqual(expect.stringMatching(new RegExp(`^Yclid,Target,DateTime,Price,Currency\\n${yclid},card_paid,\\d+,412\\.35,RUB\\n$`)));
    expect(files.every((file) => !file.includes(clientId) && !file.includes(email) && !file.includes(card))).toBe(true);
    expect((await jobs(card)).every((row) => row.delivery_status === "submitted" && row.delivery_attempts === 1)).toBe(true);
    await due(card);
    await Promise.all([send(fake), send(fake)]);
    expect((await jobs(card)).every((row) => row.delivery_status === "processed" && row.delivery_result.apiStatus === "PROCESSED")).toBe(true);
    expect(comments).toHaveLength(4);
  });

  it("skips refusal, withdrawal, expiration, and test traffic", async () => {
    const refused = bind();
    expect((await visitRequest(refused.data)).status).toBe(400);
    expect((await visitRequest(refused.data, refused.cookie, "https://other.example")).status).toBe(403);
    const noConsent = await draft();
    expect(await jobs(noConsent)).toMatchObject([{ delivery_status: "unmatchable", delivery_result: { reason: "no_consented_visit" } }]);
    await grantCardAccess({ cardId: noConsent, adminEmail, reasonCode: "COMPLIMENTARY", comment: "fixture", expiresAt: null });
    expect((await jobs(noConsent)).map((row) => row.event_type)).toEqual(["metrika.card_created"]);

    const withdrawn = bind();
    expect((await visitRequest({ ...withdrawn.data, clientId }, withdrawn.cookie)).status).toBe(204);
    const thenRevoked = await draft(withdrawn);
    const formerVisit = await visit(thenRevoked);
    expect(formerVisit).toMatchObject({ yclid, client_id: clientId });
    expect((await visitRequest({ withdraw: withdrawn.data.grant })).status).toBe(204);
    await visitRequest({ ...withdrawn.data, clientId }, withdrawn.cookie);
    expect((await db.query("SELECT yclid, client_id FROM metrika_organizer_visits WHERE id=$1", [formerVisit.id])).rows)
      .toEqual([{ yclid: null, client_id: null }]);
    expect((await db.query("SELECT metrika_visit_key, advertising_attribution FROM cards WHERE id=$1", [thenRevoked])).rows)
      .toEqual([{ metrika_visit_key: null, advertising_attribution: null }]);

    const old = bind();
    await visitRequest(old.data, old.cookie);
    const late = await draft(old);
    await db.query("UPDATE metrika_organizer_visits SET started_at = now() - interval '11 days' WHERE id = $1", [(await visit(late)).id]);
    await pay(late, "live");

    const testTraffic = bind();
    await visitRequest(testTraffic.data, testTraffic.cookie);
    const testCard = await draft(testTraffic);
    await db.query("UPDATE cards SET is_test = true WHERE id = $1", [testCard]);
    await pay(testCard, "live");
    const testPayment = await draft();
    await pay(testPayment, "test");
    expect((await jobs(testPayment)).map((row) => row.event_type)).toEqual(["metrika.card_created"]);

    const fake = vi.fn<typeof fetch>();
    await send(fake);
    expect(fake).not.toHaveBeenCalled();
    expect(await jobs(thenRevoked)).toMatchObject([{ delivery_result: { reason: "consent_withdrawn" } }]);
    expect(await jobs(testCard)).toMatchObject([{ delivery_result: { reason: "test_card" } }]);
    expect(await jobs(late)).toMatchObject([
      { event_type: "metrika.card_created", delivery_status: "unmatchable", delivery_result: { reason: "outside_matching_window" } },
      { event_type: "metrika.card_paid", delivery_status: "unmatchable", delivery_result: { reason: "outside_matching_window" } }
    ]);
    expect((await db.query("SELECT confirmed_payment_mode, payable_amount FROM payment_orders WHERE card_id = $1", [late])).rows)
      .toMatchObject([{ confirmed_payment_mode: "live", payable_amount: 41235 }]);
    await db.query("UPDATE metrika_organizer_visits SET expires_at = now() - interval '1 second' WHERE id = $1", [(await visit(late)).id]);
    await purgeExpiredMetrikaIdentifiers();
    expect(await visit(late)).toMatchObject({ yclid: null, client_id: null });
  });

  it("retries an explicit rejection and reconciles unknown uploads without a second POST", async () => {
    const binding = bind(false);
    await visitRequest({ ...binding.data, clientId }, binding.cookie);
    const card = await draft(binding);
    await new Promise((resolve) => setTimeout(resolve, 1_050));
    const fake = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 429 }));
    await send(fake);
    expect(await jobs(card)).toMatchObject([{ delivery_status: "error", delivery_attempts: 1,
      delivery_result: { reason: "upload_rejected", httpStatus: 429 } }]);

    fake.mockImplementationOnce(async (_input, options) => {
      const csv = await ((options!.body as FormData).get("file") as File).text();
      expect(csv).toContain(`ClientId,Target,DateTime\n${clientId},card_created,`);
      throw new Error("Simulated loss of response after accepting the upload");
    });
    await due(card);
    await send(fake);
    expect(await jobs(card)).toMatchObject([{ delivery_status: "unknown", delivery_attempts: 2 }]);
    const { id } = (await jobs(card))[0];
    fake.mockResolvedValueOnce(Response.json({ uploadings: [] }));
    await due(card);
    await send(fake);
    expect(await jobs(card)).toMatchObject([{ delivery_status: "unknown", delivery_result: { reason: "upload_not_found" } }]);
    fake.mockResolvedValueOnce(Response.json({
      uploadings: [{ id: 77, comment: metrikaUploadComment(id), status: "MATCHED", line_quantity: 1, source_quantity: 1 }]
    }));
    await due(card);
    await send(fake);
    expect(await jobs(card)).toMatchObject([{ delivery_status: "submitted", delivery_upload_id: "77" }]);
    fake.mockResolvedValueOnce(metrikaResponse(77, "LINKAGE_FAILURE"));
    await due(card);
    await send(fake);
    expect(await jobs(card)).toMatchObject([{ delivery_status: "unmatchable", delivery_attempts: 2,
      delivery_result: { reason: "yandex_linkage_failure" } }]);
    expect(fake.mock.calls.map(([, options]) => options?.method ?? "GET")).toEqual(["POST", "POST", "GET", "GET", "GET"]);
  });

  it("does no delivery when disabled and keeps a missing identifier local", async () => {
    const binding = bind(false);
    await visitRequest(binding.data, binding.cookie);
    const card = await draft(binding);
    const fake = vi.fn<typeof fetch>();
    vi.stubEnv("YANDEX_METRIKA_OFFLINE_ENABLED", "false");
    try {
      expect(await send(fake)).toEqual({ enabled: false, results: {} });
      expect((await worker(new Request(origin, { method: "POST" }))).status).toBe(401);
      const response = await worker(new Request(origin, { method: "POST", headers: auth }));
      expect(await response.json()).toMatchObject({ ok: true, enabled: false });
      expect(await jobs(card)).toMatchObject([{ delivery_status: "pending", delivery_attempts: 0 }]);
    } finally {
      vi.stubEnv("YANDEX_METRIKA_OFFLINE_ENABLED", "true");
    }
    await db.query("UPDATE outbox_events SET created_at = now() - interval '11 minutes' WHERE aggregate_id = $1", [card]);
    await send(fake);
    expect(fake).not.toHaveBeenCalled();
    expect(await jobs(card)).toMatchObject([{ delivery_status: "unmatchable", delivery_result: { reason: "no_identifier" } }]);
  });

  it("leaves card creation and payment available while Yandex is unresponsive", async () => {
    const binding = bind();
    await visitRequest(binding.data, binding.cookie);
    const existing = await draft(binding);
    await new Promise((resolve) => setTimeout(resolve, 1_050));
    let confirmStart!: () => void;
    let failRequest!: (error: Error) => void;
    const started = new Promise<void>((resolve) => { confirmStart = resolve; });
    const hanging = new Promise<Response>((_resolve, reject) => { failRequest = reject; });
    const fake = vi.fn<typeof fetch>(() => {
      confirmStart();
      return hanging;
    });
    const delivering = send(fake);
    await started;
    try {
      const newCard = await draft();
      await pay(newCard, "live");
      expect((await jobs(newCard)).map((row) => row.event_type)).toEqual(["metrika.card_created", "metrika.card_paid"]);
    } finally {
      failRequest(new Error("API disconnected"));
      await delivering;
    }
    expect(fake).toHaveBeenCalledTimes(1);
    expect(await jobs(existing)).toMatchObject([{ delivery_status: "unknown", delivery_attempts: 1 }]);
  });
});
