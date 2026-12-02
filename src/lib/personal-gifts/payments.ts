import { configuredProduct } from "./product-settings";
import { randomUUID } from "node:crypto";
import { getPostgresPool } from "@/lib/db/postgres";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { getActiveRobokassaMerchantAccount } from "@/lib/payments/merchant-accounts";
import { buildRobokassaCheckoutUrl, getRobokassaConfig, getRobokassaMode, robokassaAmountMatches } from "@/lib/payments/robokassa";
import { personalGiftCheckoutEnabled, type PersonalGiftProduct } from "./registry";
import { giftUuidPattern, withPersonalGiftTransaction } from "./repository";
import { personalGiftOfferVersion } from "./terms";

type PaymentMode = ReturnType<typeof getRobokassaMode>;
export const personalGiftPaymentKind = "personal-gift";

export class PersonalGiftPaymentError extends Error {}

// Only an operator can provision a row. The email at the caller comes from the verified session.
export async function controlCheckoutAllowed(giftId: string, email?: string) {
  if (!email || getRobokassaMode() !== "live") return false;
  const result = await getPostgresPool().query(
    "SELECT 1 FROM personal_gift_control_checkouts WHERE gift_id=$1 AND buyer_email=$2 AND expires_at>now()",
    [giftId, email]
  );
  return Boolean(result.rowCount);
}

