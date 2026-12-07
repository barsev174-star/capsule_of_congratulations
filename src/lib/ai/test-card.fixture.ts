import { randomUUID } from "node:crypto";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";

export async function withGreetingTestCard(run: (cardId: string) => Promise<void>) {
  const cardId = randomUUID();
  const db = isPostgresConfigured() ? getPostgresPool() : null;
  await db?.query(`
    INSERT INTO cards(id, public_slug, final_slug, recipient_name, occasion, occasion_text,
      from_label, organizer_name, organizer_email, template_id, is_test, created_at, updated_at)
    VALUES ($1, $1::uuid::text, $1::uuid::text, 'Анна', 'personal', 'Праздник',
      'Команда', 'Тест', 'greeting-fixture@example.test', 'new-year', true, now(), now())
  `, [cardId]);
  try {
    await run(cardId);
  } finally {
    await db?.query("DELETE FROM cards WHERE id=$1", [cardId]);
  }
}
