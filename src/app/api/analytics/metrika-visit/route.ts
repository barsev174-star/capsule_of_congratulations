import type { NextRequest } from "next/server";
import { storeMetrikaVisit, withdrawMetrikaConsent } from "@/lib/advertising/metrika-identifiers";
import { isMetrikaKey, METRIKA_VISIT_COOKIE, readMetrikaIdentifier, readMetrikaVisitCookie } from "@/lib/advertising/metrika-visit";
import { isPostgresConfigured } from "@/lib/db/postgres";
import { ANALYTICS_CONSENT_TTL_MS, LEGAL_VERSIONS } from "@/lib/legal/versions";
import { consumePublicRateLimit, getPublicClientKey } from "@/lib/security/public-rate-limit";

const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const origin = siteUrl ? new URL(siteUrl).origin : request.nextUrl.origin;
  if (request.headers.get("origin") !== origin) return empty(403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return empty(415);
  if (Number(request.headers.get("content-length")) > 1_024) return empty(413);
  if (!isPostgresConfigured()) return empty(503);

  const rate = consumePublicRateLimit({
    scope: "metrika-visit", clientKey: getPublicClientKey(request.headers), limit: 120, windowMs: 60_000
  });
  if (!rate.allowed) return empty(429);

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 1_024) return empty(413);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty(400);
    body = parsed as Record<string, unknown>;
  } catch {
    return empty(400);
  }

  try {
    if (isMetrikaKey(body.withdraw)) {
      await withdrawMetrikaConsent(body.withdraw);
      return empty(204);
    }

    const binding = readMetrikaVisitCookie(request.cookies.get(METRIKA_VISIT_COOKIE)?.value);
    const now = Date.now();
    const startedAt = typeof body.startedAt === "string" ? Date.parse(body.startedAt) : NaN;
    const expiresAt = typeof body.consentExpiresAt === "string" ? Date.parse(body.consentExpiresAt) : NaN;
    if (!binding || binding.grant !== body.grant || !isMetrikaKey(body.visit) ||
      body.consentVersion !== LEGAL_VERSIONS.analyticsConsent || body.privacyVersion !== LEGAL_VERSIONS.privacy ||
      !(startedAt >= now - 10 * 60_000 && startedAt <= now + 60_000) ||
      !(expiresAt > now && expiresAt <= now + ANALYTICS_CONSENT_TTL_MS + 60_000)) return empty(400);

    const yclid = readMetrikaIdentifier(body.yclid);
    await storeMetrikaVisit({
      grant: binding.grant, visit: body.visit, startedAt: new Date(Math.min(startedAt, now)),
      consentExpiresAt: new Date(Math.min(expiresAt, now + ANALYTICS_CONSENT_TTL_MS)),
      direct: Boolean(yclid) || body.direct === true, yclid, clientId: readMetrikaIdentifier(body.clientId)
    });
    return empty(204);
  } catch {
    return empty(503);
  }
}
