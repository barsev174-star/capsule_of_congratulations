"use client";

import { useEffect } from "react";
import { reportGiftVisit } from "@/lib/personal-gifts/client-visit";

export function GiftProductInsights({ slug }: { slug: string }) {
  useEffect(() => {
    const report = (event: "visit" | "create" | "demoClick") => reportGiftVisit(slug, "landing", event);
    const activate = (event: Event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const link = event.target.closest("a");
      if (link instanceof HTMLAnchorElement && link.origin === location.origin) {
        if (link.pathname === `/podarki/${slug}/create`) report("create");
        if (link.pathname === `/podarki/${slug}/demo`) report("demoClick");
      }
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
