import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";

type MagicLinkRecord = {
  id: string;
  email: string;
  tokenHash: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
  returnPath: string | null;
  claimCardId: string | null;
  transferCardId: string | null;
  claimPersonalGiftId?: string | null;
};

export type PendingOrganizerEmailChange = Pick<MagicLinkRecord, "email" | "createdAt" | "expiresAt">;
export type OrganizerLinkContext = { returnPath?: string; claimCardId?: string; transferCardId?: string; claimPersonalGiftId?: string };

const filePath = join(process.cwd(), "data", "organizer-magic-links.json");

const readJson = async (): Promise<MagicLinkRecord[]> => {
  try { return JSON.parse(await readFile(filePath, "utf8")) as MagicLinkRecord[]; }
  catch { return []; }
};

const writeJson = async (items: MagicLinkRecord[]) => {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(items, null, 2), "utf8");
};

export const countRecentMagicLinks = async (email: string, since: Date) => {
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM organizer_magic_links WHERE email = $1 AND created_at >= $2",
      [email, since]
    );
    return Number(result.rows[0]?.count ?? 0);
  }
  const sinceMs = since.getTime();
  return (await readJson()).filter(
    (item) => item.email === email && new Date(item.createdAt).getTime() >= sinceMs
  ).length;
};

export const storeMagicLink = async (
  email: string,
  tokenHash: string,
  expiresAt: Date,
  context: OrganizerLinkContext = {}
) => {
  const item: MagicLinkRecord = {
    id: randomUUID(),
    email,
    tokenHash,
    expiresAt: expiresAt.toISOString(),
    usedAt: null,
    createdAt: new Date().toISOString(),
    returnPath: context.returnPath ?? null,
    claimCardId: context.claimCardId ?? null,
    transferCardId: context.transferCardId ?? null,
    claimPersonalGiftId: context.claimPersonalGiftId ?? null
  };
  if (isPostgresConfigured()) {
    const values = [item.id, email, tokenHash, item.expiresAt, item.createdAt, item.returnPath, item.claimCardId, item.transferCardId, item.claimPersonalGiftId];
    if (!item.transferCardId && !item.claimCardId && !item.claimPersonalGiftId) {
      await getPostgresPool().query(
        `INSERT INTO organizer_magic_links (
           id, email, token_hash, expires_at, used_at, created_at, return_path, claim_card_id, transfer_card_id, claim_personal_gift_id
         ) VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8, $9)`,
        values
      );
      return;
    }
    const client = await getPostgresPool().connect();
    const contextColumn = item.claimPersonalGiftId ? "claim_personal_gift_id" : item.transferCardId ? "transfer_card_id" : "claim_card_id";
    const contextCardId = item.claimPersonalGiftId ?? item.transferCardId ?? item.claimCardId;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`organizer-${item.transferCardId ? "transfer" : "claim"}:${contextCardId}`]);
      if (item.claimPersonalGiftId) {
        await client.query(
          "UPDATE organizer_magic_links SET used_at=now() WHERE claim_personal_gift_id=$1 AND used_at IS NULL",
          [contextCardId]
        );
      } else {
        await client.query(`DELETE FROM organizer_magic_links WHERE ${contextColumn} = $1 AND used_at IS NULL`, [contextCardId]);
      }
      await client.query(
        `INSERT INTO organizer_magic_links (
           id, email, token_hash, expires_at, used_at, created_at, return_path, claim_card_id, transfer_card_id, claim_personal_gift_id
         ) VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8, $9)`,
        values
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return;
  }
  const items = (await readJson()).filter(
    (existing) => Boolean(existing.usedAt) || (
      (!item.transferCardId || existing.transferCardId !== item.transferCardId)
      && (!item.claimCardId || existing.claimCardId !== item.claimCardId)
    )
  );
  items.push(item);
  await writeJson(items.slice(-500));
};

