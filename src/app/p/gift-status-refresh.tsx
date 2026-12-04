"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";

export function GiftStatusRefresh() {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();

  useEffect(() => {
    if (refreshing) return;
    let lastCheck = 0;
    const refresh = () => {
      if (document.hidden || Date.now() - lastCheck < 500) return;
      lastCheck = Date.now();
      startTransition(() => router.refresh());
    };
    const timer = window.setTimeout(refresh, 7000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [router, refreshing]);

  return null;
}
