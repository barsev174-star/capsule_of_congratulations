import { cookies } from "next/headers";
import { ADVERTISING_COOKIE, parseBrowserAttribution } from "@/lib/advertising/attribution";
import { getOrganizerSession } from "@/lib/organizer/session";
import { findPersonalGift, getPersonalGiftHandoff, personalGiftServerEnabled } from "@/lib/personal-gifts/repository";
import { recordGiftMilestone } from "@/lib/personal-gifts/insights";
import { makeGiftCard } from "@/lib/personal-gifts/card";
import { isSnowGlobeDraft } from "@/lib/personal-gifts/snow-globe";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };
  const missing = () => new Response(null, { status: 404, headers });
  if (!personalGiftServerEnabled()) return missing();
  const session = await getOrganizerSession();
  if (!session) return missing();
  const gift = await findPersonalGift((await params).token, "manage", session.email);
  const delivery = gift && await getPersonalGiftHandoff(gift.id, session.email);
  if (!gift || !delivery) return missing();
  const url = new URL(delivery.path, process.env.NEXT_PUBLIC_SITE_URL || "https://slovesto.ru");
  const options = new URL(request.url).searchParams;
  const name = options.get("name") === "1" && isSnowGlobeDraft(gift.draft) ? gift.draft.recipient : undefined;
  const card = await makeGiftCard(gift.product_type, url, name);
  if (options.has("download") && parseBrowserAttribution((await cookies()).get(ADVERTISING_COOKIE)?.value)) await recordGiftMilestone(gift.id, "download").catch(() => undefined);
  return new Response(new Uint8Array(card), { headers: { ...headers, "Content-Type": "image/png",
    "Content-Disposition": (options.has("download") ? "attachment" : "inline") + '; filename="Slovesto.png"' } });
}