export const getPendingOrganizerEmailChange = async (
  cardId: string,
  kind: "transfer" | "claim" = "transfer"
): Promise<PendingOrganizerEmailChange | null> => {
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<{
      email: string;
      createdAt: Date | string;
      expiresAt: Date | string;
    }>(
      `SELECT email, created_at AS "createdAt", expires_at AS "expiresAt"
       FROM organizer_magic_links
       WHERE ${kind === "transfer" ? "transfer_card_id" : "claim_card_id"} = $1 AND used_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC
       LIMIT 1`,
      [cardId]
    );
    const row = result.rows[0];
    return row
      ? {
          email: row.email,
          createdAt: new Date(row.createdAt).toISOString(),
          expiresAt: new Date(row.expiresAt).toISOString()
        }
      : null;
  }
  const now = Date.now();
  const item = (await readJson())
    .filter(
      (record) =>
        (kind === "transfer" ? record.transferCardId : record.claimCardId) === cardId &&
        !record.usedAt &&
        new Date(record.expiresAt).getTime() > now
    )
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
  return item ? { email: item.email, createdAt: item.createdAt, expiresAt: item.expiresAt } : null;
};

export const revokePendingOrganizerEmailChanges = async (cardId: string) => {
  if (isPostgresConfigured()) {
    await getPostgresPool().query(
      "DELETE FROM organizer_magic_links WHERE transfer_card_id = $1 AND used_at IS NULL",
      [cardId]
    );
    return;
  }
  await writeJson((await readJson()).filter(
    (item) => item.transferCardId !== cardId || Boolean(item.usedAt)
  ));
};

export const deleteUnusedMagicLink = async (tokenHash: string) => {
  if (isPostgresConfigured()) {
    await getPostgresPool().query(
      "DELETE FROM organizer_magic_links WHERE token_hash = $1 AND used_at IS NULL",
      [tokenHash]
    );
    return;
  }
  const items = await readJson();
  await writeJson(items.filter((item) => item.tokenHash !== tokenHash || item.usedAt));
};

export const consumeMagicLink = async (tokenHash: string): Promise<{
  email: string;
  returnPath: string | null;
  claimCardId: string | null;
  transferCardId: string | null;
  claimPersonalGiftId?: string | null;
} | null> => {
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<{
      email: string;
      returnPath: string | null;
      claimCardId: string | null;
      transferCardId: string | null;
      claimPersonalGiftId: string | null;
    }>(
      `WITH access AS (
         UPDATE organizer_magic_links SET used_at = now()
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING email, return_path, claim_card_id, transfer_card_id, claim_personal_gift_id
       ), claimed AS (
         UPDATE personal_gifts SET buyer_email=access.email FROM access
         WHERE personal_gifts.id=access.claim_personal_gift_id AND personal_gifts.expires_at>now()
           AND (buyer_email IS NULL OR buyer_email=access.email)
         RETURNING id
       )
       SELECT email, return_path AS "returnPath", claim_card_id AS "claimCardId", transfer_card_id AS "transferCardId",
              claim_personal_gift_id AS "claimPersonalGiftId"
       FROM access WHERE claim_personal_gift_id IS NULL OR EXISTS (SELECT 1 FROM claimed)`,
      [tokenHash]
    );
    return result.rows[0] ?? null;
  }
  const items = await readJson();
  const index = items.findIndex(
    (item) => item.tokenHash === tokenHash && !item.usedAt && new Date(item.expiresAt).getTime() > Date.now()
  );
  if (index < 0) return null;
  items[index] = { ...items[index], usedAt: new Date().toISOString() };
  await writeJson(items);
  return {
    email: items[index].email,
    returnPath: items[index].returnPath ?? null,
    claimCardId: items[index].claimCardId ?? null,
    transferCardId: items[index].transferCardId ?? null
  };
};

export async function hasPendingPersonalGiftAccess(giftId: string) {
  const { rows } = await getPostgresPool().query<{ pending: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM organizer_magic_links
      WHERE claim_personal_gift_id=$1 AND used_at IS NULL AND expires_at>now()) AS pending`, [giftId]
  );
  return rows[0].pending;
}

export async function findPersonalGiftAccessReference(tokenHash: string, guestHash: string | null, email?: string) {
  if (!isPostgresConfigured() || (!guestHash && !email)) return null;
  const { rows } = await getPostgresPool().query<{ id: string }>(
    `SELECT g.id FROM organizer_magic_links l JOIN personal_gifts g ON g.id=l.claim_personal_gift_id
      WHERE l.token_hash=$1 AND g.expires_at>now() AND (
        g.buyer_email=$3 OR (g.guest_hash=$2 AND (g.buyer_email IS NULL OR g.buyer_email=l.email))
      )`, [tokenHash, guestHash, email ?? null]
  );
  return rows[0]?.id ?? null;
}
