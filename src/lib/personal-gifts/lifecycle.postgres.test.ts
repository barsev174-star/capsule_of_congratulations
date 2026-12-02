import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getPostgresPool } from "@/lib/db/postgres";
import { buildAdvertisingSnapshot } from "@/lib/advertising/attribution";
import { revokePaymentOrder } from "@/lib/payments/admin";
import { syncRobokassaRefund } from "@/lib/payments/repository";
import { controlCheckoutAllowed, createPersonalGiftCheckout, confirmPersonalGiftPayment } from "./payments";
import { getPersonalGiftTemplate } from "./registry";
import {
  createPersonalGift, findPersonalGift, giftSnapshot, findPersonalGiftRecipient, getPersonalGiftHandoff, personalGuestSecret,
  publishPersonalGift, publishPersonalGiftTest, savePersonalGift
} from "./repository";
import { sendPersonalGiftEmail } from "./email";

const mocks = vi.hoisted(() => ({ refundState: vi.fn(), sendEmail: vi.fn() }));
vi.mock("@/lib/payments/robokassa", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/payments/robokassa")>(), getRobokassaRefundState: mocks.refundState
}));
vi.mock("@/lib/email/transport", () => ({
  hasConfiguredEmailTransport: () => true, sendTransactionalEmail: mocks.sendEmail
}));

const database = process.env.SLOVESTO_LOCAL_GIFT_TEST_DATABASE;
const selected = database ? new URL(database) : null;
const stage = selected?.hostname === "127.0.0.1" && selected.pathname === "/slovesto_10_3";
const product = getPersonalGiftTemplate("snow-globe", "v1")!;
const buyer = `fixture-${randomUUID()}@example.test`;
const merchant = randomUUID();
const admin = randomUUID();
const draft = { recipient: "Маша", sender: "Андрей", title: "Тепло зимы", theme: "dawn", main: null,
  notes: [1, 2, 3].map((toy) => ({ toy, title: "", body: "Тестовое послание" })) };

beforeAll(async () => {
  if (!stage) return;
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("DATABASE_URL", database!);
  vi.stubEnv("PERSONAL_GIFT_TOKEN_SECRET", "test-only-personal-gift-transaction-secret");
  vi.stubEnv("SLOVESTO_GIFT_CHECKOUT", "1");
  vi.stubEnv("SLOVESTO_GIFT_HANDOFF", "1");
  vi.stubEnv("SLOVESTO_TEST_HANDOFF", "1");
  vi.stubEnv("ROBOKASSA_MODE", "test");
  vi.stubEnv("ROBOKASSA_TEST_PASSWORD_1", "fixture-password1");
  vi.stubEnv("ROBOKASSA_TEST_PASSWORD_2", "fixture-password2");
  await getPostgresPool().query(`INSERT INTO merchant_accounts
    (id,provider,merchant_login,secret_reference,seller_full_name,seller_inn,seller_tax_status,status)
    VALUES ($1,'ROBOKASSA',$2,'fixture','Test seller','000000000000','SELF_EMPLOYED','TEST')`, [merchant, merchant]);
  await getPostgresPool().query(`INSERT INTO admin_users(id,email,password_hash,password_salt,role,created_at,updated_at)
    VALUES ($1,$2,'test-only-no-login','test-only-no-login','admin',now(),now())`, [admin, buyer]);
});

afterAll(async () => {
  if (!stage) return;
  await getPostgresPool().end();
  vi.unstubAllEnvs();
});

async function checkout(mainOnly = false) {
  const creation = randomUUID();
  const guest = personalGuestSecret(creation);
  const gift = (await createPersonalGift(product, creation, guest, buyer, buildAdvertisingSnapshot()))!;
  const content = mainOnly ? { ...draft, notes: [], main: { enabled: true, title: "", body: "Тестовое письмо" } } : draft;
  await savePersonalGift(product, gift.edit, buyer, undefined, 0, randomUUID(), content, null, null);
  if (mainOnly) await getPostgresPool().query("UPDATE personal_gifts SET readiness='INCOMPLETE' WHERE id=$1", [gift.id]);
  const url = new URL(await createPersonalGiftCheckout({
    giftId: gift.id, product, email: buyer, offerAccepted: true, privacyAccepted: true
  }));
  const payload = Object.fromEntries([...url.searchParams].filter(([key]) => key.startsWith("Shp_")));
  const payment = { invoiceId: url.searchParams.get("InvId")!, merchantAccountId: payload.Shp_account,
    outSum: url.searchParams.get("OutSum")!, payload, mode: "test" as const };
  return { gift, payment, url };
}

