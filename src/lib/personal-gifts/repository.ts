import { createHash, createHmac, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import type { AdvertisingSnapshot } from "@/lib/advertising/attribution";
import type { PersonalGiftProduct } from "./registry";
import type { PreparedGiftPhoto, GiftCrop } from "./photo";

type Purpose = "edit" | "manage" | "recipient";
type Photo = { id: string; crop: GiftCrop } | null;
type GiftRow = {
  id: string;
  product_type: string;
  template_version: string;
  schema_version: number;
  guest_hash: string;
  buyer_email: string | null;
  revision: number;
  last_mutation_id: string | null;
  draft: unknown;
  readiness: "INCOMPLETE" | "READY";
  payment_status: string;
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
const giftLinks = (id: string) => ({ edit: capability(id, "edit"), manage: capability(id, "manage") });

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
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

export function giftSnapshot(row: GiftRow, includeManagement = true) {
  const links = giftLinks(row.id);
  return {
    id: row.id, revision: row.revision, draft: row.draft, ready: row.readiness === "READY",
    linked: Boolean(row.buyer_email), expiresAt: row.expires_at,
    photo: row.photo_id && row.photo_crop ? { id: row.photo_id, crop: row.photo_crop } : null,
    edit: links.edit,
    manage: includeManagement ? links.manage : undefined
  };
}

export async function createPersonalGift(product: PersonalGiftProduct, creationKey: string, guest: string,
  email: string | undefined, attribution: AdvertisingSnapshot) {
  return transaction(async (client) => {
    const id = randomUUID();
    const guestHash = hashGiftSecret(guest);
    const keyHash = hashGiftSecret(creationKey);
    const result = await client.query<GiftRow>(
      `INSERT INTO personal_gifts(id, product_type, template_version, creator_key_hash, guest_hash, buyer_email, price_kopecks, attribution)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT(creator_key_hash) DO NOTHING RETURNING *`,
      [id, product.type, product.templateVersion, keyHash, guestHash, email ?? null, product.priceKopecks, attribution]
    );
    const gift = result.rows[0];
    if (!gift) {
      const existing = (await client.query<GiftRow>(
        `SELECT * FROM personal_gifts WHERE creator_key_hash = $1 AND product_type = $2 AND expires_at > now()
          AND (buyer_email = $3 OR (buyer_email IS NULL AND guest_hash = $4))`,
        [keyHash, product.type, email ?? null, guestHash]
      )).rows[0];
      return existing ? giftSnapshot(existing) : null;
    }
    const links = giftLinks(id);
    await client.query(
      "INSERT INTO personal_gift_tokens(token_hash,purpose,gift_id) VALUES($1,'edit',$3),($2,'manage',$3)",
      [hashGiftSecret(links.edit), hashGiftSecret(links.manage), id]
    );
    return giftSnapshot(gift);
  });
}

async function authorizedGift(token: string, purpose: "edit" | "manage", email?: string, client?: PoolClient) {
  if (!giftTokenPattern.test(token)) return null;
  const result = await (client ?? getPostgresPool()).query<GiftRow>(
    `SELECT g.* FROM personal_gifts g JOIN personal_gift_tokens t ON t.gift_id = g.id
       WHERE t.token_hash = $1 AND t.purpose = $2 AND g.expires_at > now()
         AND (g.buyer_email IS NULL OR g.buyer_email = $3)
       ${client ? "FOR UPDATE OF g" : ""}`,
    [hashGiftSecret(token), purpose, email ?? null]
  );
  return result.rows[0] ?? null;
}

export const findPersonalGift = authorizedGift;

export const isGiftOwner = (row: GiftRow, email?: string, guest?: string) =>
  row.buyer_email ? row.buyer_email === email : Boolean(guest && hashGiftSecret(guest) === row.guest_hash);

export async function savePersonalGift(product: PersonalGiftProduct, token: string, email: string | undefined, revision: number,
  mutation: string, draft: unknown, photo: Photo, upload: PreparedGiftPhoto | null) {
  return transaction(async (client) => {
    const gift = await authorizedGift(token, "edit", email, client);
    if (!gift || gift.product_type !== product.type || gift.template_version !== product.templateVersion) return null;
    if (gift.revision === revision + 1 && gift.last_mutation_id === mutation) return { snapshot: giftSnapshot(gift, false) };
    if (gift.revision !== revision) return { conflict: true as const, revision: gift.revision };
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
       updated_at=now(), expires_at=CASE WHEN payment_status='UNPAID' THEN now()+interval '90 days' ELSE expires_at END
       WHERE id=$1 RETURNING *`,
      [gift.id, draft, product.isReady(draft) ? "READY" : "INCOMPLETE", photoId, photoId ? photo?.crop : null, mutation]
    );
    if (gift.photo_id && gift.photo_id !== photoId) {
      await client.query(`DELETE FROM personal_gift_media m WHERE m.id=$1
        AND NOT EXISTS (SELECT 1 FROM personal_gift_publications p WHERE p.photo_id=m.id)`, [gift.photo_id]);
    }
    return { snapshot: giftSnapshot(result.rows[0], false) };
  });
}

export async function publishPersonalGiftTest(token: string, email?: string, guest?: string) {
  if (!testGiftHandoffEnabled()) return null;
  return transaction(async (client) => {
    const gift = await authorizedGift(token, "manage", email, client);
    if (!gift || !isGiftOwner(gift, email, guest) || gift.readiness !== "READY") return null;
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

type Publication = { id: string; product_type: string; template_version: string; draft: unknown; photo_id: string | null; photo_crop: GiftCrop | null };

export async function findPersonalGiftRecipient(token: string) {
  if (!testGiftHandoffEnabled() || !giftTokenPattern.test(token)) return null;
  const result = await getPostgresPool().query<Publication>(
    `SELECT p.id,g.product_type,p.template_version,p.draft,p.photo_id,p.photo_crop FROM personal_gift_tokens t
      JOIN personal_gift_publications p ON p.id=t.publication_id AND p.gift_id=t.gift_id
      JOIN personal_gifts g ON g.id=t.gift_id
      WHERE t.token_hash=$1 AND t.purpose='recipient' AND p.kind='TEST' AND p.expires_at>now() AND g.expires_at>now()`,
    [hashGiftSecret(token)]
  );
  return result.rows[0] ?? null;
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
    "SELECT * FROM personal_gifts WHERE buyer_email=$1 AND expires_at>now() ORDER BY updated_at DESC LIMIT 100", [email]
  );
  return result.rows.map((row) => ({ ...giftSnapshot(row), productType: row.product_type, templateVersion: row.template_version, updatedAt: row.updated_at }));
}

export async function purgeExpiredPersonalGifts() {
  if (!isPostgresConfigured()) return 0;
  return transaction(async (client) => {
    await client.query("DELETE FROM personal_gift_publications WHERE expires_at<=now()");
    const expired = await client.query("DELETE FROM personal_gifts WHERE expires_at<=now()");
    await client.query(`DELETE FROM personal_gift_media m
      WHERE NOT EXISTS(SELECT 1 FROM personal_gifts g WHERE g.photo_id=m.id)
      AND NOT EXISTS(SELECT 1 FROM personal_gift_publications p WHERE p.photo_id=m.id)`);
    return expired.rowCount ?? 0;
  });
}
