import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { getMerchantAccountById } from "@/lib/payments/merchant-accounts";
import { getRobokassaConfig, getRobokassaMode, getRobokassaOperationState } from "@/lib/payments/robokassa";
import { recordAdminAction } from "./audit";
import { requestRobokassaFullRefund, syncRobokassaRefund } from "@/lib/payments/repository";

export type AdminPaymentAttempt = { id: string; orderId: string; amount: number; currency: string; provider: string; providerPaymentId: string | null; status: string; createdAt: string; updatedAt: string; productCode: string; giftType: string | null; orderStatus: string; confirmedAt: string | null; mode: string | null };
const attemptFields = `a.id,a.order_id AS "orderId",a.amount,a.currency,a.provider,a.provider_payment_id AS "providerPaymentId",
  a.status,a.created_at::text AS "createdAt",a.updated_at::text AS "updatedAt",o.product_code AS "productCode",
  f.product_type AS "giftType",o.status AS "orderStatus",o.provider_confirmed_at::text AS "confirmedAt",
  COALESCE(o.confirmed_payment_mode,a.checkout_mode) AS mode`;
const attemptJoin = `FROM payment_attempts a JOIN payment_orders o ON o.id=a.order_id
  LEFT JOIN personal_gift_facts f ON f.gift_id=o.personal_gift_reference`;
