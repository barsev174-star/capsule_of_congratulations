import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { ADVERTISING_COOKIE } from "@/lib/advertising/attribution";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { POST } from "./route";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/postgres", () => ({
  isPostgresConfigured: () => true,
  getPostgresPool: () => ({ query })
}));

const origin = process.env.NEXT_PUBLIC_SITE_URL
  ? new URL(process.env.NEXT_PUBLIC_SITE_URL).origin : "http://localhost:3000";

function consentCookie(expiresAt: Date) {
  const consent = {
    consentVersion: LEGAL_VERSIONS.analyticsConsent,
    privacyVersion: LEGAL_VERSIONS.privacy,
    consentExpiresAt: expiresAt.toISOString(),
    firstTouch: { landing_path: "/", landing_type: "home", at: new Date().toISOString(), kind: "unknown" }
  };
  return `${ADVERTISING_COOKIE}=${encodeURIComponent(JSON.stringify(consent))}`;
}

const request = (body: string, cookie = "", requestOrigin = origin) =>
  new NextRequest(origin + "/api/analytics/metrika-privacy", {
    method: "POST",
    headers: { origin: requestOrigin, cookie },
    body
  });

beforeEach(() => query.mockClear());

it("writes a fixed reason to a single aggregate after current consent", async () => {
  const cookie = consentCookie(new Date(Date.now() + 60_000));
  expect((await POST(request("page_query", cookie))).status).toBe(204);
  expect(query).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("metrika_privacy_daily.checks + 1"), ["page_query"]
  );
});

it("rejects absent or expired consent, other origins and arbitrary strings", async () => {
  const cookie = consentCookie(new Date(Date.now() + 60_000));
  const expired = consentCookie(new Date(Date.now() - 60_000));
  expect((await POST(request("allowed"))).status).toBe(403);
  expect((await POST(request("allowed", expired))).status).toBe(403);
  expect((await POST(request("allowed", cookie, "https://example.invalid"))).status).toBe(403);
  expect((await POST(request("token=secret", cookie))).status).toBe(400);
  expect(query).not.toHaveBeenCalled();
});
