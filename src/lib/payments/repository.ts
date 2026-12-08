import { randomUUID } from "node:crypto";
import { getPostgresPool } from "@/lib/db/postgres";
import { CardLifecycleConflictError } from "@/lib/cards/lifecycle";
import { createRobokassaRefund, getRobokassaConfig, getRobokassaMode, getRobokassaOperationKey, getRobokassaRefundState, robokassaAmountMatches } from "@/lib/payments/robokassa";
import { getActiveRobokassaMerchantAccount, getMerchantAccountById } from "@/lib/payments/merchant-accounts";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";

const priceInKopecks = () => Number(process.env.CARD_FINAL_PRICE_KOPECKS ?? 39900);

type Checkout = { confirmationUrl: string; invoiceId: string; orderId: string; reused: boolean };

const nextInvoiceId = () => `${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, "0")}`;

export const createRobokassaCheckout = async (input: {
  cardId: string;
  receiptEmail: string;
  offerAccepted: boolean;
  privacyAccepted: boolean;
  buildUrl: (invoiceId: string, orderId: string, merchantAccountId: string, receipt: string, amount: number) => string | Promise<string>;
}): Promise<Checkout> => {
  if (!input.offerAccepted || !input.privacyAccepted) {
    throw new CardLifecycleConflictError("Подтвердите принятие оферты, правил возврата и политики обработки персональных данных.");
  }
  const mode = getRobokassaMode();
  const merchantAccount = await getActiveRobokassaMerchantAccount(mode);
  if (!merchantAccount) throw new CardLifecycleConflictError("Платёжный аккаунт пока не настроен.");
  const amount = priceInKopecks();
  if (!Number.isInteger(amount) || amount < 1) throw new Error("CARD_FINAL_PRICE_KOPECKS is invalid.");
  const receipt = JSON.stringify({ items: [{ name: "Доступ к финальной подготовке и передаче онлайн-открытки Slovesto", quantity: 1, cost: amount / 100, tax: "none", payment_object: "service", payment_method: process.env.ROBOKASSA_RECEIPT_PAYMENT_METHOD || undefined }] });
  const client = await getPostgresPool().connect();
  try {
    await client.query("BEGIN");
    const cardResult = await client.query<{
      id: string; payment_status: string; deleted_at: Date | null; purged_at: Date | null; is_hidden: boolean; active_access_grant_id: string | null;
      repurchase_allowed_at: Date | null; repurchase_expires_at: Date | null; repurchase_used_at: Date | null;
    }>(`SELECT id, payment_status, deleted_at, purged_at, is_hidden, active_access_grant_id, repurchase_allowed_at, repurchase_expires_at, repurchase_used_at
        FROM cards WHERE id = $1 FOR UPDATE`, [input.cardId]);
    const card = cardResult.rows[0];
    if (!card || card.deleted_at || card.purged_at) throw new CardLifecycleConflictError("Открытка недоступна для оплаты.");
    if (card.active_access_grant_id) throw new CardLifecycleConflictError("Для открытки уже предоставлен доступ без оплаты.");

    const canRepurchase = (card.payment_status === "REFUNDED" || card.payment_status === "REVOKED")
      && card.repurchase_allowed_at !== null
      && card.repurchase_expires_at !== null
      && card.repurchase_expires_at > new Date()
      && card.repurchase_used_at === null;
    if (card.payment_status !== "UNPAID" && !canRepurchase) {
      throw new CardLifecycleConflictError("Для этой открытки оплата сейчас недоступна.");
    }

    const existing = await client.query<Checkout>(`SELECT pa.confirmation_url AS "confirmationUrl", pa.provider_payment_id AS "invoiceId", po.id AS "orderId", true AS reused
       FROM payment_attempts pa JOIN payment_orders po ON po.id = pa.order_id
       WHERE po.card_id = $1 AND pa.provider = 'robokassa' AND pa.status = 'PENDING'
       ORDER BY pa.created_at DESC LIMIT 1`, [card.id]);
    if (existing.rows[0]?.confirmationUrl && existing.rows[0].invoiceId) {
      await client.query("COMMIT");
      return existing.rows[0];
    }

    const orderId = randomUUID();
    const attemptId = randomUUID();
    const invoiceId = nextInvoiceId();
    const confirmationUrl = await input.buildUrl(invoiceId, orderId, merchantAccount.id, receipt, amount);
    await client.query(`INSERT INTO payment_orders (
      id, card_id, amount, currency, status, provider, provider_order_id, paid_at, created_at, updated_at,
      product_code, list_amount, discount_amount, payable_amount, price_version, merchant_account_id, seller_snapshot, provider_invoice_id, receipt_email, receipt,
      offer_version, refund_rules_version, privacy_version, offer_accepted_at, privacy_accepted_at
    ) VALUES ($1, $2, $3, 'RUB', 'CREATED', 'robokassa', $4, NULL, now(), now(), 'final-card-v1', $3, 0, $3, 'final-card-v1', $5, $6::jsonb, $12::bigint, $7, $8::jsonb, $9, $10, $11, now(), now())`,
      [orderId, card.id, amount, invoiceId, merchantAccount.id, JSON.stringify({ fullName: merchantAccount.sellerFullName, inn: merchantAccount.sellerInn, taxStatus: merchantAccount.sellerTaxStatus }), input.receiptEmail, receipt, LEGAL_VERSIONS.offer, LEGAL_VERSIONS.refunds, LEGAL_VERSIONS.privacy, invoiceId]);
    await client.query(`INSERT INTO payment_attempts (
      id, order_id, provider, provider_payment_id, status, amount, currency, confirmation_url, idempotency_key, provider_payload, checkout_mode
    ) VALUES ($1, $2, 'robokassa', $3, 'PENDING', $4, 'RUB', $5, $6, $7::jsonb, $8)`,
      [attemptId, orderId, invoiceId, amount, confirmationUrl, randomUUID(), JSON.stringify({ invoiceId, Shp_order: orderId, Shp_account: merchantAccount.id }), mode]);
    if (canRepurchase) await client.query("UPDATE cards SET repurchase_used_at = now(), updated_at = now() WHERE id = $1", [card.id]);
    await client.query("COMMIT");
    return { confirmationUrl, invoiceId, orderId, reused: false };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

export const confirmRobokassaPayment = async (input: { invoiceId: string; merchantAccountId: string; outSum: string; payload: Record<string, string> }) => {
  const client = await getPostgresPool().connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{ attempt_id: string; order_id: string; card_id: string; payable_amount: number; status: string; provider_payload: { Shp_order?: string; Shp_account?: string } | null }>(
      `SELECT pa.id AS attempt_id, po.id AS order_id, po.card_id, po.payable_amount, po.status, pa.provider_payload
       FROM payment_attempts pa JOIN payment_orders po ON po.id = pa.order_id
       WHERE po.card_id IS NOT NULL AND pa.provider = 'robokassa' AND po.merchant_account_id = $1 AND po.provider_invoice_id = $2 FOR UPDATE`, [input.merchantAccountId, input.invoiceId]);
    const payment = found.rows[0];
    if (!payment) throw new CardLifecycleConflictError("Счёт Robokassa не найден.");
    if (payment.provider_payload?.Shp_order !== payment.order_id || payment.provider_payload?.Shp_account !== input.merchantAccountId || input.payload.Shp_order !== payment.order_id || input.payload.Shp_account !== input.merchantAccountId) {
      throw new CardLifecycleConflictError("Параметры уведомления Robokassa не совпадают со счётом.");
    }
    if (Number(input.outSum) !== payment.payable_amount / 100) throw new CardLifecycleConflictError("Сумма уведомления Robokassa не совпадает со счётом.");

    if (payment.status === "PAID") {
      await client.query("COMMIT");
      return { orderId: payment.order_id, alreadyPaid: true };
    }
    if (payment.status !== "CREATED") throw new CardLifecycleConflictError("Счёт уже не может быть оплачен.");

    await client.query("UPDATE payment_attempts SET status = 'SUCCEEDED', provider_payload = provider_payload || $2::jsonb, updated_at = now() WHERE id = $1", [payment.attempt_id, JSON.stringify({ result: input.payload })]);
    await client.query(
      `UPDATE payment_orders o SET status = 'PAID', paid_at = now(), updated_at = now(), provider_confirmed_at = now(),
         confirmed_payment_mode = CASE
           WHEN a.checkout_mode = 'test' THEN 'test'
           WHEN a.checkout_mode = 'live' AND COALESCE($3, '0') = '0' THEN 'live'
           WHEN a.checkout_mode = 'live' THEN 'unknown'
           ELSE robokassa_legacy_payment_mode(a.confirmation_url, NULL, $3)
         END
       FROM payment_attempts a WHERE o.id = $1 AND a.id = $2 AND a.order_id = o.id`,
      [payment.order_id, payment.attempt_id, input.payload.IsTest ?? null]
    );
    const previousGrant = await client.query<{ active_access_grant_id: string | null }>("SELECT active_access_grant_id FROM cards WHERE id = $1 FOR UPDATE", [payment.card_id]);
    if (previousGrant.rows[0]?.active_access_grant_id) {
      await client.query("UPDATE card_access_grants SET status = 'SUPERSEDED', superseded_at = now(), superseded_by_order_id = $2, updated_at = now() WHERE id = $1 AND status = 'ACTIVE'", [previousGrant.rows[0].active_access_grant_id, payment.order_id]);
    }
    await client.query("UPDATE cards SET payment_status = 'PAID', paid_at = now(), refunded_at = NULL, revoked_at = NULL, active_paid_order_id = $2, active_access_grant_id = NULL, is_hidden = false, hidden_at = NULL, updated_at = now() WHERE id = $1", [payment.card_id, payment.order_id]);
    await client.query("INSERT INTO payment_events (id, order_id, attempt_id, provider, provider_event_id, event_type, payload, processed_at) VALUES ($1, $2, $3, 'robokassa', $4, 'payment_succeeded', $5::jsonb, now())", [randomUUID(), payment.order_id, payment.attempt_id, `result:${input.invoiceId}`, JSON.stringify(input.payload)]);
    await client.query("INSERT INTO card_audit_events (id, card_id, actor_type, event_type, metadata) VALUES ($1, $2, 'provider', 'payment_paid', $3::jsonb)", [randomUUID(), payment.card_id, JSON.stringify({ provider: "robokassa", orderId: payment.order_id })]);
    await client.query("INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload) VALUES ($1, 'payment.paid', 'card', $2, $3::jsonb)", [randomUUID(), payment.card_id, JSON.stringify({ orderId: payment.order_id })]);
    await client.query("COMMIT");
    return { orderId: payment.order_id, alreadyPaid: false };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

export const requestRobokassaFullRefund = async (orderId: string, reason: string) => {
  const pool = getPostgresPool();
  const found = await pool.query<{
    id: string; payable_amount: number; provider_order_id: string | null; status: string; total_refunded_amount: number;
    personal_gift_reference: string | null; confirmed_payment_mode: string; merchant_account_id: string;
    receipt: { items: { name: string; quantity: number; cost: number; tax: string; payment_method: string; payment_object: string }[] } | null;
  }>(`SELECT id,payable_amount,provider_order_id,status,total_refunded_amount,personal_gift_reference,
      confirmed_payment_mode,merchant_account_id,receipt FROM payment_orders WHERE id=$1 LIMIT 1`, [orderId]);
  const order = found.rows[0];
  if (!order || order.status !== "PAID" || order.total_refunded_amount > 0 || !order.provider_order_id) {
    throw new CardLifecycleConflictError("Для этого заказа полный возврат сейчас недоступен.");
  }
  const account = await getMerchantAccountById(order.merchant_account_id ?? "");
  if (!account) throw new CardLifecycleConflictError("Платёжный аккаунт заказа не найден.");
  const config = getRobokassaConfig(account);
  if (order.personal_gift_reference && (config.isTest || order.confirmed_payment_mode !== "live" || !order.receipt?.items?.length)) {
    throw new CardLifecycleConflictError("Возврат по этому счёту недоступен.");
  }
  const items = order.personal_gift_reference ? order.receipt?.items.map((item) => ({
    Name: item.name, Quantity: item.quantity, Cost: item.cost, Tax: item.tax,
    PaymentMethod: item.payment_method, PaymentObject: item.payment_object
  })) : undefined;
  const opKey = await getRobokassaOperationKey({ config, invoiceId: order.provider_order_id });
  const requestId = await createRobokassaRefund({ opKey, items });
  await pool.query(`INSERT INTO payment_refunds (id, order_id, provider_refund_id, amount, status, reason, provider_payload)
    VALUES ($1, $2, $3, $4, 'PROCESSING', $5, $6::jsonb)`, [randomUUID(), orderId, requestId, order.payable_amount, reason, JSON.stringify({ requestId })]);
  return requestId;
};

export const syncRobokassaRefund = async (requestId: string) => {
  const state = await getRobokassaRefundState(requestId);
  const client = await getPostgresPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT g.id FROM payment_refunds r JOIN payment_orders o ON o.id=r.order_id
      JOIN personal_gifts g ON g.id=o.personal_gift_id WHERE r.provider_refund_id=$1 FOR UPDATE OF g`, [requestId]);
    const found = await client.query<{
      refund_id: string; order_id: string; amount: number; card_id: string | null; payable_amount: number;
      total_refunded_amount: number; refund_status: string; personal_gift_reference: string | null;
    }>(
      `SELECT pr.id AS refund_id, pr.order_id, pr.amount, po.card_id, po.payable_amount, po.total_refunded_amount,
         pr.status AS refund_status, po.personal_gift_reference
       FROM payment_refunds pr JOIN payment_orders po ON po.id = pr.order_id WHERE pr.provider_refund_id = $1 FOR UPDATE`, [requestId]);
    const refund = found.rows[0];
    if (!refund) throw new CardLifecycleConflictError("Возврат не найден.");
    if (refund.refund_status === "SUCCEEDED") {
      await client.query("COMMIT");
      return "finished";
    }
    if (state.label === "processing") {
      await client.query("UPDATE payment_refunds SET provider_payload = provider_payload || $2::jsonb WHERE id = $1", [refund.refund_id, JSON.stringify(state)]);
      await client.query("COMMIT");
      return state.label;
    }
    if (state.label === "canceled") {
      await client.query("UPDATE payment_refunds SET status = 'CANCELED', provider_payload = provider_payload || $2::jsonb WHERE id = $1", [refund.refund_id, JSON.stringify(state)]);
      await client.query("COMMIT");
      return state.label;
    }
    const total = refund.total_refunded_amount + refund.amount;
    const fullyRefunded = total >= refund.payable_amount;
    if (refund.personal_gift_reference && (state.requestId?.toLowerCase() !== requestId.toLowerCase() || !robokassaAmountMatches(String(state.amount), refund.amount))) {
      throw new CardLifecycleConflictError("Подтверждённая сумма возврата не совпадает с заявкой.");
    }
    await client.query("UPDATE payment_refunds SET status = 'SUCCEEDED', completed_at = now(), provider_payload = provider_payload || $2::jsonb WHERE id = $1", [refund.refund_id, JSON.stringify(state)]);
    await client.query("UPDATE payment_orders SET total_refunded_amount = $2, status = $3, refunded_at = CASE WHEN $3 = 'REFUNDED' THEN now() ELSE refunded_at END, updated_at = now() WHERE id = $1", [refund.order_id, total, fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED"]);
    const event = JSON.stringify({ orderId: refund.order_id, amount: refund.amount });
    if (refund.personal_gift_reference) {
      if (fullyRefunded) await client.query(`UPDATE personal_gifts SET payment_status='REFUNDED',active_paid_order_id=NULL,updated_at=now()
        WHERE id=$1 AND (active_paid_order_id=$2 OR payment_status='REVOKED')`, [refund.personal_gift_reference, refund.order_id]);
      await client.query(`INSERT INTO payment_events (id,order_id,provider,provider_event_id,event_type,payload,processed_at)
        VALUES ($1,$2,'robokassa',$3,'personal_gift_refunded',$4::jsonb,now())`, [randomUUID(), refund.order_id, `refund:${requestId}`, event]);
    } else {
      if (fullyRefunded) await client.query("UPDATE cards SET payment_status = 'REFUNDED', refunded_at = now(), active_paid_order_id = NULL, is_hidden = true, hidden_at = now(), updated_at = now() WHERE id = $1 AND active_paid_order_id = $2", [refund.card_id, refund.order_id]);
      await client.query("INSERT INTO card_audit_events (id, card_id, actor_type, event_type, metadata) VALUES ($1, $2, 'provider', 'payment_refunded', $3::jsonb)", [randomUUID(), refund.card_id, event]);
      await client.query("INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload) VALUES ($1, 'payment.refunded', 'card', $2, $3::jsonb)", [randomUUID(), refund.card_id, event]);
    }
    await client.query("COMMIT");
    return state.label;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};