it.skipIf(!stage)("publishes atomically after confirmation, emails scoped links, and revokes after a verified refund", async () => {
  const { gift, payment, url } = await checkout(true);
  expect(payment.outSum).toBe("349.00");
  expect(JSON.parse(decodeURIComponent(url.searchParams.get("Receipt")!)).items[0].cost).toBe(349);
  expect(await publishPersonalGift(gift.manage, buyer)).toBeNull();
  expect(await findPersonalGift(gift.edit, "edit", "other@example.test")).toBeNull();
  expect(await getPersonalGiftHandoff(gift.id, buyer)).toBeNull();
  await expect(confirmPersonalGiftPayment({ ...payment, outSum: "349.001" })).rejects.toThrow();
  const confirmed = await confirmPersonalGiftPayment(payment);
  expect(confirmed.newlyPaid).toBe(true);
  const publications = await Promise.all([publishPersonalGift(gift.manage, buyer), publishPersonalGift(gift.manage, buyer)]);
  const token = publications[0]!;
  expect(token).toMatch(/^[\w-]{43}$/);
  expect(publications[1]).toBe(token);
  expect(await getPersonalGiftHandoff(gift.id, buyer)).toEqual({ path: `/p/${token}`, canGenerateQr: true });
  expect(await getPersonalGiftHandoff(gift.id, "other@example.test")).toBeNull();
  expect(await savePersonalGift(product, gift.edit, buyer, undefined, 1, randomUUID(), draft, null, null)).toEqual({ locked: true });
  expect(await sendPersonalGiftEmail(gift.id, "paid")).toBe("sent");
  expect(await sendPersonalGiftEmail(gift.id, "paid", { retry: true })).toBe("limited");
  expect(await sendPersonalGiftEmail(gift.id, "ready", { email: buyer })).toBe("sent");
  const readyMessage = mocks.sendEmail.mock.lastCall?.[0];
  expect(readyMessage.to).toBe(buyer);
  expect(readyMessage.text).toContain("/p/" + token);
  expect(readyMessage.text).toContain("/p/manage/" + gift.manage);
  expect(await sendPersonalGiftEmail(gift.id, "ready", { email: buyer, retry: true })).toBe("limited");
  const recipient = "recipient@example.test";
  await expect(sendPersonalGiftEmail(gift.id,"recipient",{email:buyer,recipient})).resolves.toBe("unavailable");
  const blocked = randomUUID()+"@example.test";
  const addressKey = createHmac("sha256",process.env.PERSONAL_GIFT_TOKEN_SECRET!).update("recipient-mail:"+blocked).digest("hex");
  await getPostgresPool().query("INSERT INTO personal_gift_email_suppressions(address_key) VALUES($1)",[addressKey]);
  try {
    await expect(sendPersonalGiftEmail(gift.id,"recipient",{email:buyer,recipient:blocked,rightsVersion:"personal-gift-recipient-address-v1"})).resolves.toBe("unavailable");
  } finally { await getPostgresPool().query("DELETE FROM personal_gift_email_suppressions WHERE address_key=$1",[addressKey]); }
  expect(await sendPersonalGiftEmail(gift.id, "recipient", { email: buyer, recipient, rightsVersion: "personal-gift-recipient-address-v1" })).toBe("sent");
  expect(mocks.sendEmail.mock.lastCall?.[0]).toMatchObject({ to: recipient, text: expect.stringContaining(`/p/${token}`) });
  expect(mocks.sendEmail.mock.lastCall?.[0].text).not.toContain(gift.manage);

  const requestId = randomUUID();
  await getPostgresPool().query(`INSERT INTO payment_refunds(id,order_id,provider_refund_id,amount,status)
    VALUES ($1,$2,$3,34900,'PROCESSING')`, [randomUUID(), confirmed.orderId, requestId]);
  mocks.refundState.mockResolvedValue({ requestId, amount: 348.99, label: "finished" });
  await expect(syncRobokassaRefund(requestId)).rejects.toThrow();
  expect(await findPersonalGiftRecipient(token)).not.toBeNull();
  mocks.refundState.mockResolvedValue({ requestId, amount: 349, label: "finished" });
  await expect(syncRobokassaRefund(requestId)).resolves.toBe("finished");
  await expect(syncRobokassaRefund(requestId)).resolves.toBe("finished");
  expect(await findPersonalGiftRecipient(token)).toBeNull();
  expect(await getPersonalGiftHandoff(gift.id, buyer)).toBeNull();
  expect(await publishPersonalGift(gift.manage, buyer)).toBeNull();
  expect((await confirmPersonalGiftPayment(payment)).newlyPaid).toBe(false);
  expect(await findPersonalGiftRecipient(token)).toBeNull();
  const {administerGift}=await import("./access");
  expect(await administerGift(gift.id,"restore",buyer,"После полного возврата","")).toBe(false);
  expect(await administerGift(gift.id,"grant",buyer,"Отдельная компенсация","compensation")).toBe(true);
  expect(await findPersonalGiftRecipient(token)).not.toBeNull();
  expect((await getPostgresPool().query("SELECT status FROM payment_orders WHERE id=$1",[confirmed.orderId])).rows[0].status).toBe("REFUNDED");
});

