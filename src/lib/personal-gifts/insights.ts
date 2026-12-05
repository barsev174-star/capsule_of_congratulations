import { getPostgresPool } from "@/lib/db/postgres";
import type { PoolClient } from "pg";
import type { AdvertisingSnapshot } from "@/lib/advertising/attribution";

export const giftInsightsEnabled = () => process.env.NODE_ENV !== "production" || process.env.SLOVESTO_GIFT_INSIGHTS === "1";

export const giftDevice = (agent: string) => /iPad|Tablet|Android(?!.*Mobile)/i.test(agent) ? "tablet"
  : /Mobile|iPhone|Android/i.test(agent) ? "mobile" : "desktop";
export const giftBrowser = (agent: string) => /YaBrowser/i.test(agent) ? "yandex" : /Edg(?:A|iOS)?\//i.test(agent) ? "edge"
  : /(?:Firefox|FxiOS)\//i.test(agent) ? "firefox" : /(?:Chrome|CriOS|Chromium)\//i.test(agent) ? "chromium"
  : /Safari\//i.test(agent) ? "safari" : "other";

export async function linkGiftVisit(client: PoolClient, visit: string, gift: string, product: string,
  attribution: AdvertisingSnapshot, agent: string, metrika: string | undefined, test: boolean
) {
  await client.query(`INSERT INTO personal_gift_visits(visit_key,product_type,attribution,device,browser_family,metrika_visit_key,is_test)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(visit_key,product_type) DO NOTHING`,
  [visit, product, attribution, giftDevice(agent), giftBrowser(agent), metrika, test]);
  await client.query(`INSERT INTO personal_gift_visit_links(visit_key,product_type,gift_id)
    VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [visit, product, gift]);
}

export async function recordGiftCheckoutSignal(gift: string, error?: "validation" | "provider" | "internal") {
  if (!giftInsightsEnabled()) return;
  await getPostgresPool().query(`UPDATE personal_gift_facts
    SET checkout_clicked_at=COALESCE(checkout_clicked_at,now()),
      checkout_error_at=CASE WHEN $2::text IS NULL THEN checkout_error_at ELSE COALESCE(checkout_error_at,now()) END,
      checkout_error_kind=COALESCE(checkout_error_kind,$2)
    WHERE gift_id=$1`, [gift, error ?? null]);
}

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
