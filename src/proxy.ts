import { NextResponse, type NextRequest } from "next/server";
import { getGiftMediaCardIdByFinalSlug } from "@/lib/cards/lifecycle-repository";
import { isPostgresConfigured } from "@/lib/db/postgres";
import { mediaLinkSlug, setMediaLinkGrant } from "@/lib/media/link-grants";

export async function proxy(request: NextRequest) {
  const response = NextResponse.next();
  if (request.method !== "GET" || !isPostgresConfigured()) return response;
  const slug = request.nextUrl.pathname.split("/")[2] ?? "";
  if (!mediaLinkSlug.test(slug)) return response;
  const cardId = await getGiftMediaCardIdByFinalSlug(slug);
  if (cardId) setMediaLinkGrant(response, "cards", cardId, { slug });
  return response;
}

export const config = { matcher: ["/gift/:finalSlug"] };
