import type { NextRequest } from "next/server";
import { ADVERTISING_COOKIE, parseBrowserAttribution } from "@/lib/advertising/attribution";
import { isMetrikaPrivacyOutcome } from "@/lib/advertising/metrika-privacy-outcome";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { consumePublicRateLimit } from "@/lib/security/public-rate-limit";

const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  if (!isPostgresConfigured()) return empty(404);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const origin = siteUrl ? new URL(siteUrl).origin : request.nextUrl.origin;
  if (request.headers.get("origin") !== origin) return empty(403);
  if (request.headers.get("content-type")?.split(";")[0] !== "text/plain") return empty(415);
  if (request.nextUrl.search || Number(request.headers.get("content-length")) > 16) return empty(400);
  if (!parseBrowserAttribution(request.cookies.get(ADVERTISING_COOKIE)?.value)) return empty(403);
  const rate = consumePublicRateLimit({
    scope: "metrika-privacy", clientKey: "site", limit: 600, windowMs: 60_000
  });
  if (!rate.allowed) return empty(429);

  try {
    const outcome = await request.text();
    if (!isMetrikaPrivacyOutcome(outcome)) return empty(400);
    await getPostgresPool().query(
      `INSERT INTO metrika_privacy_daily (day, outcome, checks)
       VALUES ((now() AT TIME ZONE 'UTC')::date, $1, 1)
       ON CONFLICT (day, outcome) DO UPDATE SET checks = metrika_privacy_daily.checks + 1`,
      [outcome]
    );
    return empty(204);
  } catch {
    return empty(503);
  }
}
