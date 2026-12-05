import { createHash, createHmac, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import type { AdvertisingSnapshot } from "@/lib/advertising/attribution";
import { formatPersonalGiftPrice, getPersonalGiftTemplate, personalGiftCheckoutEnabled, personalGiftCommercialHandoffEnabled, type PersonalGiftProduct } from "./registry";
import { getRobokassaMode } from "@/lib/payments/robokassa";
import type { PreparedGiftPhoto, GiftCrop } from "./photo";

type Purpose = "edit" | "manage" | "recipient";
type Photo = { id: string; crop: GiftCrop } | null;
type GiftRow = {
  is_test: boolean;
  pending_price_kopecks?: number | null;
  id: string;
  product_type: string;
  template_version: string;
  schema_version: number;
  guest_hash: string;
  buyer_email: string | null;
  revision: number;
  last_mutation_id: string | null;
  draft: unknown;
  payment_status: string;
  free_granted_at: Date | null;
  access_revoked_at: Date | null;
  publication_status: "DRAFT" | "PUBLISHED";
  photo_id: string | null;
  photo_crop: GiftCrop | null;
  updated_at: Date;
  expires_at: Date;
};

export const giftGuestCookie = "slv_personal_guest";
export const giftTokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const giftUuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const hashGiftSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");
export const personalGiftServerEnabled = () => isPostgresConfigured()
  && (process.env.PERSONAL_GIFT_TOKEN_SECRET?.length ?? 0) >= 32;
export const testGiftHandoffEnabled = () => process.env.NODE_ENV === "development"
  && process.env.SLOVESTO_TEST_HANDOFF === "1" && personalGiftServerEnabled();

function capability(id: string, purpose: Purpose | "guest") {
  const key = process.env.PERSONAL_GIFT_TOKEN_SECRET;
  if (!key) throw new Error("Personal gift token secret is missing");
  return createHmac("sha256", key).update(`slovesto:personal-gift:v1:${purpose}:${id}`).digest("base64url");
}

export const personalGuestSecret = (creationKey: string) => capability(creationKey, "guest");
export const giftLinks = (id: string) => ({ edit: capability(id, "edit"), manage: capability(id, "manage") });

export async function withPersonalGiftTransaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await getPostgresPool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export function giftSnapshot(row: GiftRow, includeManagement = true, product = getPersonalGiftTemplate(row.product_type, row.template_version)) {
  const links = giftLinks(row.id);
  const checkoutPriceKopecks = product && (row.pending_price_kopecks ?? product.priceKopecks);
  return {
    id: row.id, revision: row.revision, draft: row.draft, ready: product?.isReady(row.draft) ?? false,
    linked: Boolean(row.buyer_email), expiresAt: row.expires_at,
    photo: row.photo_id && row.photo_crop ? { id: row.photo_id, crop: row.photo_crop } : null,
    edit: links.edit,
    manage: includeManagement ? links.manage : undefined,
    freeAccess: Boolean(row.free_granted_at), revoked: Boolean(row.access_revoked_at),
    checkoutPriceKopecks,
    checkoutLabel: !row.free_granted_at && !row.access_revoked_at && row.payment_status === "UNPAID" && checkoutPriceKopecks && product && personalGiftCheckoutEnabled(product)
      ? `Оплатить и подготовить к вручению · ${formatPersonalGiftPrice({ priceKopecks: checkoutPriceKopecks })}` : null
  };
}

export async function createPersonalGift(product: PersonalGiftProduct, creationKey: string, guest: string,
  email: string | undefined, attribution: AdvertisingSnapshot, device?: string, metrikaVisitKey?: string, analyticsTest = false) {
  return withPersonalGiftTransaction(async (client) => {
    const id = randomUUID();
    const guestHash = hashGiftSecret(guest);
    if (attribution.consentObserved) await client.query("SET LOCAL slovesto.consented_gift_event = 'on'");
    const keyHash = hashGiftSecret(creationKey);
    const result = await client.query<GiftRow>(
      `INSERT INTO personal_gifts(id, product_type, template_version, creator_key_hash, guest_hash, buyer_email, price_kopecks, attribution, is_test,retention_months,metrika_visit_key,analytics_test_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,CASE WHEN $12 THEN now() END)
         ON CONFLICT(creator_key_hash) DO NOTHING RETURNING *`,
      [id, product.type, product.templateVersion, keyHash, guestHash, email ?? null, product.priceKopecks, attribution, process.env.NODE_ENV !== "production" || process.env.ROBOKASSA_MODE === "test" || process.env.SLOVESTO_TEST_HANDOFF === "1",product.settings?.months ?? 12, attribution.consentObserved && !analyticsTest ? metrikaVisitKey ?? null : null, analyticsTest]
    );
    const gift = result.rows[0];
    if (!gift) {
      const existing = (await client.query<GiftRow>(
        `SELECT g.*, ${pendingPrice} FROM personal_gifts g WHERE creator_key_hash = $1 AND product_type = $2 AND expires_at > now()
          AND (buyer_email = $3 OR (buyer_email IS NULL AND guest_hash = $4))`,
        [keyHash, product.type, email ?? null, guestHash]
      )).rows[0];
      return existing ? giftSnapshot(existing,true,product) : null;
    }
    if (device && attribution.consentObserved) await client.query("UPDATE personal_gift_facts SET device=$2 WHERE gift_id=$1", [id, device]);
    const links = giftLinks(id);
    await client.query(
      "INSERT INTO personal_gift_tokens(token_hash,purpose,gift_id) VALUES($1,'edit',$3),($2,'manage',$3)",
      [hashGiftSecret(links.edit), hashGiftSecret(links.manage), id]
    );
    return giftSnapshot(gift,true,product);
  });
}

// Only an existing checkout can retain a previous price. A draft uses today's product price.
const pendingPrice = `(SELECT o.payable_amount FROM payment_orders o
  WHERE o.personal_gift_reference=g.id AND o.status='CREATED' AND EXISTS (
    SELECT 1 FROM payment_attempts a WHERE a.order_id=o.id AND a.status='PENDING'
  ) ORDER BY o.created_at DESC,o.id DESC LIMIT 1) AS pending_price_kopecks`;

async function authorizedGift(token: string, purpose: "edit" | "manage", email?: string, guest?: string, client?: PoolClient) {
  if (!giftTokenPattern.test(token)) return null;
  const guestHash = guest && giftTokenPattern.test(guest) ? hashGiftSecret(guest) : null;
  const result = await (client ?? getPostgresPool()).query<GiftRow>(
    `SELECT g.*, ${pendingPrice} FROM personal_gifts g JOIN personal_gift_tokens t ON t.gift_id = g.id
       WHERE t.token_hash = $1 AND t.purpose = $2 AND g.expires_at > now()
         AND (g.buyer_email = $3 OR (g.buyer_email IS NULL AND g.guest_hash = $4))
       ${client ? "FOR UPDATE OF g" : ""}`,
    [hashGiftSecret(token), purpose, email ?? null, guestHash]
  );
  return result.rows[0] ?? null;
}

// Show the expiry notice to the authenticated owner without returning expired content.
export async function expiredPersonalGift(token: string, email?: string, guest?: string) {
  if (!giftTokenPattern.test(token)) return false;
  const result = await getPostgresPool().query(
    `SELECT 1 FROM personal_gifts g JOIN personal_gift_tokens t ON t.gift_id=g.id
     WHERE t.token_hash=$1 AND t.purpose='manage' AND g.expires_at<=now()
       AND (g.buyer_email=$2 OR (g.buyer_email IS NULL AND g.guest_hash=$3))`,
    [hashGiftSecret(token), email ?? null, guest && giftTokenPattern.test(guest) ? hashGiftSecret(guest) : null]
  );
  return Boolean(result.rowCount);
}

export const findPersonalGift = authorizedGift;

// The original guest can request a fresh sign-in link to the confirmed mailbox.
// Neither the guest cookie nor a gift token authorizes reading a claimed gift.
export async function findPersonalGiftSignIn(token: string, purpose: "edit" | "manage", guest?: string) {
  if (!giftTokenPattern.test(token) || !guest || !giftTokenPattern.test(guest)) return null;
  const { rows } = await getPostgresPool().query<{ id: string; buyer_email: string }>(
    `SELECT g.id, g.buyer_email FROM personal_gifts g JOIN personal_gift_tokens t ON t.gift_id=g.id
      WHERE t.token_hash=$1 AND t.purpose=$2 AND g.guest_hash=$3 AND g.buyer_email IS NOT NULL AND g.expires_at>now()`,
    [hashGiftSecret(token), purpose, hashGiftSecret(guest)]
  );
  return rows[0] ?? null;
}

export async function savePersonalGift(product: PersonalGiftProduct, token: string, email: string | undefined, guest: string | undefined, revision: number,
  mutation: string, draft: unknown, photo: Photo, upload: PreparedGiftPhoto | null, analyticsConsent=false) {
  return withPersonalGiftTransaction(async (client) => {
    const gift = await authorizedGift(token, "edit", email, guest, client);
    if (!gift || gift.product_type !== product.type || gift.template_version !== product.templateVersion) return null;
    if (gift.access_revoked_at || gift.publication_status === "PUBLISHED" || (!gift.free_granted_at && gift.payment_status === "REFUNDED") || gift.payment_status === "REVOKED") {
      return { locked: true as const };
    }
    if (gift.revision === revision + 1 && gift.last_mutation_id === mutation) return { snapshot: giftSnapshot(gift, false,product) };
    if (gift.revision !== revision) return { conflict: true as const, revision: gift.revision };
    if (analyticsConsent) await client.query("SET LOCAL slovesto.consented_gift_event = 'on'");
    let photoId = photo?.id ?? null;
    if (photoId && photoId !== gift.photo_id) return { invalid: true as const };
    if (upload && photo) {
      photoId = randomUUID();
      await client.query(
        `INSERT INTO personal_gift_media(id,gift_id,role,file_bytes,mime_type,width,height,consent_version)
           VALUES($1,$2,'photo',$3,'image/webp',$4,$5,$6)`,
        [photoId, gift.id, upload.bytes, upload.width, upload.height, upload.consentVersion]
      );
    }
    const result = await client.query<GiftRow>(
      `UPDATE personal_gifts SET draft=$2, revision=revision+1, readiness=$3, photo_id=$4, photo_crop=$5,last_mutation_id=$6,
       updated_at=now(), expires_at=CASE WHEN payment_status='UNPAID' AND free_granted_at IS NULL THEN now()+interval '90 days' ELSE expires_at END
       WHERE id=$1 RETURNING *`,
      [gift.id, draft, product.isReady(draft) ? "READY" : "INCOMPLETE", photoId, photoId ? photo?.crop : null, mutation]
    );
    if (gift.photo_id && gift.photo_id !== photoId) {
      await client.query(`DELETE FROM personal_gift_media m WHERE m.id=$1
        AND NOT EXISTS (SELECT 1 FROM personal_gift_publications p WHERE p.photo_id=m.id)`, [gift.photo_id]);
    }
    if (analyticsConsent) {
      await client.query(`UPDATE personal_gift_facts f
        SET letter_length=CASE WHEN g.draft->'main'->>'enabled'='true' THEN length(COALESCE(g.draft->'main'->>'body','')) ELSE 0 END,
          notes_length=(SELECT COALESCE(sum(length(note->>'body')),0)::int FROM jsonb_array_elements(g.draft->'notes') note)
        FROM personal_gifts g WHERE g.id=$1 AND f.gift_id=g.id AND jsonb_typeof(g.draft->'notes')='array'`, [gift.id]);
    }
    return { snapshot: giftSnapshot({ ...result.rows[0], pending_price_kopecks: gift.pending_price_kopecks }, false,product) };
  });
}

export async function publishPersonalGiftTest(token: string, email?: string, guest?: string) {
  if (!testGiftHandoffEnabled()) return null;
  return withPersonalGiftTransaction(async (client) => {
    const gift = await authorizedGift(token, "manage", email, guest, client);
    const product = gift && getPersonalGiftTemplate(gift.product_type, gift.template_version);
    if (!gift || !product?.isReady(gift.draft)) return null;
    await client.query("UPDATE personal_gifts SET is_test=true WHERE id=$1 AND payment_status='UNPAID' AND NOT is_test", [gift.id]);
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM personal_gift_publications WHERE gift_id=$1 AND revision=$2 AND kind='TEST' AND expires_at>now()",
      [gift.id, gift.revision]
    );
    if (existing.rows[0]) return capability(existing.rows[0].id, "recipient");
    await client.query("DELETE FROM personal_gift_publications WHERE gift_id=$1 AND kind='TEST' AND expires_at<=now()", [gift.id]);
    const id = randomUUID();
    const recipient = capability(id, "recipient");
    await client.query(
      `INSERT INTO personal_gift_publications(id,gift_id,template_version,schema_version,revision,draft,kind,photo_id,photo_crop,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,'TEST',$7,$8,LEAST($9,now()+interval '7 days'))`,
      [id, gift.id, gift.template_version, gift.schema_version, gift.revision, gift.draft, gift.photo_id, gift.photo_crop, gift.expires_at]
    );
    await client.query(
      "INSERT INTO personal_gift_tokens(token_hash,purpose,gift_id,publication_id) VALUES($1,'recipient',$2,$3)",
      [hashGiftSecret(recipient), gift.id, id]
    );
    return recipient;
  });
}

