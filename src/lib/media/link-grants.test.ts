import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { privateMediaCookieName, readMediaLinkGrant, setMediaLinkGrant } from "./link-grants";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("scopes a link grant to its media type and card and rejects it after expiration", () => {
  vi.stubEnv("ORGANIZER_SESSION_SECRET", "synthetic-link-grant-secret");
  vi.useFakeTimers();
  const card = randomUUID();
  const response = NextResponse.next();
  const grant = { slug: "synthetic-invitation", participantHash: "a".repeat(64) };
  setMediaLinkGrant(response, "gift-options", card, grant);
  const cookie = response.cookies.get(privateMediaCookieName("gift-options", true));
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/uploads/gift-options/" + card + "/" });
  expect(readMediaLinkGrant(cookie?.value, "gift-options", card)).toEqual(grant);
  expect(readMediaLinkGrant(cookie?.value, "gift-options", randomUUID())).toBeNull();
  expect(readMediaLinkGrant(cookie?.value, "cards", card)).toBeNull();
  vi.setSystemTime(Date.now() + 12 * 60 * 60 * 1000);
  expect(readMediaLinkGrant(cookie?.value, "gift-options", card)).toBeNull();
});
