import { getPostgresPool } from "@/lib/db/postgres";

export const giftInsightsEnabled = () => process.env.NODE_ENV !== "production" || process.env.SLOVESTO_GIFT_INSIGHTS === "1";

export const giftDevice = (agent: string) => /iPad|Tablet|Android(?!.*Mobile)/i.test(agent) ? "tablet"
  : /Mobile|iPhone|Android/i.test(agent) ? "mobile" : "desktop";

const milestones = {
  scene:"scene_at",read:"read_at",finaleEnd:"finale_end_at",
  preview: "previewed_at", opened: "opened_at", completed: "completed_at",
  download: "qr_downloaded_at", share: "shared_at"
} as const;

export async function recordGiftMilestone(id: string, event: keyof typeof milestones) {
  if (!giftInsightsEnabled()) return;
  const column = milestones[event];
  await getPostgresPool().query(`UPDATE personal_gift_facts SET ${column}=now()
    WHERE gift_id=$1 AND ${column} IS NULL
      AND ($2 <> 'completed' OR opened_at IS NOT NULL)`, [id, event]);
}