export async function createPersonalGiftCheckout(input: {
  giftId: string;
  email: string;
  product: PersonalGiftProduct;
  offerAccepted: boolean;
  privacyAccepted: boolean;
}) {
  const { giftId, email } = input;
  const product = (await configuredProduct(input.product))!;
  if (!input.offerAccepted || !input.privacyAccepted) {
    throw new PersonalGiftPaymentError("Подтвердите условия оплаты и обработки данных.");
  }
  const mode = getRobokassaMode();
  const merchant = await getActiveRobokassaMerchantAccount(mode);
  if (!merchant) throw new PersonalGiftPaymentError("Оплата временно недоступна.");
  const config = getRobokassaConfig(merchant, mode);
  const amount = product.priceKopecks;

  return withPersonalGiftTransaction(async (client) => {
    const { rows: [gift] } = await client.query<{ draft: unknown }>(
      `SELECT draft FROM personal_gifts WHERE id=$1 AND buyer_email=$2 AND product_type=$3
         AND template_version=$4 AND expires_at>now() AND payment_status='UNPAID' AND free_granted_at IS NULL AND access_revoked_at IS NULL FOR UPDATE`,
      [giftId, email, product.type, product.templateVersion]
    );
    if (!gift || !product.isReady(gift.draft)) {
      throw new PersonalGiftPaymentError("Сохраните готовый подарок перед оплатой.");
    }

    const control = mode === "live" && Boolean((await client.query(
      "SELECT 1 FROM personal_gift_control_checkouts WHERE gift_id=$1 AND buyer_email=$2 AND expires_at>now() FOR SHARE",
      [giftId, email]
    )).rowCount);
    if (!personalGiftCheckoutEnabled(product) && !control) throw new PersonalGiftPaymentError("Продажи закрыты.");
    const { rows: [existing] } = await client.query<{ confirmation_url: string; checkout_mode: string; is_control_purchase: boolean; payable_amount: number }>(
      `SELECT a.confirmation_url, a.checkout_mode, o.is_control_purchase, o.payable_amount FROM payment_orders o JOIN payment_attempts a ON a.order_id=o.id
        WHERE o.personal_gift_reference=$1 AND o.status='CREATED' AND a.status='PENDING'
        ORDER BY o.created_at DESC,o.id DESC,a.created_at DESC LIMIT 1`, [giftId]
    );
    if (control && existing && (!existing.is_control_purchase || existing.payable_amount !== amount)) {
      throw new PersonalGiftPaymentError("Для контрольной покупки требуется новый заказ на согласованную сумму.");
    }
    if (existing) {
      if (existing.checkout_mode !== mode) throw new PersonalGiftPaymentError("Режим оплаты изменился. Обратитесь в поддержку.");
      return existing.confirmation_url;
    }

    const orderId = randomUUID();
    const attemptId = randomUUID();
    const { rows: [{ invoice }] } = await client.query<{ invoice: string }>(
      "SELECT nextval('personal_gift_invoice_seq')::text AS invoice"
    );
    const description = `Подготовка и вручение подарка Slovesto «${product.marketing.name}»`;
    const receipt = JSON.stringify({ items: [{
      name: description, quantity: 1, cost: amount / 100, tax: "none", payment_object: "service",
      payment_method: process.env.ROBOKASSA_RECEIPT_PAYMENT_METHOD || "full_payment"
    }] });
    const customParameters = {
      Shp_account: merchant.id, Shp_gift: giftId, Shp_mode: mode, Shp_order: orderId, Shp_product: personalGiftPaymentKind
    };
    const returnUrl = new URL("/p/payment", process.env.NEXT_PUBLIC_SITE_URL || "https://slovesto.ru");
    returnUrl.searchParams.set("order", orderId);
    const successUrl = returnUrl.toString();
    returnUrl.searchParams.set("result", "canceled");
    const confirmationUrl = buildRobokassaCheckoutUrl({
      config, amount, invoiceId: invoice, description, receipt, customParameters, successUrl,
      failUrl: returnUrl.toString(), email
    });
    const seller = JSON.stringify({ fullName: merchant.sellerFullName, inn: merchant.sellerInn, taxStatus: merchant.sellerTaxStatus });
    const priceVersion = `${product.type}-${product.templateVersion}`;
    await client.query(`INSERT INTO payment_orders (
        id, personal_gift_id, personal_gift_reference, amount, currency, status, provider, provider_order_id,
        product_code, list_amount, payable_amount, price_version, merchant_account_id, seller_snapshot,
        provider_invoice_id, receipt_email, receipt, offer_version, refund_rules_version, privacy_version,
        offer_accepted_at, privacy_accepted_at, created_at, updated_at, is_control_purchase
      ) VALUES ($1,$2,$2,$3,'RUB','CREATED','robokassa',$4,$5,$3,$3,$5,$6,$7::jsonb,$4::text::bigint,$8,$9::jsonb,$10,$11,$12,now(),now(),now(),now(),$13)`,
    [orderId, giftId, amount, invoice, priceVersion, merchant.id, seller, email, receipt,
      `${LEGAL_VERSIONS.offer}+${personalGiftOfferVersion}`, LEGAL_VERSIONS.refunds, LEGAL_VERSIONS.privacy, control]);
    await client.query(`INSERT INTO payment_attempts (
        id,order_id,provider,provider_payment_id,amount,confirmation_url,idempotency_key,provider_payload,checkout_mode
      ) VALUES ($1,$2,'robokassa',$3,$4,$5,$2::uuid::text,$6::jsonb,$7)`,
    [attemptId, orderId, invoice, amount, confirmationUrl, JSON.stringify(customParameters), mode]);
    return confirmationUrl;
  });
}

