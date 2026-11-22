// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ADVERTISING_COOKIE, readLandingTouch, updateBrowserAttribution } from "./attribution";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { createOrganizerSessionToken, getOrganizerSessionSecret } from "@/lib/organizer/auth";
import { getPostgresPool } from "@/lib/db/postgres";
import { saveContribution, purgeCardToTombstone } from "@/lib/cards/repository-postgres";
import { purgeSecondaryRetentionData } from "@/lib/retention/repository";
import { getAcquisitionAnalytics } from "@/lib/admin/acquisition-analytics";
import { createMerchantAccount } from "@/lib/payments/merchant-accounts";
import { POST as createCard } from "@/app/api/cards/route";
import { POST as checkout } from "@/app/api/cards/[manageToken]/payment/checkout/route";
import { POST as invite } from "@/app/api/cards/[manageToken]/invitation/route";
import { POST as robokassaResult } from "@/app/api/payments/robokassa/result/route";

const session = vi.hoisted(() => ({ value: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => name === "organizer_session" && session.value ? { value: session.value } : undefined
  })
}));
vi.mock("@/lib/organizer/service", () => ({ requestOrganizerAccess: vi.fn() }));

describe.runIf(process.env.RUN_ADVERTISING_DB_TEST === "1")("advertising facts on an isolated PostgreSQL cluster", () => {
  const email = "advertising-stage-a@example.test";
  const origin = "http://127.0.0.1:3214";
  const password2 = "synthetic-test-key";
  const marketingPath = "/example";
  let db: ReturnType<typeof getPostgresPool>;

  beforeAll(() => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    if (url.hostname !== "127.0.0.1" || url.port !== "5442" || url.username !== "advertising_qa") {
      throw new Error("Use the dedicated advertising QA PostgreSQL cluster on 127.0.0.1:5442.");
    }
    db = getPostgresPool();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", origin);
    vi.stubEnv("ROBOKASSA_HASH_ALGORITHM", "SHA256");
    vi.stubEnv("ROBOKASSA_LIVE_PASSWORD_1", "synthetic-checkout-key");
    vi.stubEnv("ROBOKASSA_TEST_PASSWORD_1", "synthetic-test-checkout-key");
    vi.stubEnv("ROBOKASSA_LIVE_PASSWORD_2", password2);
    vi.stubEnv("ROBOKASSA_TEST_PASSWORD_2", password2 + "-test");
    vi.stubEnv("CARD_FINAL_PRICE_KOPECKS", "41235");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (db) await db.end();
  });

  async function createAdvertisedCard(campaign: string) {
    const touch = readLandingTouch(marketingPath,
      `?utm_source=yandex&utm_medium=cpc&utm_campaign=${campaign}&direct_campaign_id=19&direct_group_id=20&direct_ad_id=21`,
      "", origin, new Date())!;
    const browser = updateBrowserAttribution(null, touch, new Date(Date.now() + 86_400_000).toISOString());
    const value = encodeURIComponent(JSON.stringify({ ...browser, privacyVersion: LEGAL_VERSIONS.privacy }));
    const form = new FormData();
    for (const [key, input] of Object.entries({
      recipientName: "QA", occasion: "personal", occasionText: "QA event", fromLabel: "QA",
      organizerName: "QA Organizer", organizerEmail: email, templateId: "school-classic"
    })) form.set(key, input);
    const response = await createCard(new NextRequest(origin + "/api/cards", {
      method: "POST", body: form,
      headers: { cookie: `${ADVERTISING_COOKIE}=${value}`, referer: origin + marketingPath }
    }));
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(201);
    return body.result.card.id as string;
  }

  async function pay(cardId: string, mode: "live" | "test", legacy = false) {
    vi.stubEnv("ROBOKASSA_MODE", mode);
    const merchant = await createMerchantAccount({
      merchantLogin: `fixture_${mode}_${randomUUID()}`, secretReference: "fixture",
      sellerFullName: "Fixture", sellerInn: "111111111111", sellerTaxStatus: "SELF_EMPLOYED",
      status: mode === "live" ? "ACTIVE" : "TEST"
    });
    session.value = createOrganizerSessionToken(email, getOrganizerSessionSecret());
    const response = await checkout(new Request(origin + "/checkout", {
      method: "POST", body: JSON.stringify({ receiptEmail: email, offerAccepted: true, privacyAccepted: true })
    }), { params: Promise.resolve({ manageToken: cardId }) });
    const body = await response.json();
    expect(response.status).toBe(200);
    const url = new URL(body.checkout.confirmationUrl);
    const invoice = url.searchParams.get("InvId")!;
    const outSum = url.searchParams.get("OutSum")!;
    const order = body.checkout.orderId;
    const receipt = JSON.parse(decodeURIComponent(url.searchParams.get("Receipt")!));
    expect(outSum).toBe("412.35");
    expect(receipt.items[0].cost).toBe(412.35);
    expect(url.searchParams.get("IsTest")).toBe(mode === "test" ? "1" : null);
    if (legacy) await db.query("UPDATE payment_attempts SET checkout_mode = NULL WHERE order_id = $1", [order]);

    const signature = createHash("sha256")
      .update([outSum, invoice, mode === "test" ? password2 + "-test" : password2,
        `Shp_account=${merchant.id}`, `Shp_order=${order}`].join(":")).digest("hex");
    const result = () => robokassaResult(new Request(origin + "/result", {
      method: "POST",
      body: new URLSearchParams({ OutSum: outSum, InvId: invoice, Shp_order: order, Shp_account: merchant.id, SignatureValue: signature })
    }));
    expect(await (await result()).text()).toBe(`OK${invoice}`);
    expect(await (await result()).text()).toBe(`OK${invoice}`);
    const { rows } = await db.query("SELECT count(*)::int AS count FROM payment_events WHERE order_id = $1", [order]);
    expect(rows[0].count).toBe(1);
    return order;
  }

  it("retains source, invitation, activation and confirmed payment after both retention passes", async () => {
    const campaign = `stage-a-${randomUUID().slice(0, 6)}`;
    const cardId = await createAdvertisedCard(campaign);
    await db.query("UPDATE cards SET collection_status = 'OPEN', collection_opened_at = now() WHERE id = $1", [cardId]);
    const participant = async (token: string | null, source: "participant" | "manual", verified?: boolean) => {
      const now = new Date().toISOString();
      await saveContribution({
        id: randomUUID(), cardId, authorName: "Fixture", message: "Test greeting", status: "visible",
        source, sortOrder: Number.NaN, participantTokenHash: token, joinOriginVerified: verified,
        createdAt: now, updatedAt: now
      });
    };
    const invitation = (method: string) => invite(new Request(origin + "/invite", {
      method: "POST", body: JSON.stringify({ method }), headers: { "Content-Type": "application/json" }
    }), { params: Promise.resolve({ manageToken: cardId }) });
    session.value = "";
    expect((await invitation("copy_link")).status).toBe(403);
    session.value = createOrganizerSessionToken(email, getOrganizerSessionSecret());
    expect((await invitation("copy_link")).status).toBe(204);
    expect((await invitation("native_share")).status).toBe(204);
    await Promise.all([participant("a", "participant", true), participant("a", "participant", true),
      participant(null, "manual"), participant("organizer", "participant", false), participant(null, "participant", true)]);
    const facts = async () => (await db.query(
      `SELECT advertising_attribution, advertising_attribution_at, first_invitation_at, first_invitation_method, collection_opened_at,
              first_external_participant_at, third_external_participant_at, purged_participation_counts
       FROM cards WHERE id = $1`, [cardId])).rows[0];
    expect((await facts()).third_external_participant_at).toBeNull();
    await Promise.all([participant("b", "participant", true), participant("c", "participant", true)]);
    const before = await facts();
    expect(before).toMatchObject({
      advertising_attribution: {
        entryPoint: "api", creationPath: "/example", quality: "complete_tags",
        firstTouch: { utm_campaign: campaign }, advertisingTouch: { direct_ad_id: "21" }
      },
      advertising_attribution_at: expect.any(Date), first_invitation_method: "copy_link", first_invitation_at: expect.any(Date),
      collection_opened_at: expect.any(Date), first_external_participant_at: expect.any(Date),
      third_external_participant_at: expect.any(Date)
    });

    const order = await pay(cardId, "live", true);
    const modernCard = await createAdvertisedCard(`${campaign}-modern`);
    const modernOrder = await pay(modernCard, "live");
    const testCard = await createAdvertisedCard(`${campaign}-test`);
    const testOrder = await pay(testCard, "test");
    const testFlagCard = await createAdvertisedCard(`${campaign}-internal`);
    await db.query("UPDATE cards SET is_test = true WHERE id = $1", [testFlagCard]);

    const result = await purgeSecondaryRetentionData(new Date(Date.now() + 100 * 86_400_000));
    expect(result.telemetry).toBeGreaterThanOrEqual(3);
    expect(result.paymentAttemptsSanitized).toBeGreaterThanOrEqual(3);
    expect(result.paymentEventsSanitized).toBeGreaterThanOrEqual(3);
    await purgeCardToTombstone(cardId);
    await expect(participant("post-purge", "participant", true)).rejects.toThrow("Открытка больше недоступна");
    expect(await facts()).toEqual({
      ...before,
      purged_participation_counts: {
        submissions: 7, externalSubmissions: 5, identifiedParticipants: 3, missingParticipantId: 1,
        manualSubmissions: 1, legacyExternalSubmissions: 0
      }
    });
    const { rows } = await db.query(
      `SELECT o.id, o.confirmed_payment_mode, o.provider_confirmed_at, a.confirmation_url, e.payload
       FROM payment_orders o JOIN payment_attempts a ON a.order_id = o.id JOIN payment_events e ON e.order_id = o.id
       WHERE o.id = ANY($1::uuid[])`, [[order, modernOrder, testOrder]]);
    expect(rows).toEqual(expect.arrayContaining([
      { id: order, confirmed_payment_mode: "live", provider_confirmed_at: expect.any(Date), confirmation_url: null, payload: null },
      { id: modernOrder, confirmed_payment_mode: "live", provider_confirmed_at: expect.any(Date), confirmation_url: null, payload: null },
      { id: testOrder, confirmed_payment_mode: "test", provider_confirmed_at: expect.any(Date), confirmation_url: null, payload: null }
    ]));
    const report = await getAcquisitionAnalytics(null);
    expect(report?.sources.find((row) => row.campaign === campaign)).toMatchObject({
      landing: "example", paid: 1, grossKopecks: 41235, withGreeting: 1
    });
    expect(report?.sources.find((row) => row.campaign === `${campaign}-test`)?.paid).toBe(0);
    expect(report?.sources.find((row) => row.campaign === `${campaign}-internal`)).toBeUndefined();
  });
});
