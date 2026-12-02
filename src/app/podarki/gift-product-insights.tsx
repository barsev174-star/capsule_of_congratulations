"use client";

import { useEffect } from "react";
import { captureAdvertisingTouch } from "@/lib/client-landing-attribution";
import { hasAcceptedAnalyticsConsent } from "@/lib/client-analytics-consent";

export function GiftProductInsights({ slug }: { slug: string }) {
  useEffect(() => {
    const report = (event: "visit" | "create") => {
      if (!hasAcceptedAnalyticsConsent()) return;
      captureAdvertisingTouch();
      try {
        const key = "slovesto:gift-visit:" + slug;
        const saved = sessionStorage.getItem(key)?.split(":");
        const visit = saved && Date.now() - Number(saved[1]) < 30 * 60_000 ? saved[0] : crypto.randomUUID();
        sessionStorage.setItem(key, visit + ":" + Date.now());
        void fetch(`/api/personal-gifts/${slug}/insights?event=${event}&visit=${visit}`, {
          method: "POST", keepalive: true, referrerPolicy: "strict-origin"
        }).catch(() => undefined);
      } catch { /* Analytics remains optional when storage is disabled. */ }
    };
    const activate = (event: Event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const link = event.target.closest("a");
      const action = link?.getAttribute("href")?.split("/").at(-1);
      if (link?.pathname === `/podarki/${slug}/${action}` && action === "create") report(action);
    };
    const consent = () => report("visit");
    report("visit");
    window.addEventListener("slovesto:analytics-decision", consent);
    document.addEventListener("click", activate);
    return () => {
      window.removeEventListener("slovesto:analytics-decision", consent);
      document.removeEventListener("click", activate);
    };
  }, [slug]);
  return null;
}