it.skipIf(!stage)("closes expired, revoked and development-only publications", async () => {
  const { gift, payment } = await checkout();
  const privateTestLink = (await publishPersonalGiftTest(gift.manage, buyer))!;
  expect(await findPersonalGiftRecipient(privateTestLink)).not.toBeNull();
  vi.stubEnv("NODE_ENV", "production");
  try { expect(await findPersonalGiftRecipient(privateTestLink)).toBeNull(); }
  finally { vi.stubEnv("NODE_ENV", "development"); }
  const { orderId } = await confirmPersonalGiftPayment(payment);
  const token = (await publishPersonalGift(gift.manage, buyer))!;
  const db = getPostgresPool();
  await db.query("UPDATE personal_gift_publications SET expires_at=now()-interval '1 second' WHERE gift_id=$1 AND kind='PAID'", [gift.id]);
  expect(await findPersonalGiftRecipient(token)).toBeNull();
  await db.query("UPDATE personal_gift_publications SET expires_at=now()+interval '1 day' WHERE gift_id=$1 AND kind='PAID'", [gift.id]);
  expect(await findPersonalGiftRecipient(token)).not.toBeNull();
  await revokePaymentOrder({ orderId, adminEmail: buyer, reason: "OTHER", comment: "Локальная проверка" });
  expect(await findPersonalGiftRecipient(token)).toBeNull();
  expect(await getPersonalGiftHandoff(gift.id, buyer)).toBeNull();
  expect(await publishPersonalGift(gift.manage, buyer)).toBeNull();
});

it.skipIf(!stage)("grants and rotates a free handoff while preserving a later confirmed invoice", async()=>{
  const {administerGift}=await import("./access");
  const {gift,payment}=await checkout();
  const operate=(action:Parameters<typeof administerGift>[1])=>administerGift(gift.id,action,buyer,"Контрольная проверка","invitation");
  expect(await operate("grant")).toBe(true);
  expect(await operate("grant")).toBe(false);
  expect(await getPersonalGiftHandoff(gift.id,buyer)).toBeNull();
  const db=getPostgresPool();
  const state=async()=> (await db.query("SELECT payment_status,publication_status,expires_at,access_revoked_at FROM personal_gifts WHERE id=$1",[gift.id])).rows[0];
  expect(await state()).toMatchObject({payment_status:"UNPAID",publication_status:"DRAFT"});
  expect(await sendPersonalGiftEmail(gift.id,"paid")).toBe("unavailable");
  const token=(await publishPersonalGift(gift.manage,buyer))!;
  expect((await findPersonalGiftRecipient(token))?.kind).toBe("FREE");
  expect(await operate("revoke")).toBe(true);
  expect(await findPersonalGiftRecipient(token)).toBeNull();
  expect(await operate("restore")).toBe(true);
  expect(await findPersonalGiftRecipient(token)).not.toBeNull();
  const expiry=(await state()).expires_at;
  expect(await operate("extend")).toBe(true);
  expect((await state()).expires_at.getTime()).toBeGreaterThan(expiry.getTime());
  expect(await operate("rotate")).toBe(true);
  expect(await findPersonalGiftRecipient(token)).toBeNull();
  expect((await getPersonalGiftHandoff(gift.id,buyer))?.path).not.toEqual("/p/"+token);
  expect((await confirmPersonalGiftPayment(payment)).newlyPaid).toBe(true);
  expect((await confirmPersonalGiftPayment(payment)).newlyPaid).toBe(false);
  expect(await operate("revoke")).toBe(true);
  expect((await state()).payment_status).toBe("PAID");
  expect((await db.query("SELECT status FROM payment_orders WHERE personal_gift_reference=$1",[gift.id])).rows).toEqual([{status:"PAID"}]);
});

