import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { giftUuidPattern } from "@/lib/personal-gifts/repository";
import type { AdminPeriod } from "./format";

type Shape = { notes: number; main: boolean; photo: boolean; title: boolean; theme: string };
type GiftSummary = {
  id: string; product_type: string; template_version: string; buyer_email: string | null;
  free_granted_at: Date | null; access_revoked_at: Date | null; pending: boolean;
  readiness: string; payment_status: string; publication_status: string; is_test: boolean; amount: number | null;
  expired: boolean; created_at: Date; updated_at: Date; expires_at: Date; opened_at: Date | null;
};
type Details = GiftSummary & {
  paid_at: Date | null; published_at: Date | null; completed_at: Date | null; started_at: Date | null;
  ready_at: Date | null; basics_at: Date | null; content: Shape | null; has_photo: boolean; letter_length: number | null; notes_length: number | null;
};
const fields = `g.id,g.product_type,g.template_version,g.buyer_email,g.readiness,g.payment_status,g.publication_status,(g.is_test OR g.analytics_test_at IS NOT NULL) AS is_test,
  g.free_granted_at,g.access_revoked_at,EXISTS(SELECT 1 FROM payment_orders o WHERE o.personal_gift_reference=g.id AND o.status='CREATED') AS pending,
  g.created_at,g.updated_at,g.expires_at,g.expires_at<=now() AS expired,f.opened_at,
  (SELECT po.payable_amount FROM payment_orders po WHERE po.personal_gift_reference=g.id AND po.provider_confirmed_at IS NOT NULL
    ORDER BY po.provider_confirmed_at DESC LIMIT 1) AS amount`;

export async function listAdminPersonalGifts(input: { search?: string; days: AdminPeriod; product?: string; readiness?: string;
  mode?: string; access?: string; payment?: string; publication?: string; refund?: string; expiry?: string; offset: number }) {
  if (!isPostgresConfigured()) return [];
  const search = input.search?.trim().slice(0, 120);
  return (await getPostgresPool().query<GiftSummary>(`
    SELECT ${fields} FROM personal_gifts g LEFT JOIN personal_gift_facts f ON f.gift_id=g.id
    WHERE ($1::text IS NULL OR g.id::text ILIKE $1 OR g.buyer_email ILIKE $1 OR EXISTS (
      SELECT 1 FROM payment_orders po LEFT JOIN payment_attempts a ON a.order_id=po.id WHERE po.personal_gift_reference=g.id
       AND (po.id::text ILIKE $1 OR a.id::text ILIKE $1 OR a.provider_payment_id ILIKE $1 OR po.provider_order_id ILIKE $1)))
      AND ($2::int IS NULL OR g.created_at>=now()-$2*interval '1 day')
      AND ($3::text IS NULL OR g.product_type=$3)
      AND ($4::text IS NULL OR g.readiness=$4)
      AND ($5::text IS NULL OR g.payment_status=$5)
      AND ($6::text IS NULL OR g.publication_status=$6)
      AND ($7::boolean IS NULL OR (g.expires_at<=now())=$7)
      AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM payment_orders po JOIN payment_refunds r ON r.order_id=po.id
        WHERE po.personal_gift_reference=g.id AND r.status=$8))
    AND ($10::boolean IS NULL OR (g.is_test OR g.analytics_test_at IS NOT NULL)=$10)
      AND ($11::text IS NULL OR CASE WHEN g.access_revoked_at IS NOT NULL THEN 'revoked' WHEN g.free_granted_at IS NOT NULL THEN 'free'
        WHEN g.payment_status='PAID' THEN 'paid' ELSE 'none' END=$11)
    ORDER BY g.created_at DESC,g.id LIMIT 21 OFFSET $9`,
  [search ? "%" + search + "%" : null,input.days,input.product || null,input.readiness || null,
    input.payment || null,input.publication || null,input.expiry ? input.expiry === "expired" : null,input.refund || null,input.offset,input.mode==="test"?true:input.mode==="real" || (!input.mode && process.env.NODE_ENV==="production")?false:null,input.access || null])).rows;
}

export async function getAdminPersonalGift(id: string) {
  if (!isPostgresConfigured() || !giftUuidPattern.test(id)) return null;
  const db = getPostgresPool();
  const { rows: [gift] } = await db.query<Details>(`SELECT ${fields},g.paid_at,g.published_at,
    f.started_at,f.basics_at,f.ready_at,f.completed_at,f.content,g.photo_id IS NOT NULL AS has_photo,
    f.letter_length,f.notes_length
    FROM personal_gifts g LEFT JOIN personal_gift_facts f ON f.gift_id=g.id WHERE g.id=$1`, [id]);
  if (!gift) return null;
  const [orders,email,actions] = await Promise.all([
    db.query<{ id: string; is_control_purchase:boolean; invoice: string; status: string; amount: number; paid_at: Date | null; mode: string | null }>(`
      SELECT id,is_control_purchase,provider_order_id AS invoice,status,payable_amount AS amount,provider_confirmed_at AS paid_at,confirmed_payment_mode AS mode
      FROM payment_orders WHERE personal_gift_reference=$1 ORDER BY created_at DESC LIMIT 50`, [id]),
    db.query<{ id: string; kind: string; last_attempt_at: Date; sent_at: Date | null }>(`
      SELECT kind AS id,kind,last_attempt_at,sent_at FROM personal_gift_email_deliveries WHERE gift_id=$1 ORDER BY last_attempt_at DESC`, [id]),
    db.query<{ id: string; action: string; actor_id: string; result: string; reason: string | null; created_at: Date }>(`
      SELECT e.id,e.action,COALESCE(u.email,e.actor_id) AS actor_id,e.result,e.reason,e.created_at FROM admin_action_events e
      LEFT JOIN admin_users u ON u.id::text=e.actor_id
      WHERE (e.object_type='personal_gift' AND e.object_id=$1) OR (e.object_type='order' AND EXISTS (
        SELECT 1 FROM payment_orders o WHERE o.id::text=e.object_id AND o.personal_gift_reference=$1::text::uuid))
      ORDER BY e.created_at DESC LIMIT 30`, [id])
  ]);
  return { gift, orders: orders.rows, email: email.rows, actions: actions.rows };
}