export async function publishPersonalGift(token: string, email: string) {
  return withPersonalGiftTransaction(async (client) => {
    const gift = await authorizedGift(token, "manage", email, undefined, client);
    if (!gift || gift.access_revoked_at || (!gift.free_granted_at && gift.payment_status !== "PAID")) return null;
    const product = getPersonalGiftTemplate(gift.product_type, gift.template_version);
    if (!product || !personalGiftCommercialHandoffEnabled(product) || !product.isReady(gift.draft)) return null;
    const order = await client.query(`SELECT o.id FROM personal_gifts g JOIN payment_orders o ON o.id=g.active_paid_order_id
      WHERE g.id=$1 AND o.personal_gift_id=g.id AND o.status IN ('PAID','PARTIALLY_REFUNDED') AND o.confirmed_payment_mode=$2
        AND o.provider_confirmed_at IS NOT NULL FOR UPDATE OF o`, [gift.id, getRobokassaMode()]);
    if (!gift.free_granted_at && !order.rowCount) return null;
    const existing = await client.query<{ id: string; link_version: number }>(
      "SELECT id,link_version FROM personal_gift_publications WHERE gift_id=$1 AND kind<>'TEST' AND expires_at>now()", [gift.id]
    );
    if (existing.rows[0]) return recipientCapability(existing.rows[0]);
    const id = randomUUID();
    const recipient = capability(id, "recipient");
    await client.query(`INSERT INTO personal_gift_publications
      (id,gift_id,template_version,schema_version,revision,draft,kind,photo_id,photo_crop,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$10,$7,$8,$9)`,
    [id, gift.id, gift.template_version, gift.schema_version, gift.revision, gift.draft, gift.photo_id, gift.photo_crop, gift.expires_at, gift.free_granted_at ? "FREE" : "PAID"]);
    await client.query(`INSERT INTO personal_gift_tokens(token_hash,purpose,gift_id,publication_id)
      VALUES($1,'recipient',$2,$3)`, [hashGiftSecret(recipient), gift.id, id]);
    await client.query("UPDATE personal_gifts SET publication_status='PUBLISHED',published_at=now(),updated_at=now() WHERE id=$1", [gift.id]);
    return recipient;
  });
}