it.skipIf(!stage)("honours product restrictions without changing issued links or existing invoices",async()=>{
  const {configuredBySlug}=await import("./product-settings");
  const {getPersonalGiftActions}=await import("./registry");
  const {administerGift}=await import("./access");
  const db=getPostgresPool();
  const prior=(await db.query("SELECT * FROM gift_product_settings WHERE product_type=$1",[product.type])).rows[0];
  const setPrice=(price:number)=> db.query(`INSERT INTO gift_product_settings VALUES($1,true,true,true,true,$2,12)
    ON CONFLICT(product_type) DO UPDATE SET catalog=true,demo=true,creation=true,checkout=true,price_kopecks=$2`,[product.type,price]);
  try {
    await setPrice(24900);
    const {gift,payment,url}=await checkout();
    expect(payment.outSum).toBe("249.00");
    await setPrice(34900);
    const current=(await configuredBySlug(product.slug))!;
    const oldDraft=(await findPersonalGift(gift.edit,"edit",buyer))!;
    expect(giftSnapshot(oldDraft,true,current).checkoutPriceKopecks).toBe(24900);
    const unchanged=await createPersonalGiftCheckout({giftId:gift.id,product,email:buyer,offerAccepted:true,privacyAccepted:true});
    expect(unchanged).toBe(url.href);
    const next=await checkout();
    expect(next.payment.outSum).toBe("349.00");

    await administerGift(gift.id,"grant",buyer,"Тест условий продукта","invitation");
    const token=(await publishPersonalGift(gift.manage,buyer))!;
    await db.query("UPDATE gift_product_settings SET catalog=false,demo=false,creation=false,checkout=false,price_kopecks=31900,retention_months=6 WHERE product_type=$1",[product.type]);
    const configured=(await configuredBySlug(product.slug))!;
    expect(getPersonalGiftActions(configured)).toEqual({demo:null,create:null,salesOpen:false});
    expect(await findPersonalGiftRecipient(token)).not.toBeNull();
    expect((await db.query("SELECT payable_amount FROM payment_orders WHERE personal_gift_reference=$1",[gift.id])).rows[0].payable_amount).toBe(24900);
    expect((await confirmPersonalGiftPayment(payment)).newlyPaid).toBe(true);
    expect(await findPersonalGiftRecipient(token)).not.toBeNull();
  } finally{
    if(prior) await db.query("UPDATE gift_product_settings SET catalog=$2,demo=$3,creation=$4,checkout=$5,price_kopecks=$6,retention_months=$7 WHERE product_type=$1",[product.type,prior.catalog,prior.demo,prior.creation,prior.checkout,prior.price_kopecks,prior.retention_months]);
    else await db.query("DELETE FROM gift_product_settings WHERE product_type=$1",[product.type]);
  }
});

it.skipIf(!stage)("limits a live-mode control invoice to its verified owner, gift and time window", async () => {
  const db = getPostgresPool();
  const key = randomUUID();
  const gift = (await createPersonalGift(product,key,personalGuestSecret(key),buyer,buildAdvertisingSnapshot()))!;
  await savePersonalGift(product,gift.edit,buyer,undefined,0,randomUUID(),draft,null,null);
  const localMerchant = randomUUID();
  const args = {giftId:gift.id, product,email:buyer,offerAccepted:true,privacyAccepted:true};
  vi.stubEnv("ROBOKASSA_MODE","live");
  vi.stubEnv("ROBOKASSA_LIVE_PASSWORD_1","local-only");
  vi.stubEnv("ROBOKASSA_LIVE_PASSWORD_2","local-only");
  vi.stubEnv("SLOVESTO_GIFT_CHECKOUT","0");
  try {
    await db.query(`INSERT INTO merchant_accounts(id,provider,merchant_login,secret_reference,seller_full_name,seller_inn,seller_tax_status,status)
      VALUES($1,'ROBOKASSA',$2,'fixture','Local fixture','000000000000','SELF_EMPLOYED','ACTIVE')`,[localMerchant,localMerchant]);
    await expect(createPersonalGiftCheckout(args)).rejects.toThrow();
    await db.query("INSERT INTO personal_gift_control_checkouts VALUES($1,$2,now()+interval '20 minutes')",[gift.id,buyer]);
    expect(await controlCheckoutAllowed(randomUUID(),buyer)).toBe(false);
    expect(await controlCheckoutAllowed(gift.id,"other@example.test")).toBe(false);
    await expect(createPersonalGiftCheckout({...args,email:"other@example.test"})).rejects.toThrow();
    const url = new URL(await createPersonalGiftCheckout(args));
    expect(url.searchParams.get("OutSum")).toBe("349.00");
    expect(await createPersonalGiftCheckout(args)).toBe(url.href);
    const orders = await db.query("SELECT payable_amount,is_control_purchase FROM payment_orders WHERE personal_gift_id=$1",[gift.id]);
    expect(orders.rows).toEqual([{payable_amount:34900,is_control_purchase:true}]);
    await db.query("UPDATE personal_gift_control_checkouts SET expires_at=now() WHERE gift_id=$1",[gift.id]);
    await expect(createPersonalGiftCheckout(args)).rejects.toThrow();
  } finally {
    await db.query("UPDATE merchant_accounts SET status='RETIRED' WHERE id=$1",[localMerchant]);
    vi.stubEnv("ROBOKASSA_MODE","test");
    vi.stubEnv("SLOVESTO_GIFT_CHECKOUT","1");
  }
});
