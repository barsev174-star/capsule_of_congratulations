import { rm } from "node:fs/promises";
import { join } from "node:path";
import { getPostgresPool } from "@/lib/db/postgres";
import { cardMediaId, privateUploadRoot } from "./private-upload-paths";

export async function deleteCardUploadDirectories(cardId: string) {
  if (!cardMediaId.test(cardId)) throw new Error("Invalid card media directory");
  await Promise.all(["cards", "gift-options"].map((kind) =>
    rm(join(/* turbopackIgnore: true */ privateUploadRoot, kind, cardId), { recursive: true, force: true })
  ));
}

export async function removePendingCardUploads() {
  const db = getPostgresPool();
  const { rows } = await db.query<{ card_id: string }>(
    "SELECT card_id FROM private_card_media_purge ORDER BY queued_at"
  );
  for (const { card_id } of rows) {
    await deleteCardUploadDirectories(card_id);
    await db.query("DELETE FROM private_card_media_purge WHERE card_id = $1", [card_id]);
  }
}