export function recipientCapability(publication: {id:string; link_version:number}) {
  return capability(publication.link_version ? publication.id + ":" + publication.link_version : publication.id, "recipient");
}

export async function getPersonalGiftHandoff(giftId: string, email: string) {
  const { rows: [publication] } = await getPostgresPool().query<{ id: string; link_version:number }>(`
    SELECT p.id,p.link_version FROM personal_gift_publications p JOIN personal_gifts g ON g.id=p.gift_id
    WHERE g.id=$1 AND g.buyer_email=$2 AND p.kind<>'TEST' AND p.expires_at>now()`, [giftId, email]);
  if (!publication) return null;
  const token = recipientCapability(publication);
  return await findPersonalGiftRecipient(token) ? { path: `/p/${token}`, canGenerateQr: true } : null;
}

type Publication = { id: string; gift_id: string; owner_email: string | null; product_type: string; template_version: string; draft: unknown; photo_id: string | null; photo_crop: GiftCrop | null };

export async function findPersonalGiftRecipient(token: string) {
  if (!personalGiftServerEnabled() || !giftTokenPattern.test(token)) return null;
  const result = await getPostgresPool().query<Publication & { kind: "TEST" | "PAID" | "FREE" }>(
    `SELECT p.id,p.kind,p.gift_id,g.buyer_email AS owner_email,g.product_type,p.template_version,p.draft,p.photo_id,p.photo_crop FROM personal_gift_tokens t
      JOIN personal_gift_publications p ON p.id=t.publication_id AND p.gift_id=t.gift_id
      JOIN personal_gifts g ON g.id=t.gift_id
      LEFT JOIN payment_orders o ON o.id=g.active_paid_order_id AND o.personal_gift_id=g.id
      WHERE t.token_hash=$1 AND t.purpose='recipient' AND p.expires_at>now() AND g.expires_at>now()
        AND g.access_revoked_at IS NULL AND ((p.kind='TEST' AND $2::boolean)
          OR (p.kind<>'TEST' AND g.free_granted_at IS NOT NULL AND g.publication_status='PUBLISHED')
          OR (p.kind<>'TEST' AND g.publication_status='PUBLISHED' AND g.payment_status='PAID'
            AND o.status IN ('PAID','PARTIALLY_REFUNDED') AND o.confirmed_payment_mode=$3 AND o.provider_confirmed_at IS NOT NULL))`,
    [hashGiftSecret(token), testGiftHandoffEnabled(), getRobokassaMode()]
  );
  const gift = result.rows[0];
  if (!gift) return null;
  const product = getPersonalGiftTemplate(gift.product_type, gift.template_version);
  return product && (gift.kind === "TEST" || personalGiftCommercialHandoffEnabled(product)) ? gift : null;
}