export async function confirmPersonalGiftPayment(input: {
  invoiceId: string; merchantAccountId: string; outSum: string; mode: PaymentMode; payload: Record<string, string>;
}) {
  const { Shp_order: orderId, Shp_gift: giftId, Shp_account: account, Shp_product: kind } = input.payload;
  if (!giftUuidPattern.test(giftId ?? "") || !giftUuidPattern.test(orderId ?? "") || account !== input.merchantAccountId
    || kind !== personalGiftPaymentKind || !/^\d{1,10}$/.test(input.invoiceId)
    || (input.mode === "live" && (input.payload.IsTest ?? "0") !== "0")) {
    throw new PersonalGiftPaymentError("Параметры оплаты подарка не совпадают со счётом.");
  }
  return withPersonalGiftTransaction(async (client) => {
    const { rows: [gift] } = await client.query<{ payment_status: string; buyer_email: string | null }>(
      "SELECT payment_status, buyer_email FROM personal_gifts WHERE id=$1 FOR UPDATE", [giftId]
    );
    const { rows: [order] } = await client.query<{
      status: string; payable_amount: number; attempt_id: string; receipt_email: string; provider_confirmed_at: Date | null;
    }>(`SELECT o.status, o.payable_amount, o.receipt_email, o.provider_confirmed_at, a.id AS attempt_id
        FROM payment_orders o JOIN payment_attempts a ON a.order_id=o.id
        WHERE o.id=$1 AND o.personal_gift_reference=$2 AND o.merchant_account_id=$3 AND o.provider_invoice_id=$4::text::bigint
          AND a.provider='robokassa' AND a.provider_payment_id=$4 AND a.checkout_mode=$5 FOR UPDATE OF o,a`,
    [orderId, giftId, account, input.invoiceId, input.mode]);
    if (!order || !robokassaAmountMatches(input.outSum, order.payable_amount)) {
      throw new PersonalGiftPaymentError("Сумма или связь платежа с подарком не совпадает.");
    }
    if (order.provider_confirmed_at) return { orderId, giftId, newlyPaid: false };
    if (order.status !== "CREATED" || (gift && (gift.payment_status !== "UNPAID" || gift.buyer_email !== order.receipt_email))) {
      throw new PersonalGiftPaymentError("Состояние счёта изменилось.");
    }
    await client.query("UPDATE payment_attempts SET status='SUCCEEDED', updated_at=now() WHERE id=$1", [order.attempt_id]);
    await client.query(`UPDATE payment_orders SET status='PAID',paid_at=now(),provider_confirmed_at=now(),
      confirmed_payment_mode=$2,updated_at=now() WHERE id=$1`, [orderId, input.mode]);
    if (gift) {
      await client.query(`UPDATE personal_gifts SET payment_status='PAID',active_paid_order_id=$2,
        paid_at=now(),free_granted_at=NULL,expires_at=greatest(expires_at,now()+make_interval(months=>retention_months)),is_test=is_test OR $3='test',updated_at=now() WHERE id=$1`, [giftId, orderId, input.mode]);
      // Preserve the last consented shape without reading content during the financial callback.
      await client.query("UPDATE personal_gift_facts SET paid_content=COALESCE(paid_content,content) WHERE gift_id=$1", [giftId]);
      await client.query(`UPDATE personal_gift_publications p SET expires_at=g.expires_at FROM personal_gifts g
        WHERE g.id=$1 AND p.gift_id=g.id AND p.kind<>'TEST'`,[giftId]);
    }
    await client.query(`INSERT INTO payment_events (id,order_id,attempt_id,provider,provider_event_id,event_type,payload,processed_at)
      VALUES ($1,$2,$3,'robokassa',$4,'personal_gift_payment_succeeded',$5::jsonb,now())`,
    [randomUUID(), orderId, order.attempt_id, `result:${input.invoiceId}`, JSON.stringify({
      invoiceId: input.invoiceId, merchantAccountId: account, mode: input.mode, amount: input.outSum
    })]);
    return { orderId, giftId, newlyPaid: Boolean(gift) };
  });
}

export async function getPersonalGiftOrder(orderId: string, email: string) {
  if (!giftUuidPattern.test(orderId)) return null;
  const { rows: [order] } = await getPostgresPool().query<{
    gift_id: string; status: string; product_type: string; template_version: string;
  }>(`SELECT g.id AS gift_id, o.status, g.product_type, g.template_version
     FROM payment_orders o JOIN personal_gifts g ON g.id=o.personal_gift_id
     WHERE o.id=$1 AND g.buyer_email=$2 AND g.expires_at>now()`, [orderId, email]);
  return order ?? null;
}

export async function latestPersonalGiftOrder(giftId: string, email: string) {
  const { rows } = await getPostgresPool().query<{ id: string; status: string }>(
    `SELECT o.id, o.status FROM payment_orders o JOIN personal_gifts g ON g.id=o.personal_gift_id
     WHERE g.id=$1 AND g.buyer_email=$2 ORDER BY o.created_at DESC LIMIT 1`, [giftId, email]
  );
  return rows[0];
}
