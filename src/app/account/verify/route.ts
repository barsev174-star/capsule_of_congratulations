import { NextResponse } from "next/server";
import { resumeExpiredPersonalGiftAccess, verifyOrganizerAccess } from "@/lib/organizer/service";
import { getOrganizerSession } from "@/lib/organizer/session";
import { cookies } from "next/headers";
import { createOrganizerSessionToken, getOrganizerSessionSecret } from "@/lib/organizer/auth";
import { claimCardOrganizerEmail, transferCardOrganizerEmail } from "@/lib/cards/repository";
import { logger } from "@/lib/logger";
import { giftGuestCookie, giftLinks, giftTokenPattern, hashGiftSecret, personalGiftServerEnabled } from "@/lib/personal-gifts/repository";
import { personalGiftPaths } from "@/lib/personal-gifts/registry";

const safeReturnPath = (value: string | null) =>
  value && (/^\/manage\/[0-9a-f-]{36}$/i.test(value) || value === "/account") ? value : "/account";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || url.origin).replace(/\/+$/, "");
  const token = url.searchParams.get("token") ?? "";
  const access = token ? await verifyOrganizerAccess(token) : null;
  if (!access) {
    let path = "/account/login?error=expired";
    if (giftTokenPattern.test(token) && personalGiftServerEnabled()) {
      const [jar, session] = await Promise.all([cookies(), getOrganizerSession()]);
      const guest = jar.get(giftGuestCookie)?.value;
      const guestHash = guest && giftTokenPattern.test(guest) ? hashGiftSecret(guest) : null;
      const id = await resumeExpiredPersonalGiftAccess(token, guestHash, session?.email);
      if (id) path = personalGiftPaths.manage(giftLinks(id).manage) + (session ? "#payment" : "?status=expired");
    }
    const response = NextResponse.redirect(new URL(path, siteUrl));
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }
  if (access.claimCardId) {
    const claimed = await claimCardOrganizerEmail(access.claimCardId, access.email);
    if (!claimed) {
      return NextResponse.redirect(new URL("/account/login?error=claim", siteUrl));
    }
  }
  if (access.transferCardId) {
    const transferred = await transferCardOrganizerEmail(access.transferCardId, access.email);
    if (!transferred) return NextResponse.redirect(new URL("/account/login?error=transfer", siteUrl));
  }
  if (access.claimCardId || access.transferCardId || access.returnPath?.startsWith("/manage/")) {
    logger.info("manage.recovery_succeeded", "Passwordless card management access was confirmed", {
      cardId: access.claimCardId ?? access.transferCardId ?? access.returnPath?.slice("/manage/".length),
      initialClaim: Boolean(access.claimCardId),
      ownershipTransfer: Boolean(access.transferCardId)
    });
  }
  const destination = access.claimPersonalGiftId
    ? personalGiftPaths.manage(giftLinks(access.claimPersonalGiftId).manage) + "?status=verified#payment"
    : safeReturnPath(access.returnPath);
  const response = NextResponse.redirect(new URL(destination, siteUrl));
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.cookies.set("organizer_session", createOrganizerSessionToken(access.email, getOrganizerSessionSecret()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30
  });
  return response;
}
