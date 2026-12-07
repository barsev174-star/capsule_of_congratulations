"use client";

import { useEffect, useRef } from "react";
import { hasAcceptedAnalyticsConsent } from "@/lib/client-analytics-consent";
import { prepareGiftVisit, reportGiftVisit, type GiftVisitDetail } from "@/lib/personal-gifts/client-visit";

const failures = new Set(["webgl", "resource", "timeout", "initialization", "draft"]);

export function GiftRuntimeFrame({ slug, src, entry, token, className, title }: {
  slug: string; src: string; entry: "demo" | "editor"; token?: string; className: string; title: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let consentTime: number | undefined;
    let ready = false;
    let failed = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const report = (stage: "demoReady" | "demoError" | "editorReady" | "editorError", detail?: GiftVisitDetail, duration?: number) => {
      reportGiftVisit(slug, entry, stage, { token, detail, duration });
    };
    const accept = () => {
      if (!hasAcceptedAnalyticsConsent()) {
        consentTime = undefined;
        return;
      }
      if (consentTime !== undefined) return;
      consentTime = performance.now();
      prepareGiftVisit(slug);
      if (entry === "demo") {
        reportGiftVisit(slug, entry, "demoStart");
        frame.current?.contentWindow?.postMessage({ type: "slovesto:demo-status" }, location.origin);
      } else {
        reportGiftVisit(slug, entry, "editorEntry");
        if (ready && token) report("editorReady");
      }
    };
    const receive = (message: MessageEvent) => {
      if (message.origin !== location.origin || message.source !== frame.current?.contentWindow) return;
      const { type, detail, duration } = message.data ?? {};
      if (entry === "demo" && type === "slovesto:demo-ready") {
        ready = true;
        clearTimeout(timeout);
        const measured = typeof duration === "number" && consentTime !== undefined
          && duration <= performance.now() - consentTime;
        report("demoReady", undefined, measured ? duration : undefined);
      } else if (entry === "demo" && type === "slovesto:demo-error" && failures.has(detail)) {
        report("demoError", detail);
      } else if (entry === "editor" && type === "slovesto:editor-ready") {
        ready = true;
        clearTimeout(timeout);
        if (token) report("editorReady");
      } else if (entry === "editor" && type === "slovesto:editor-error" && failures.has(detail)) {
        failed = true;
        clearTimeout(timeout);
        report("editorError", detail);
      }
    };
    window.addEventListener("message", receive);
    window.addEventListener("slovesto:analytics-decision", accept);
    accept();
    timeout = setTimeout(() => {
      if (ready || failed) return;
      if (entry === "editor") report("editorError", "timeout");
      else if (!frame.current?.contentDocument?.querySelector("#stage[data-gift-state='ready']")) report("demoError", "timeout");
    }, 55_000);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("message", receive);
      window.removeEventListener("slovesto:analytics-decision", accept);
    };
  }, [entry, slug, token]);

  useEffect(() => {
    // Let the frame navigate only after its message listener is registered.
    const element = frame.current;
    if (element && element.getAttribute("src") !== src) element.setAttribute("src", src);
  }, [src]);

  return <iframe ref={frame} title={title} className={className}
    referrerPolicy="no-referrer" allow="autoplay" />;
}
