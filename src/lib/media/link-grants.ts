import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";
import { getOrganizerSessionSecret } from "@/lib/organizer/auth";
import type { PrivateUploadKind } from "./private-upload-paths";

type Grant = { slug: string; participantHash?: string };
const ttl = 12 * 60 * 60;
export const mediaLinkSlug = /^[A-Za-z0-9_-]{1,160}$/;
const cookieName = (kind: PrivateUploadKind, participant = false) =>
  kind === "cards" ? "slv_recipient_media" : participant ? "slv_poll_participant_media" : "slv_poll_media";
const sign = (kind: PrivateUploadKind, cardId: string, payload: string) =>
  createHmac("sha256", getOrganizerSessionSecret()).update(`private-media-v1:${kind}:${cardId}:${payload}`).digest();

export function setMediaLinkGrant(response: NextResponse, kind: PrivateUploadKind, cardId: string, grant: Grant) {
  const payload = Buffer.from(JSON.stringify({ ...grant, exp: Math.floor(Date.now() / 1000) + ttl })).toString("base64url");
  response.cookies.set(cookieName(kind, Boolean(grant.participantHash)), `${payload}.${sign(kind, cardId, payload).toString("base64url")}`, {
    path: `/uploads/${kind}/${cardId}/`, httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "lax", maxAge: ttl
  });
}

export function readMediaLinkGrant(value: string | undefined, kind: PrivateUploadKind, cardId: string): Grant | null {
  const match = value?.match(/^([A-Za-z0-9_-]{1,520})\.([A-Za-z0-9_-]{43})$/);
  if (!match) return null;
  const signature = Buffer.from(match[2], "base64url");
  if (signature.length !== 32 || !timingSafeEqual(signature, sign(kind, cardId, match[1]))) return null;
  try {
    const { slug, participantHash, exp } = JSON.parse(Buffer.from(match[1], "base64url").toString("utf8"));
    if (typeof slug !== "string" || !mediaLinkSlug.test(slug) || typeof exp !== "number" || exp <= Date.now() / 1000) return null;
    return { slug, participantHash };
  } catch {
    return null;
  }
}

export const privateMediaCookieName = cookieName;
