"use client";

import { captureAdvertisingTouch } from "@/lib/client-landing-attribution";
import { hasAcceptedAnalyticsConsent } from "@/lib/client-analytics-consent";
import { captureMetrikaVisit } from "@/lib/advertising/client-metrika-visit";
import { isAdvertisingLanding, isGiftRecipientLanding } from "@/lib/advertising/attribution";
import { hasGiftAnalyticsTestCookie } from "./analytics-test-cookie";

export type GiftEntry = "landing" | "demo" | "editor";
export type GiftVisitEvent = "visit" | "demoClick" | "demoStart" | "demoReady" | "demoError" |
  "editorEntry" | "editorReady" | "editorError" | "create";
export type GiftVisitDetail = "webgl" | "resource" | "timeout" | "initialization" | "draft";
let currentUrl: string | undefined;

export function prepareGiftVisit(slug: string) {
  if (!hasAcceptedAnalyticsConsent()) return;
  const test = hasGiftAnalyticsTestCookie(document.cookie) ? "test" : "live";
  if (isAdvertisingLanding(location.pathname)) {
    captureAdvertisingTouch();
    if (test === "live") captureMetrikaVisit();
  }
  try {
    const key = "slovesto:gift-visit:" + slug;
    const [existing, time, previousMode] = (sessionStorage.getItem(key) ?? "").split(":");
    const { pathname, search } = location;
    const url = pathname + search;
    const params = new URLSearchParams(search);
    const directEntry = currentUrl !== url && (params.has("yclid") || params.has("utm_campaign"));
    currentUrl = url;
    const fresh = existing && (previousMode ?? "live") === test && Date.now() - Number(time) < 30 * 60_000 && !directEntry;
    const visit = fresh ? existing : crypto.randomUUID();
    sessionStorage.setItem(key, `${visit}:${Date.now()}:${test}`);
    return visit;
  } catch { /* Optional analytics. */ }
}

export function reportGiftVisit(slug: string, entry: GiftEntry, event: GiftVisitEvent,
  options: { detail?: GiftVisitDetail; duration?: number; token?: string } = {}
) {
  const visit = prepareGiftVisit(slug);
  if (!visit) return;
  const query = new URLSearchParams({ event, entry, visit });
  if (entry === "landing" && event === "visit" && isGiftRecipientLanding(location.pathname, location.search)) query.set("recipient", "1");
  if (options.detail) query.set("detail", options.detail);
  if (options.duration !== undefined) query.set("duration", String(Math.round(options.duration)));
  void fetch(`/api/personal-gifts/${slug}/insights?${query}`, {
    method: "POST", keepalive: true, referrerPolicy: "strict-origin",
    headers: options.token ? { Authorization: "Bearer " + options.token } : undefined
  }).catch(() => undefined);
}