export async function getPersonalGiftPhoto(photoId: string) {
  const result = await getPostgresPool().query<{ file_bytes: Buffer; mime_type: string }>(
    "SELECT file_bytes, mime_type FROM personal_gift_media WHERE id=$1", [photoId]
  );
  return result.rows[0] ?? null;
}

export async function listPersonalGiftDrafts(email: string) {
  if (!personalGiftServerEnabled()) return [];
  const result = await getPostgresPool().query<GiftRow>(
    "SELECT * FROM personal_gifts WHERE buyer_email=$1 ORDER BY updated_at DESC LIMIT 100", [email]
  );
  return result.rows.map((row) => ({ ...giftSnapshot(row), productType: row.product_type, templateVersion: row.template_version, updatedAt: row.updated_at, paymentStatus: row.payment_status, publicationStatus: row.publication_status }));
}

export async function purgeExpiredPersonalGifts() {
  if (!isPostgresConfigured()) return 0;
  return withPersonalGiftTransaction(async (client) => {
    await client.query("DELETE FROM personal_gift_visits WHERE visited_at < now() - interval '90 days'");
    await client.query("DELETE FROM personal_gift_publications WHERE expires_at<=now()");
    const expired = await client.query("DELETE FROM personal_gifts WHERE expires_at<=now()");
    await client.query(`DELETE FROM personal_gift_media m
      WHERE NOT EXISTS(SELECT 1 FROM personal_gifts g WHERE g.photo_id=m.id)
      AND NOT EXISTS(SELECT 1 FROM personal_gift_publications p WHERE p.photo_id=m.id)`);
    return expired.rowCount ?? 0;
  });
}