export async function listAdminPaymentAttempts(input: { mode?:string; status?: string; search?: string; days?: number | null; orderId?: string; product?: string; limit?: number; offset?: number } = {}): Promise<AdminPaymentAttempt[]> {
  if (!isPostgresConfigured()) return [];
  const conditions: string[] = [], values: (string | number)[] = [];
  const add = (sql: string, value: string | number) => { values.push(value); conditions.push(sql.replaceAll("?", `$${values.length}`)); };
  if(input.mode==="live" || input.mode==="test") add("COALESCE(o.confirmed_payment_mode,a.checkout_mode) = ?",input.mode);
  if (input.status) add("a.status = ?", input.status);
  if (input.search) add("(a.id::text ILIKE ? OR a.order_id::text ILIKE ? OR a.provider_payment_id ILIKE ? OR o.provider_order_id ILIKE ?)", `%${input.search}%`);
  if (input.days) add("a.created_at >= now() - (? * interval '1 day')", input.days);
  if (input.orderId) add("a.order_id = ?::uuid", input.orderId);
  if (input.product === "collective") conditions.push("o.card_id IS NOT NULL");
  else if (input.product === "personal") conditions.push("o.personal_gift_reference IS NOT NULL");
  else if (input.product) add("f.product_type = ?",input.product);
  values.push(input.limit ?? 21, input.offset ?? 0);
  const result = await getPostgresPool().query<AdminPaymentAttempt>(`SELECT ${attemptFields} ${attemptJoin} ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} ORDER BY a.created_at DESC,a.id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
  return result.rows;
}
export async function getAdminPaymentAttempt(id: string): Promise<AdminPaymentAttempt | null> {
  if (!isPostgresConfigured() || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return (await getPostgresPool().query<AdminPaymentAttempt>(`SELECT ${attemptFields} ${attemptJoin} WHERE a.id = $1`, [id])).rows[0] ?? null;
}
export type AdminRefund = { id: string; providerRefundId: string | null; amount: number; status: string; createdAt: string; completedAt: string | null };
export async function getAdminOrderFinance(orderId: string): Promise<{ attempts: AdminPaymentAttempt[]; refunds: AdminRefund[]; refundRequested: boolean }> {
  if (!isPostgresConfigured()) return { attempts: [], refunds: [], refundRequested: false };
  const [attempts, refunds, guard] = await Promise.all([
    listAdminPaymentAttempts({ orderId, limit: 100 }),
    getPostgresPool().query<AdminRefund>(`SELECT id,provider_refund_id AS "providerRefundId",amount,status,created_at::text AS "createdAt",completed_at::text AS "completedAt" FROM payment_refunds WHERE order_id=$1 ORDER BY created_at DESC LIMIT 100`, [orderId]),
    getPostgresPool().query("SELECT id FROM admin_action_events WHERE object_id=$1 AND action='refund.request_started' LIMIT 1", [orderId])
  ]);
  return { attempts, refunds: refunds.rows, refundRequested: Boolean(guard.rows.length || refunds.rows.length) };
}

// The durable reservation precedes the external call. Unknown provider outcomes
// remain blocked for operator investigation instead of risking another refund.
export async function requestAdminRefundOnce(orderId: string, reason: string, email: string, request = requestRobokassaFullRefund) {
  const client = await getPostgresPool().connect();
  let reserved = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`admin.refund:${orderId}`]);
    const existing = await client.query("SELECT id FROM payment_refunds WHERE order_id=$1::uuid UNION ALL SELECT id FROM admin_action_events WHERE object_id=$1::text AND action='refund.request_started' LIMIT 1", [orderId]);
    const eligible = await client.query("SELECT id FROM payment_orders WHERE id=$1 AND status='PAID' AND total_refunded_amount=0 AND provider_order_id IS NOT NULL AND (personal_gift_reference IS NULL OR confirmed_payment_mode='live')", [orderId]);
    if (!existing.rows.length && eligible.rows.length) {
      await recordAdminAction({ email, action: "refund.request_started", objectType: "order", objectId: orderId, reason }, client);
      reserved = true;
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  if (!reserved) return;
  try { await request(orderId, reason); await recordAdminAction({ email, action: "refund.request_completed", objectType: "order", objectId: orderId, reason }); }
  catch (error) { await recordAdminAction({ email, action: "refund.request_unknown", objectType: "order", objectId: orderId, reason, result: "failed" }); throw error; }
}

export async function syncAdminRefundOnce(requestId: string, email: string) {
  const client = await getPostgresPool().connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [`admin.refund.sync:${requestId}`]);
    const result = await client.query<{ status: string; id: string; reason: string | null }>("SELECT id,status,reason FROM payment_refunds WHERE provider_refund_id=$1", [requestId]);
    if (!result.rows[0] || result.rows[0].status === "SUCCEEDED") return;
    const refund = result.rows[0];
    const audit = { email, action:"refund.sync", objectType:"refund", objectId:refund.id, reason:refund.reason ?? "Сверка зарегистрированного возврата" };
    try { await syncRobokassaRefund(requestId); }
    catch (error) {
      await recordAdminAction({ ...audit, result:"failed" });
      throw error;
    }
    await recordAdminAction(audit);
  } finally { await client.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [`admin.refund.sync:${requestId}`]); client.release(); }
}

export async function listAdminPaymentEvents(orderId: string) {
  if (!isPostgresConfigured()) return [];
  return (await getPostgresPool().query<{id:string; event_type:string; provider:string; at:Date|null}>(`
    SELECT id,event_type,provider,processed_at AS at FROM payment_events WHERE order_id=$1
    ORDER BY processed_at DESC NULLS LAST,id LIMIT 80`,[orderId])).rows;
}

export async function reconcileAdminPayment(orderId: string) {
  const { rows:[order] } = await getPostgresPool().query<{merchant_account_id:string; provider_order_id:string; checkout_mode:string}>(`
    SELECT o.merchant_account_id,o.provider_order_id,a.checkout_mode FROM payment_orders o
    JOIN payment_attempts a ON a.order_id=o.id AND a.provider='robokassa'
    WHERE o.id=$1 AND o.provider='robokassa' AND a.checkout_mode='live'
    ORDER BY a.created_at DESC LIMIT 1`,[orderId]);
  if (!order || getRobokassaMode() !== "live" || !/^\d+$/.test(order.provider_order_id)) return "unavailable";
  const account = await getMerchantAccountById(order.merchant_account_id);
  if (!account) return "unavailable";
  const state = await getRobokassaOperationState({config:getRobokassaConfig(account,"live"), invoiceId:order.provider_order_id});
  if (state.result === "3") return "missing";
  if (state.result !== "0") return "error";
  return state.code === "100" ? "confirmed" : state.code === "10" ? "canceled" : "pending";
}
